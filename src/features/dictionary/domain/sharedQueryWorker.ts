// oxlint-disable-next-line import/default -- Vite's ?worker&inline query generates this constructor.
import QueryWorker from "./dictionary.worker?worker&inline";
import { DictionaryError } from "./types";
import { dictionaryText } from "./messages";
import type { CompiledPackageQueryPlan } from "./compiled-package/types";
import type { CompiledResource } from "./compiled-resources";

export interface QueryResult {
	readonly definitions: readonly { definition: string; keyText: string }[];
	readonly suggestions: readonly string[];
}

export interface OpenDictionaryWorkerSessionOptions {
	readonly dictionaryId: string;
	readonly queryPlan: CompiledPackageQueryPlan;
	readonly cacheBytes: number;
	readonly readPackageFile: (path: string) => Promise<Uint8Array>;
}

export interface SharedDictionaryWorkerSession {
	lookup(word: string): Promise<QueryResult>;
	resolveResource(path: string): Promise<CompiledResource | null>;
	close(): void;
}

interface WorkerOutput {
	readonly data?: ArrayBuffer;
	readonly error?: string;
	readonly id: number;
	readonly mime?: string;
	readonly path?: string;
	readonly result?: QueryResult | CompiledResource | null;
	readonly type: "error" | "lookup-result" | "read" | "resource-result";
	readonly dictionaryId?: string;
}

interface SessionRecord {
	readonly dictionaryId: string;
	readonly queryPlan: CompiledPackageQueryPlan;
	readonly cacheBytes: number;
	readonly readPackageFile: (path: string) => Promise<Uint8Array>;
	closed: boolean;
}

interface PendingRequest {
	readonly session: SessionRecord;
	reject(error: Error): void;
	resolve(value: unknown): void;
}

/**
 * Shared query worker multiplexer for local compiled dictionaries.
 *
 * Multiplexes multiple local dictionary sessions over a single Web Worker
 * and single WASM engine instance, while lazily instantiating the worker
 * on first demand and terminating it when all dictionary sessions close.
 */
export class SharedDictionaryQueryWorker {
	private worker: Worker | null = null;
	private readonly sessions = new Map<string, SessionRecord>();
	private readonly pending = new Map<number, PendingRequest>();
	private nextRequestId = 1;

	get activeWorkerCount(): number {
		return this.worker ? 1 : 0;
	}

	get activeSessionCount(): number {
		return this.sessions.size;
	}

	openSession(options: OpenDictionaryWorkerSessionOptions): SharedDictionaryWorkerSession {
		const previous = this.sessions.get(options.dictionaryId);
		if (previous) {
			this.closeSession(previous, { keepWorker: true });
		}

		const worker = this.ensureWorker();
		const session: SessionRecord = {
			dictionaryId: options.dictionaryId,
			queryPlan: options.queryPlan,
			cacheBytes: options.cacheBytes,
			readPackageFile: options.readPackageFile,
			closed: false,
		};
		this.sessions.set(options.dictionaryId, session);
		try {
			worker.postMessage({
				type: "open",
				dictionaryId: options.dictionaryId,
				queryPlan: options.queryPlan,
				cacheBytes: options.cacheBytes,
			});
		} catch (error) {
			session.closed = true;
			if (this.sessions.get(options.dictionaryId) === session) {
				this.sessions.delete(options.dictionaryId);
			}
			if (this.sessions.size === 0) {
				this.stopWorker();
			}
			throw error;
		}

		return {
			lookup: (word) => this.request<QueryResult>(session, { type: "lookup", word }),
			resolveResource: (path) =>
				this.request<CompiledResource | null>(session, { type: "resource", path }),
			close: () => this.closeSession(session),
		};
	}

	private ensureWorker(): Worker {
		if (!this.worker) {
			const worker = new QueryWorker();
			this.worker = worker;
			worker.addEventListener("message", (event: MessageEvent<WorkerOutput>) => {
				if (this.worker === worker) void this.handleWorkerMessage(worker, event.data);
			});
			worker.addEventListener("error", (event) => {
				if (this.worker !== worker) return;
				this.stopWorker();
				this.failAll(new DictionaryError("invalid-response", event.message));
			});
			try {
				for (const session of this.sessions.values()) {
					worker.postMessage({
						type: "open",
						dictionaryId: session.dictionaryId,
						queryPlan: session.queryPlan,
						cacheBytes: session.cacheBytes,
					});
				}
			} catch (error) {
				this.stopWorker();
				throw error;
			}
		}
		return this.worker;
	}

	private closeSession(session: SessionRecord, options?: { keepWorker?: boolean }): void {
		if (session.closed) return;
		session.closed = true;

		if (this.sessions.get(session.dictionaryId) === session) {
			this.sessions.delete(session.dictionaryId);
			try {
				this.worker?.postMessage({ type: "close", dictionaryId: session.dictionaryId });
			} catch {
				// Best-effort worker cleanup; pending requests still reject below.
			}
		}

		for (const [id, req] of this.pending) {
			if (req.session === session) {
				this.pending.delete(id);
				req.reject(new DictionaryError("request", dictionaryText().errors.request));
			}
		}

		if (!options?.keepWorker && this.sessions.size === 0) {
			this.stopWorker();
		}
	}

	private async request<T>(session: SessionRecord, value: Record<string, unknown>): Promise<T> {
		if (session.closed || this.sessions.get(session.dictionaryId) !== session) {
			throw new DictionaryError("request", dictionaryText().errors.request);
		}
		const worker = this.ensureWorker();
		const id = this.nextRequestId++;
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, {
				session,
				reject,
				resolve: (result) => resolve(result as T),
			});
			try {
				worker.postMessage({ ...value, id, dictionaryId: session.dictionaryId });
			} catch (error) {
				this.pending.delete(id);
				reject(error);
			}
		});
	}

	private async handleWorkerMessage(worker: Worker, message: WorkerOutput): Promise<void> {
		if (message.type === "read" && message.path) {
			const dictionaryId = message.dictionaryId;
			const session =
				dictionaryId !== undefined
					? this.sessions.get(dictionaryId)
					: this.sessions.values().next().value;
			if (!session) return;
			const isCurrentRead = () =>
				this.worker === worker &&
				!session.closed &&
				this.sessions.get(session.dictionaryId) === session;

			try {
				const data = await session.readPackageFile(message.path);
				if (!isCurrentRead()) return;
				const transfer = data.buffer.slice(
					data.byteOffset,
					data.byteOffset + data.byteLength,
				);
				worker.postMessage(
					{ data: transfer, id: message.id, type: "read-result", dictionaryId },
					[transfer],
				);
			} catch (error) {
				if (!isCurrentRead()) return;
				worker.postMessage({
					error:
						error instanceof Error ? error.message : "Dictionary package read failed.",
					id: message.id,
					type: "read-result",
					dictionaryId,
				});
			}
			return;
		}

		const pending = this.pending.get(message.id);
		if (!pending) return;
		this.pending.delete(message.id);

		if (message.type === "error") {
			pending.reject(
				new DictionaryError(
					"invalid-response",
					message.error ?? dictionaryText().errors.invalidResponse,
				),
			);
			return;
		}
		pending.resolve(message.result);
	}

	private failAll(error: Error): void {
		for (const pending of this.pending.values()) {
			pending.reject(error);
		}
		this.pending.clear();
	}

	dispose(): void {
		for (const session of this.sessions.values()) {
			session.closed = true;
		}
		this.failAll(new DictionaryError("request", dictionaryText().errors.request));
		this.sessions.clear();
		this.stopWorker();
	}

	private stopWorker(): void {
		const worker = this.worker;
		this.worker = null;
		worker?.terminate();
	}
}
