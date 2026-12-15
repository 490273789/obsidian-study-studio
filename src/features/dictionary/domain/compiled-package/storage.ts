// Desktop-only storage lazily imports Node built-ins. `@types/node` is a
// devDependency but is not part of the default program, so reference it here to
// keep `node:fs/promises` and `node:crypto` typed without changing the deferred
// import calls.
/// <reference types="node" />
// oxlint-disable-next-line import/default -- Vite's ?worker&inline query generates this constructor.
import CompilerWorker from "../dictionary.worker?worker&inline";
import { desktopRoot, verifyDesktopPackage, checkPackageContents } from "./desktop";
import type { CompiledDictionarySettings, LocalDictionarySettings } from "../types";
import {
	COMPILED_DICTIONARY_DIRECTORY,
	COMPILED_DICTIONARY_FORMAT_VERSION,
	digestSha256Hex,
	sourceFingerprint,
	type CompiledDictionaryMetadata,
	type DictionaryCompileErrorCode,
	type DictionaryCompileProgress,
	type DictionaryCompileRequest,
	type DictionaryCompileSource,
} from "./internal";
import {
	areCompiledSourceFileSizesValid,
	isCompiledPackageCompatible,
	compiledPackageMaximumBytes,
	describeCompiledPackage,
	parseCompiledPackageManifest,
	SAFE_COMPILED_OUTPUT_FILE,
	validateCompiledPackageFile,
} from "./manifest";
import {
	CompiledPackageError,
	type CompiledPackageCompileOptions,
	type CompiledPackageCompiler,
	type CompiledPackageProgressListener,
	type CompiledPackageSink,
	type CompiledPackageSourceFormat,
	type CompiledPackageStorage,
	type CompiledPackageStorageOptions,
	type LocalDictionaryImportPlan,
	type LocalDictionaryImportTransaction,
	type LocalDictionaryRemoval,
	type LocalDictionaryStagedPackage,
} from "./types";

interface WorkerMessage {
	readonly code?: DictionaryCompileErrorCode;
	readonly data?: ArrayBuffer;
	readonly engineVersion?: string;
	readonly entryCount?: number;
	readonly message?: string;
	readonly path?: string;
	readonly progress?: DictionaryCompileProgress;
	readonly totalBytes?: number;
	readonly type: "complete" | "error" | "file" | "progress";
}

class WorkerDictionaryCompiler implements CompiledPackageCompiler {
	private readonly workers = new Set<Worker>();

	close(): void {
		for (const worker of this.workers) worker.terminate();
		this.workers.clear();
	}

	async compile(
		request: DictionaryCompileRequest,
		sink: CompiledPackageSink,
		options: CompiledPackageCompileOptions = {},
	): Promise<CompiledDictionaryMetadata> {
		options.signal?.throwIfAborted();
		const worker = new CompilerWorker();
		this.workers.add(worker);
		const fingerprint = sourceFingerprint(request.sources);
		let fileCount = 0;
		let manifestSha256 = "";
		const result = new Promise<CompiledDictionaryMetadata>((resolve, reject) => {
			const cancel = () => {
				worker.terminate();
				reject(
					new CompiledPackageError("cancelled", "Dictionary compilation was cancelled."),
				);
			};
			options.signal?.addEventListener("abort", cancel, { once: true });
			worker.addEventListener("message", (event: MessageEvent<WorkerMessage>) => {
				const message = event.data;
				if (message.type === "progress" && message.progress) {
					options.onProgress?.(message.progress);
					return;
				}
				if (message.type === "file" && message.path && message.data) {
					fileCount += 1;
					const data = new Uint8Array(message.data);
					void sink
						.write(message.path, data)
						.then(async () => {
							if (message.path === "manifest.json") {
								manifestSha256 = await digestSha256Hex(data);
							}
							worker.postMessage({ path: message.path, type: "acknowledge" });
							return undefined;
						})
						.catch((error: unknown) => {
							worker.terminate();
							reject(storageError(error));
						});
					return;
				}
				if (message.type === "error") {
					reject(
						new CompiledPackageError(
							message.code ?? "corrupt",
							message.message ?? "Dictionary compilation failed.",
						),
					);
					return;
				}
				if (
					message.type === "complete" &&
					typeof message.engineVersion === "string" &&
					typeof message.entryCount === "number" &&
					typeof message.totalBytes === "number"
				) {
					void fingerprint.then((sourceDigest) =>
						resolve({
							engineVersion: message.engineVersion!,
							entryCount: message.entryCount!,
							fileCount,
							formatVersion: COMPILED_DICTIONARY_FORMAT_VERSION,
							manifestPath: `${COMPILED_DICTIONARY_DIRECTORY}/manifest.json`,
							manifestSha256,
							sourceFingerprint: sourceDigest,
							totalBytes: message.totalBytes!,
						}),
					);
				}
			});
			worker.addEventListener("error", (event) => {
				reject(new CompiledPackageError("corrupt", event.message));
			});
			worker.postMessage({ request, type: "start" });
		});
		try {
			return await result;
		} finally {
			worker.terminate();
			this.workers.delete(worker);
		}
	}
}

type FsMkdir = (typeof import("node:fs/promises"))["mkdir"];
type FsRm = (typeof import("node:fs/promises"))["rm"];

/** Internal batch ownership: only directories exclusively created here may be removed. */
class ImportBatchRecovery {
	private readonly owned: string[] = [];
	private state: "staged" | "committed" | "rolled-back" = "staged";
	private rollbackPending: Promise<void> | null = null;

	constructor(
		private readonly mkdir: FsMkdir,
		private readonly rm: FsRm,
	) {}

	async stage<T>(directory: string, publish: () => Promise<T>): Promise<T> {
		try {
			await this.mkdir(directory);
		} catch (error) {
			if (hasErrorCode(error, "EEXIST") || hasErrorCode(error, "ENOTEMPTY")) {
				throw new CompiledPackageError("collision");
			}
			throw storageError(error);
		}
		this.owned.push(directory);
		return await publish();
	}

	commit(): void {
		if (this.state !== "staged") return;
		if (this.rollbackPending) throw new CompiledPackageError("recovery-incomplete");
		this.state = "committed";
	}

	rollback(): Promise<void> {
		if (this.state !== "staged") return Promise.resolve();
		if (this.rollbackPending) return this.rollbackPending;
		const pending = this.clean().finally(() => {
			this.rollbackPending = null;
		});
		this.rollbackPending = pending;
		return pending;
	}

	private async clean(): Promise<void> {
		const results = await Promise.allSettled(
			this.owned.map((directory) => this.rm(directory, { force: true, recursive: true })),
		);
		if (results.some((result) => result.status === "rejected")) {
			throw new CompiledPackageError("recovery-incomplete");
		}
		this.state = "rolled-back";
	}
}

/** Creates the desktop compiled-v2 storage transaction module. */
export function createCompiledPackageStorage(
	options: CompiledPackageStorageOptions = {},
): CompiledPackageStorage {
	const compiler = options.compiler ?? new WorkerDictionaryCompiler();
	const controllers = new Set<AbortController>();

	const requireRoot = (): string => {
		const root = options.resolveRootPath?.();
		if (!root) {
			throw new CompiledPackageError(
				"unsupported",
				"Local dictionary import is supported on desktop only.",
			);
		}
		return root;
	};

	return {
		cancelActive(): void {
			for (const controller of controllers) controller.abort();
			controllers.clear();
			compiler.close();
		},

		async stageImport(
			imports: readonly LocalDictionaryImportPlan[],
			onProgress?: CompiledPackageProgressListener,
			signal?: AbortSignal,
			destination?: { storagePath: string; installed: readonly LocalDictionarySettings[] },
		): Promise<LocalDictionaryImportTransaction> {
			validateImports(imports);
			if (signal?.aborted) throw new CompiledPackageError("cancelled");
			const fallback = destination ? null : requireRoot();
			const { lstat, mkdir, rm } = await import("node:fs/promises");
			const byFingerprint = new Map(
				destination?.installed
					.filter((item) => isCompiledPackageCompatible(item.compiled))
					.map((item) => [item.contentFingerprint, item]),
			);
			const controller = new AbortController();
			const cancel = () => controller.abort();
			signal?.addEventListener("abort", cancel, { once: true });
			if (signal?.aborted) controller.abort();
			controllers.add(controller);
			const recovery = new ImportBatchRecovery(mkdir, rm);
			const packages: LocalDictionaryStagedPackage[] = [];
			try {
				for (const item of imports) {
					controller.signal.throwIfAborted();
					// oxlint-disable-next-line no-await-in-loop -- hash one dictionary at a time.
					const sources = await describeSources(
						item.files,
						onProgress,
						controller.signal,
					);
					// oxlint-disable-next-line no-await-in-loop -- check identity before allocating any disk space.
					const fingerprint = await contentFingerprint(sources);
					const existing = byFingerprint.get(fingerprint);
					if (existing?.compiled) {
						// oxlint-disable-next-line no-await-in-loop -- never reuse a mismatched package.
						await verifyDesktopPackage(existing);
						packages.push({
							id: item.id,
							compiled: existing.compiled,
							reusedId: existing.id,
						});
						continue;
					}
					const duplicate =
						destination &&
						packages.find((entry) => entry.contentFingerprint === fingerprint);
					if (duplicate) {
						packages.push({
							id: item.id,
							compiled: duplicate.compiled,
							reusedId: duplicate.reusedId ?? duplicate.id,
						});
						continue;
					}
					// oxlint-disable-next-line no-await-in-loop -- create the managed folder only for new packages.
					const root = destination
						? await desktopRoot(destination.storagePath, true)
						: fallback!;
					// oxlint-disable-next-line no-await-in-loop -- legacy storage root may not exist yet.
					if (!destination) await mkdir(root, { recursive: true });
					// oxlint-disable-next-line no-await-in-loop -- avoid competing stages.
					if (await pathExists(lstat, `${root}/.import-${item.id}`))
						throw new CompiledPackageError("collision");
					const directory = `${root}/${item.id}`;
					// oxlint-disable-next-line no-await-in-loop -- reserve and publish each dictionary before advancing.
					const compiled = await recovery.stage(directory, () =>
						publishPackage(
							directory,
							item.files,
							sources,
							item.format,
							compiler,
							onProgress,
							controller.signal,
						),
					);
					packages.push({ compiled, id: item.id, contentFingerprint: fingerprint });
				}
				controller.signal.throwIfAborted();
			} catch (error) {
				await recovery.rollback();
				const failure = storageError(error);
				// An abort must never hide failed recovery, even when it originated during publish.
				if (failure.code === "recovery-incomplete") throw failure;
				if (controller.signal.aborted) throw new CompiledPackageError("cancelled");
				throw failure;
			} finally {
				signal?.removeEventListener("abort", cancel);
				controllers.delete(controller);
			}

			return {
				commit: async () => recovery.commit(),
				packages,
				rollback: () => recovery.rollback(),
			};
		},

		async stageRemoval(
			dictionaryId: string,
			installed?: LocalDictionarySettings,
		): Promise<LocalDictionaryRemoval> {
			validateDictionaryId(dictionaryId);
			const root = installed?.storagePath
				? await desktopRoot(installed.storagePath)
				: requireRoot();
			if (installed?.storagePath) {
				if (installed.id !== dictionaryId) throw new CompiledPackageError("storage-failed");
				const manifest = await verifyDesktopPackage(installed);
				await checkPackageContents(
					`${root}/${dictionaryId}`,
					new Set(Object.keys(manifest.files)),
				);
			}
			const source = `${root}/${dictionaryId}`;
			const suffix = `${dictionaryId}-${crypto.randomUUID().slice(0, 8)}`;
			const staged = `${root}/.remove-${suffix}`;
			const deleted = `${root}/.removed-${suffix}`;
			const { rename, rm } = await import("node:fs/promises");
			await cleanDeletedPackages(root, !!installed?.storagePath);
			try {
				await rename(source, staged);
			} catch (error) {
				if (hasErrorCode(error, "ENOENT")) {
					return { commit: async () => undefined, rollback: async () => undefined };
				}
				throw storageError(error);
			}
			let state: "staged" | "committed" | "rolled-back" = "staged";
			return {
				commit: async () => {
					if (state !== "staged") return;
					try {
						await rename(staged, deleted);
					} catch (error) {
						throw storageError(error);
					}
					// A recursive deletion can remove some files before failing. After the
					// directory is marked as deleted, the catalog must never restore it.
					state = "committed";
					try {
						await rm(deleted, { force: true, recursive: true });
					} catch (error) {
						console.warn("Failed to clean a deleted dictionary package:", error);
					}
				},
				rollback: async () => {
					if (state !== "staged") return;
					try {
						await rename(staged, source);
						state = "rolled-back";
					} catch {
						throw new CompiledPackageError("recovery-incomplete");
					}
				},
			};
		},
	};
}

async function publishPackage(
	dictionaryDirectory: string,
	files: readonly File[],
	sources: readonly DictionaryCompileSource[],
	format: CompiledPackageSourceFormat,
	compiler: CompiledPackageCompiler,
	onProgress: CompiledPackageProgressListener | undefined,
	signal: AbortSignal | undefined,
): Promise<CompiledDictionarySettings> {
	signal?.throwIfAborted();
	const sourceBytes = files.reduce((total, file) => total + file.size, 0);
	const maximumBytes = compiledPackageMaximumBytes(sourceBytes);
	const staging = `${dictionaryDirectory}/.compiled-v2-import`;
	const published = `${dictionaryDirectory}/${COMPILED_DICTIONARY_DIRECTORY}`;
	const { lstat, mkdir, readFile, rename, rm, statfs, writeFile } =
		await import("node:fs/promises");
	if ((await pathExists(lstat, staging)) || (await pathExists(lstat, published))) {
		throw new CompiledPackageError("collision");
	}
	const filesystem = await statfs(dictionaryDirectory).catch((error: unknown) => {
		throw storageError(error);
	});
	if (filesystem.bavail * filesystem.bsize < maximumBytes) {
		throw new CompiledPackageError("storage-failed");
	}
	try {
		await mkdir(staging);
		await mkdir(`${staging}/blocks`);
		await mkdir(`${staging}/indexes`);
	} catch (error) {
		await cleanupStaging(staging, rm);
		throw storageError(error);
	}

	const writtenPaths = new Set<string>();
	try {
		const compileRequest: DictionaryCompileRequest = {
			files,
			format,
			sources,
		};
		const initial = await compiler.compile(
			compileRequest,
			{
				write: async (path, data) => {
					if (!SAFE_COMPILED_OUTPUT_FILE.test(path) || writtenPaths.has(path)) {
						throw new CompiledPackageError("storage-failed");
					}
					await writeFile(`${staging}/${path}`, data, { flag: "wx" });
					writtenPaths.add(path);
				},
			},
			{ ...(onProgress ? { onProgress } : {}), ...(signal ? { signal } : {}) },
		);
		const metadata = await verifyPublishedCandidate(
			staging,
			initial,
			maximumBytes,
			writtenPaths,
			readFile,
		);
		await rename(staging, published);
		return metadata;
	} catch (error) {
		await cleanupStaging(staging, rm);
		const failure = storageError(error);
		if (failure.code === "recovery-incomplete") throw failure;
		if (signal?.aborted) throw new CompiledPackageError("cancelled");
		throw failure;
	}
}

function validateDictionaryId(dictionaryId: string): void {
	if (!/^[a-z\d][a-z\d-]{2,80}$/i.test(dictionaryId)) {
		throw new CompiledPackageError("storage-failed");
	}
}

function validateImports(imports: readonly LocalDictionaryImportPlan[]): void {
	const ids = new Set<string>();
	if (
		imports.length === 0 ||
		imports.some((item) => {
			validateDictionaryId(item.id);
			if (ids.has(item.id)) return true;
			ids.add(item.id);
			const hasExpectedSource = item.files.some((file) =>
				file.name.toLowerCase().endsWith(item.format === "mdict" ? ".mdx" : ".eudic"),
			);
			return (
				item.files.length === 0 ||
				!hasExpectedSource ||
				item.files.some(
					(file) => !/^[^/\\]+\.(?:eudic|mdx|(?:\d+\.)?mdd|css|js)$/i.test(file.name),
				) ||
				!areCompiledSourceFileSizesValid(item.files, item.format)
			);
		})
	) {
		throw new CompiledPackageError("storage-failed");
	}
}

async function cleanDeletedPackages(root: string, managed: boolean): Promise<void> {
	const { readdir, rm } = await import("node:fs/promises");
	try {
		const entries = await readdir(root, { withFileTypes: true });
		const deleted = entries.filter(
			(entry) =>
				entry.isDirectory() &&
				/^\.removed-[a-z\d][a-z\d-]{2,80}-[a-f\d]{8}$/i.test(entry.name),
		);
		for (const entry of deleted) {
			if (managed) {
				if (!/^\.removed-[a-z\d-]+-[a-f\d]{8}-[a-f\d]{8}$/i.test(entry.name)) continue;
				try {
					// oxlint-disable-next-line no-await-in-loop -- inspect each retired package before cleanup.
					await checkPackageContents(`${root}/${entry.name}`);
				} catch {
					continue;
				}
			}
			// oxlint-disable-next-line no-await-in-loop -- avoid concurrent recursive deletes.
			await rm(`${root}/${entry.name}`, { force: true, recursive: true }).catch(
				(error: unknown) => {
					console.warn("Failed to clean a deleted dictionary package:", error);
				},
			);
		}
	} catch (error) {
		if (!hasErrorCode(error, "ENOENT")) {
			console.warn("Failed to list deleted dictionary packages:", error);
		}
	}
}

/** File roles and hashes distinguish editions while allowing renamed source files.
 * Numbered MDD volumes retain their position. The compiled manifest still binds exact names. */
function contentFingerprint(sources: readonly DictionaryCompileSource[]): Promise<string> {
	const roles = sources.map((source) => ({
		...source,
		name: source.name.match(/(?:\.\d+)?\.mdd$|\.[^.]+$/i)?.[0].toLowerCase() ?? "",
	}));
	// oxlint-disable-next-line unicorn/no-array-sort -- sort a fresh array of file roles.
	roles.sort((a, b) => (a.name < b.name ? -1 : Number(a.name > b.name)));
	return sourceFingerprint(roles);
}

async function describeSources(
	files: readonly File[],
	onProgress: CompiledPackageProgressListener | undefined,
	signal: AbortSignal | undefined,
): Promise<DictionaryCompileSource[]> {
	const { createHash } = await import("node:crypto");
	const sourceBytes = files.reduce((total, file) => total + file.size, 0);
	const totalBytes = Math.ceil(sourceBytes * 2.25);
	let completedBefore = 0;
	// oxlint-disable-next-line unicorn/no-array-sort -- sorts a fresh array for deterministic hashing.
	const sorted = [...files].sort((left, right) => {
		const leftName = left.name.normalize("NFKC");
		const rightName = right.name.normalize("NFKC");
		return leftName < rightName ? -1 : Number(leftName > rightName);
	});
	const result: DictionaryCompileSource[] = [];
	for (const file of sorted) {
		signal?.throwIfAborted();
		const hash = createHash("sha256");
		const reader = file.stream().getReader();
		let completed = 0;
		try {
			while (true) {
				signal?.throwIfAborted();
				// oxlint-disable-next-line no-await-in-loop -- source hashing preserves bounded chunk order.
				const item = await reader.read();
				if (item.done) break;
				hash.update(item.value);
				completed += item.value.byteLength;
				onProgress?.({
					completedBytes: completedBefore + completed,
					fileName: file.name,
					phase: "validate",
					totalBytes,
				});
			}
		} finally {
			reader.releaseLock();
		}
		if (completed !== file.size) throw new CompiledPackageError("corrupt");
		result.push({ name: file.name, sha256: hash.digest("hex"), size: file.size });
		completedBefore += completed;
	}
	return result;
}

async function verifyPublishedCandidate(
	directory: string,
	initial: Readonly<CompiledDictionaryMetadata>,
	maximumBytes: number,
	writtenPaths: ReadonlySet<string>,
	readFile: (path: string) => Promise<Uint8Array>,
): Promise<CompiledDictionarySettings> {
	const manifestBytes = new Uint8Array(await readFile(`${directory}/manifest.json`));
	const manifest = parseCompiledPackageManifest(manifestBytes);
	const facts = await describeCompiledPackage(manifestBytes, manifest);
	const expectedPaths = new Set(["manifest.json", ...Object.keys(manifest.files)]);
	if (
		writtenPaths.size !== expectedPaths.size ||
		[...writtenPaths].some((path) => !expectedPaths.has(path)) ||
		initial.engineVersion !== facts.engineVersion ||
		initial.entryCount !== facts.entryCount ||
		initial.fileCount !== facts.fileCount ||
		initial.formatVersion !== facts.formatVersion ||
		initial.manifestPath !== facts.manifestPath ||
		initial.manifestSha256 !== facts.manifestSha256 ||
		initial.sourceFingerprint !== facts.sourceFingerprint ||
		initial.totalBytes !== facts.totalBytes
	) {
		throw new CompiledPackageError("corrupt");
	}
	for (const [path, descriptor] of Object.entries(manifest.files)) {
		// oxlint-disable-next-line no-await-in-loop -- complete verification precedes publication.
		const bytes = new Uint8Array(await readFile(`${directory}/${path}`));
		// oxlint-disable-next-line no-await-in-loop -- ordered readback bounds verification memory.
		await validateCompiledPackageFile(bytes, descriptor);
	}
	if (facts.totalBytes > maximumBytes) throw new CompiledPackageError("limit-exceeded");
	const { manifest: _manifest, ...metadata } = facts;
	return metadata;
}

async function cleanupStaging(
	directory: string,
	rm: (path: string, options: { force: boolean; recursive: boolean }) => Promise<void>,
): Promise<void> {
	try {
		await rm(directory, { force: true, recursive: true });
	} catch {
		throw new CompiledPackageError("recovery-incomplete");
	}
}

function storageError(error: unknown): CompiledPackageError {
	if (error instanceof CompiledPackageError) return error;
	if (error instanceof DOMException && error.name === "AbortError") {
		return new CompiledPackageError("cancelled");
	}
	return new CompiledPackageError(
		"storage-failed",
		error instanceof Error ? error.message : undefined,
	);
}

function hasErrorCode(error: unknown, code: string): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		(error as { code?: unknown }).code === code
	);
}

async function pathExists(
	lstat: (path: string) => Promise<unknown>,
	path: string,
): Promise<boolean> {
	try {
		await lstat(path);
		return true;
	} catch (error) {
		if (hasErrorCode(error, "ENOENT")) return false;
		throw storageError(error);
	}
}
