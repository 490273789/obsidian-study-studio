import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => {
	class MockWorker {
		readonly postMessage = vi.fn(
			(
				_message: {
					id?: number;
					type?: string;
					dictionaryId?: string;
					[key: string]: unknown;
				},
				_transfer?: unknown,
			) => {
				if (mocks.failNextPost) {
					mocks.failNextPost = false;
					throw new Error("postMessage failed");
				}
			},
		);
		readonly terminate = vi.fn();
		private readonly listeners = new Map<string, ((event: MessageEvent<unknown>) => void)[]>();

		constructor() {
			mocks.workers.push(this);
		}

		addEventListener(type: string, listener: (event: MessageEvent<unknown>) => void): void {
			this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
		}

		emit(data: unknown): void {
			for (const listener of this.listeners.get("message") ?? [])
				listener({ data } as MessageEvent);
		}

		emitError(message: string): void {
			for (const listener of this.listeners.get("error") ?? [])
				listener({ message } as unknown as MessageEvent);
		}
	}
	return {
		MockWorker,
		failNextPost: false,
		workers: [] as MockWorker[],
	};
});

vi.mock("../dictionary.worker?worker&inline", () => ({ default: mocks.MockWorker }));

import { SharedDictionaryQueryWorker } from "../sharedQueryWorker";

beforeEach(() => {
	mocks.workers.length = 0;
	mocks.failNextPost = false;
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("SharedDictionaryQueryWorker", () => {
	it("lazily creates the worker when opening a session, not on instantiation", () => {
		const manager = new SharedDictionaryQueryWorker();
		expect(mocks.workers).toHaveLength(0);
		expect(manager.activeWorkerCount).toBe(0);
		expect(manager.activeSessionCount).toBe(0);

		const session = manager.openSession({
			dictionaryId: "dict1",
			queryPlan: {} as never,
			cacheBytes: 1024,
			readPackageFile: vi.fn(),
		});
		expect(mocks.workers).toHaveLength(1);
		expect(manager.activeWorkerCount).toBe(1);
		expect(manager.activeSessionCount).toBe(1);
		expect(mocks.workers[0]!.postMessage).toHaveBeenCalledWith(
			expect.objectContaining({ type: "open", dictionaryId: "dict1" }),
		);

		session.close();
		expect(manager.activeSessionCount).toBe(0);
		expect(manager.activeWorkerCount).toBe(0);
	});

	it("multiplexes multiple dictionaries across a single shared worker", async () => {
		const manager = new SharedDictionaryQueryWorker();
		const session1 = manager.openSession({
			dictionaryId: "dict1",
			queryPlan: {} as never,
			cacheBytes: 1024,
			readPackageFile: vi.fn(),
		});
		const session2 = manager.openSession({
			dictionaryId: "dict2",
			queryPlan: {} as never,
			cacheBytes: 2048,
			readPackageFile: vi.fn(),
		});

		expect(mocks.workers).toHaveLength(1);
		const worker = mocks.workers[0]!;

		const lookup1 = session1.lookup("apple");
		const lookup2 = session2.lookup("banana");

		expect(worker.postMessage).toHaveBeenCalledWith(
			expect.objectContaining({ type: "lookup", dictionaryId: "dict1", word: "apple" }),
		);
		expect(worker.postMessage).toHaveBeenCalledWith(
			expect.objectContaining({ type: "lookup", dictionaryId: "dict2", word: "banana" }),
		);

		const calls = worker.postMessage.mock.calls;
		const call1 = calls.find(([m]) => m.type === "lookup" && m.dictionaryId === "dict1")![0];
		const call2 = calls.find(([m]) => m.type === "lookup" && m.dictionaryId === "dict2")![0];

		worker.emit({
			id: call1.id,
			type: "lookup-result",
			result: { definitions: [{ definition: "fruit", keyText: "apple" }], suggestions: [] },
		});
		worker.emit({
			id: call2.id,
			type: "lookup-result",
			result: { definitions: [{ definition: "yellow", keyText: "banana" }], suggestions: [] },
		});

		const res1 = await lookup1;
		const res2 = await lookup2;

		expect(res1.definitions[0]?.definition).toBe("fruit");
		expect(res2.definitions[0]?.definition).toBe("yellow");
		manager.dispose();
	});

	it("closes a single dictionary session without killing the worker if others remain", async () => {
		const manager = new SharedDictionaryQueryWorker();
		const session1 = manager.openSession({
			dictionaryId: "dict1",
			queryPlan: {} as never,
			cacheBytes: 1024,
			readPackageFile: vi.fn(),
		});
		const session2 = manager.openSession({
			dictionaryId: "dict2",
			queryPlan: {} as never,
			cacheBytes: 2048,
			readPackageFile: vi.fn(),
		});

		const worker = mocks.workers[0]!;
		const pending1 = session1.lookup("apple");

		session1.close();

		expect(worker.postMessage).toHaveBeenCalledWith({ type: "close", dictionaryId: "dict1" });
		expect(worker.terminate).not.toHaveBeenCalled();
		expect(manager.activeSessionCount).toBe(1);
		expect(manager.activeWorkerCount).toBe(1);

		await expect(pending1).rejects.toMatchObject({ code: "request" });
		await expect(session1.lookup("pear")).rejects.toMatchObject({ code: "request" });

		// dict2 can still lookup
		const lookup2 = session2.lookup("orange");
		const call2 = worker.postMessage.mock.calls.find(
			([m]) => m.type === "lookup" && m.dictionaryId === "dict2",
		)![0];
		worker.emit({
			id: call2.id,
			type: "lookup-result",
			result: { definitions: [], suggestions: ["orange"] },
		});
		const res2 = await lookup2;
		expect(res2.suggestions).toEqual(["orange"]);
		manager.dispose();
	});

	it("terminates the worker when all sessions close and respawns on new demand", () => {
		const manager = new SharedDictionaryQueryWorker();
		const session1 = manager.openSession({
			dictionaryId: "dict1",
			queryPlan: {} as never,
			cacheBytes: 1024,
			readPackageFile: vi.fn(),
		});

		expect(mocks.workers).toHaveLength(1);
		const firstWorker = mocks.workers[0]!;

		session1.close();
		expect(firstWorker.terminate).toHaveBeenCalledOnce();
		expect(manager.activeWorkerCount).toBe(0);

		const session3 = manager.openSession({
			dictionaryId: "dict3",
			queryPlan: {} as never,
			cacheBytes: 4096,
			readPackageFile: vi.fn(),
		});

		expect(mocks.workers).toHaveLength(2);
		expect(manager.activeWorkerCount).toBe(1);
		const secondWorker = mocks.workers[1]!;
		expect(secondWorker.postMessage).toHaveBeenCalledWith(
			expect.objectContaining({ type: "open", dictionaryId: "dict3" }),
		);
		session3.close();
	});

	it("rolls back session registration and stops an idle worker when posting open fails", () => {
		const manager = new SharedDictionaryQueryWorker();
		mocks.failNextPost = true;

		expect(() =>
			manager.openSession({
				dictionaryId: "dict1",
				queryPlan: {} as never,
				cacheBytes: 1024,
				readPackageFile: vi.fn(),
			}),
		).toThrow("postMessage failed");
		expect(manager.activeSessionCount).toBe(0);
		expect(manager.activeWorkerCount).toBe(0);
		expect(mocks.workers[0]!.terminate).toHaveBeenCalledOnce();
	});

	it("ignores a stale close on an already replaced session", async () => {
		const manager = new SharedDictionaryQueryWorker();
		const first = manager.openSession({
			dictionaryId: "dict1",
			queryPlan: {} as never,
			cacheBytes: 1024,
			readPackageFile: vi.fn(),
		});
		const replacement = manager.openSession({
			dictionaryId: "dict1",
			queryPlan: {} as never,
			cacheBytes: 2048,
			readPackageFile: vi.fn(),
		});
		const worker = mocks.workers[0]!;
		worker.postMessage.mockClear();

		first.close();

		expect(worker.postMessage).not.toHaveBeenCalled();
		expect(worker.terminate).not.toHaveBeenCalled();
		expect(manager.activeSessionCount).toBe(1);

		const lookup = replacement.lookup("lime");
		const request = worker.postMessage.mock.calls[0]![0];
		worker.emit({
			id: request.id,
			type: "lookup-result",
			result: { definitions: [], suggestions: ["lime"] },
		});
		await expect(lookup).resolves.toMatchObject({ suggestions: ["lime"] });
		manager.dispose();
	});

	it("routes package read requests from worker to the active dictionary session", async () => {
		const manager = new SharedDictionaryQueryWorker();
		const readFile1 = vi.fn(async () => new Uint8Array([1, 2, 3]));
		const readFile2 = vi.fn(async () => new Uint8Array([4, 5, 6]));

		manager.openSession({
			dictionaryId: "dict1",
			queryPlan: {} as never,
			cacheBytes: 1024,
			readPackageFile: readFile1,
		});
		manager.openSession({
			dictionaryId: "dict2",
			queryPlan: {} as never,
			cacheBytes: 2048,
			readPackageFile: readFile2,
		});

		const worker = mocks.workers[0]!;

		worker.emit({
			id: 77,
			type: "read",
			path: "dict1.bin",
			dictionaryId: "dict1",
		});

		await vi.waitFor(() => expect(readFile1).toHaveBeenCalledWith("dict1.bin"));
		expect(readFile2).not.toHaveBeenCalled();

		await vi.waitFor(() =>
			expect(worker.postMessage).toHaveBeenCalledWith(
				expect.objectContaining({ id: 77, type: "read-result", dictionaryId: "dict1" }),
				expect.any(Array),
			),
		);
		manager.dispose();
	});

	it("handles worker error events by rejecting all pending requests", async () => {
		const manager = new SharedDictionaryQueryWorker();
		const session = manager.openSession({
			dictionaryId: "dict1",
			queryPlan: {} as never,
			cacheBytes: 1024,
			readPackageFile: vi.fn(),
		});

		const worker = mocks.workers[0]!;
		const pending = session.lookup("apple");

		worker.emitError("WASM out of memory");

		await expect(pending).rejects.toMatchObject({
			code: "invalid-response",
			message: "WASM out of memory",
		});
		manager.dispose();
	});

	it("reopens active dictionary sessions on first demand after the worker crashes", async () => {
		const manager = new SharedDictionaryQueryWorker();
		const plan = {} as never;
		const kept = manager.openSession({
			dictionaryId: "kept",
			queryPlan: plan,
			cacheBytes: 1024,
			readPackageFile: vi.fn(),
		});
		const removed = manager.openSession({
			dictionaryId: "removed",
			queryPlan: plan,
			cacheBytes: 2048,
			readPackageFile: vi.fn(),
		});

		const crashed = mocks.workers[0]!;
		crashed.emitError("Worker crashed");
		expect(crashed.terminate).toHaveBeenCalledOnce();
		expect(manager.activeWorkerCount).toBe(0);
		removed.close();
		expect(mocks.workers).toHaveLength(1);

		const lookup = kept.lookup("pear");
		const recovered = mocks.workers[1]!;
		expect(recovered.postMessage.mock.calls).toEqual([
			[{ type: "open", dictionaryId: "kept", queryPlan: plan, cacheBytes: 1024 }],
			[expect.objectContaining({ type: "lookup", dictionaryId: "kept", word: "pear" })],
		]);
		const request = recovered.postMessage.mock.calls[1]![0];
		crashed.emitError("Late error");
		recovered.emit({
			id: request.id,
			type: "lookup-result",
			result: { suggestions: ["pears"] },
		});
		await expect(lookup).resolves.toMatchObject({ suggestions: ["pears"] });
		manager.dispose();
	});

	it("drops the result of an old read after the dictionary session is replaced", async () => {
		const manager = new SharedDictionaryQueryWorker();
		let resolveRead!: (data: Uint8Array) => void;
		const pending = new Promise<Uint8Array>((resolve) => (resolveRead = resolve));
		const first = manager.openSession({
			dictionaryId: "dict1",
			queryPlan: {} as never,
			cacheBytes: 1024,
			readPackageFile: () => pending,
		});
		manager.openSession({
			dictionaryId: "dict2",
			queryPlan: {} as never,
			cacheBytes: 1024,
			readPackageFile: vi.fn(),
		});
		const worker = mocks.workers[0]!;
		worker.emit({ type: "read", dictionaryId: "dict1", id: 77, path: "package.bin" });
		first.close();
		manager.openSession({
			dictionaryId: "dict1",
			queryPlan: {} as never,
			cacheBytes: 1024,
			readPackageFile: vi.fn(),
		});
		resolveRead(new Uint8Array([1]));
		await pending;

		expect(worker.postMessage).not.toHaveBeenCalledWith(
			expect.objectContaining({ id: 77, type: "read-result" }),
			expect.any(Array),
		);
		manager.dispose();
	});
});
