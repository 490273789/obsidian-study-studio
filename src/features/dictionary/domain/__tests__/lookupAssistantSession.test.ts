import { describe, expect, it, vi } from "vite-plus/test";
import {
	isEnglishWordOrPhrase,
	LookupAssistantSession,
	resolveSelectionSourceIds,
} from "../lookupAssistantSession";
import type { DictionaryQuerySession } from "../querySession";
import type { DictionaryViewState } from "../types";

function fakeQuerySession(initialQuery: string, sourceIds: readonly string[]) {
	let snapshot: DictionaryViewState = {
		query: initialQuery,
		input: initialQuery,
		activeSourceId: sourceIds[0] ?? null,
		aiEngineName: "GPT-4",
		aiReady: true,
		history: [],
		status: "idle",
		sources: sourceIds.map((id) => ({
			id,
			label: id.toUpperCase(),
			kind: id === "ai" ? "ai" : "youdao",
			status: id === "ai" ? "idle" : "success",
			error: "",
			activeSectionIndex: null,
			result: null,
		})),
	};
	const listeners = new Set<() => void>();
	const emit = () => {
		for (const listener of listeners) listener();
	};
	const send = vi.fn(async (intent: Parameters<DictionaryQuerySession["send"]>[0]) => {
		if (intent.type === "lookup") {
			snapshot = { ...snapshot, query: intent.query ?? "", input: intent.query ?? "" };
		} else if (intent.type === "select-source") {
			snapshot = { ...snapshot, activeSourceId: intent.sourceId };
		} else if (intent.type === "select-section") {
			snapshot = {
				...snapshot,
				sources: snapshot.sources.map((source) =>
					source.id === intent.sourceId
						? { ...source, activeSectionIndex: intent.sectionIndex }
						: source,
				),
			};
		}
		emit();
	});
	const dispose = vi.fn(() => {
		listeners.clear();
	});
	const session: DictionaryQuerySession = {
		getSnapshot: () => snapshot,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		send,
		dispose,
	};
	return { session, send, dispose, emit };
}

describe("isEnglishWordOrPhrase", () => {
	it("accepts English words, apostrophes, hyphens, and short phrases up to three words", () => {
		expect(isEnglishWordOrPhrase("hello")).toBe(true);
		expect(isEnglishWordOrPhrase("  well-known don't  ")).toBe(true);
		expect(isEnglishWordOrPhrase("take care of")).toBe(true);
	});

	it("rejects empty text, >3 words, punctuation, overlong text, and non-Latin text", () => {
		expect(isEnglishWordOrPhrase("   ")).toBe(false);
		expect(isEnglishWordOrPhrase("one two three four")).toBe(false);
		expect(isEnglishWordOrPhrase("hello!")).toBe(false);
		expect(isEnglishWordOrPhrase("hello\nworld")).toBe(false);
		expect(isEnglishWordOrPhrase("a".repeat(81))).toBe(false);
		expect(isEnglishWordOrPhrase("不是英文")).toBe(false);
	});
});

describe("resolveSelectionSourceIds", () => {
	const available = [{ id: "youdao" }, { id: "cambridge" }, { id: "ai" }];

	it("keeps all sources in default order when selectedDictionaries is empty", () => {
		expect(resolveSelectionSourceIds(available, [], [])).toEqual(["youdao", "cambridge", "ai"]);
	});

	it("filters by selectedDictionaries and orders by dictionaryOrder", () => {
		expect(
			resolveSelectionSourceIds(available, ["ai", "youdao"], ["missing", "ai", "cambridge"]),
		).toEqual(["ai", "youdao"]);
	});
});

describe("LookupAssistantSession", () => {
	it("defers query creation to mount() and restores cleanly across StrictMode re-mounts", () => {
		const createdHandles: ReturnType<typeof fakeQuerySession>[] = [];
		const createQuerySession = vi.fn((query: string, sourceIds: readonly string[]) => {
			const handle = fakeQuerySession(query, sourceIds);
			createdHandles.push(handle);
			return handle.session;
		});

		const session = new LookupAssistantSession({
			initialWord: "  take   care  ",
			availableSources: [{ id: "youdao" }, { id: "ai" }],
			dictionaryOrder: ["ai"],
			createQuerySession,
		});

		// Construction itself is side-effect free until mount().
		expect(createQuerySession).not.toHaveBeenCalled();
		expect(session.getSnapshot()).toMatchObject({
			displayedWord: "take care",
			activeSourceIds: ["ai", "youdao"],
			hasSources: true,
			query: null,
			activeSource: null,
		});

		const unmount = session.mount();
		expect(createQuerySession).toHaveBeenCalledTimes(1);
		expect(createQuerySession).toHaveBeenCalledWith("take care", ["ai", "youdao"]);
		expect(session.getSnapshot().activeSource).toMatchObject({ id: "ai", kind: "ai" });

		// Simulate React StrictMode unmount -> remount: listener remains active and query restarts.
		const listener = vi.fn();
		session.subscribe(listener);
		unmount();
		expect(createdHandles[0]!.dispose).toHaveBeenCalledOnce();

		const remountCleanup = session.mount();
		expect(createQuerySession).toHaveBeenCalledTimes(2);
		expect(listener).toHaveBeenCalled();

		const active = createdHandles[1]!;
		session.selectSource("youdao");
		expect(active.send).toHaveBeenCalledWith({ type: "select-source", sourceId: "youdao" });
		expect(session.getSnapshot().activeSource?.id).toBe("youdao");

		session.selectSection("youdao", 1);
		expect(active.send).toHaveBeenCalledWith({
			type: "select-section",
			sourceId: "youdao",
			sectionIndex: 1,
		});

		session.retryActiveSource();
		expect(active.send).toHaveBeenCalledWith({
			type: "retry-source",
			sourceId: "youdao",
		});

		session.selectSource("ai");
		session.retryActiveSource();
		session.generateAi();
		expect(active.send).toHaveBeenCalledWith({ type: "generate-ai" });
		expect(active.send).toHaveBeenCalledTimes(6);

		remountCleanup();
		expect(active.dispose).toHaveBeenCalledOnce();

		session.dispose();
		expect(session.lookup("later")).toBeNull();
	});

	it("opens blank without querying, then lazily creates and reuses one query session", () => {
		const handles: ReturnType<typeof fakeQuerySession>[] = [];
		const createQuerySession = vi.fn((query: string, sourceIds: readonly string[]) => {
			const handle = fakeQuerySession(query, sourceIds);
			handles.push(handle);
			return handle.session;
		});

		const session = new LookupAssistantSession({
			initialWord: "",
			availableSources: [{ id: "youdao" }],
			createQuerySession,
		});

		const cleanup = session.mount();
		expect(createQuerySession).not.toHaveBeenCalled();
		expect(session.getSnapshot()).toMatchObject({
			displayedWord: "",
			hasSources: true,
			query: null,
			activeSource: null,
		});
		expect(session.lookup("   ")).toBeNull();

		const listener = vi.fn();
		session.subscribe(listener);

		expect(session.lookup("  apple   pie ")).toBe("apple pie");
		expect(createQuerySession).toHaveBeenCalledTimes(1);
		expect(createQuerySession).toHaveBeenCalledWith("apple pie", ["youdao"]);
		expect(session.getSnapshot().displayedWord).toBe("apple pie");
		expect(listener).toHaveBeenCalled();

		expect(session.lookup("banana")).toBe("banana");
		expect(createQuerySession).toHaveBeenCalledTimes(1);
		expect(handles[0]!.send).toHaveBeenCalledWith({ type: "lookup", query: "banana" });

		cleanup();
		expect(handles[0]!.dispose).toHaveBeenCalledOnce();
		session.dispose();
	});

	it.each([
		{ selectedDictionaries: ["missing"], selectionRequired: false },
		{ selectedDictionaries: [], selectionRequired: true },
	])(
		"skips query creation when no selected sources remain ($selectionRequired)",
		({ selectedDictionaries, selectionRequired }) => {
			const createQuerySession = vi.fn();
			const session = new LookupAssistantSession({
				initialWord: "hello",
				availableSources: [{ id: "youdao" }],
				selectedDictionaries,
				selectionRequired,
				createQuerySession,
			});

			const cleanup = session.mount();
			expect(session.getSnapshot()).toMatchObject({
				displayedWord: "hello",
				activeSourceIds: [],
				hasSources: false,
				query: null,
				activeSource: null,
			});
			expect(session.lookup("world")).toBe("world");
			expect(createQuerySession).not.toHaveBeenCalled();
			cleanup();
			session.dispose();
		},
	);

	it("keeps subscribe and getSnapshot bound when detached", () => {
		const session = new LookupAssistantSession({
			initialWord: "hello",
			availableSources: [],
			selectedDictionaries: [],
			selectionRequired: false,
			createQuerySession: () => null,
		});
		const { subscribe, getSnapshot } = session;
		const listener = vi.fn();
		const unsubscribe = subscribe(listener);
		expect(getSnapshot().displayedWord).toBe("hello");
		session.lookup("world");
		expect(listener).toHaveBeenCalled();
		expect(getSnapshot().displayedWord).toBe("world");
		unsubscribe();
		session.dispose();
	});
});
