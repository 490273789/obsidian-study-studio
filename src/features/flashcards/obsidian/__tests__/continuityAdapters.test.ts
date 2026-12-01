import { createEmptyCard, State } from "ts-fsrs";
import { describe, expect, it, vi } from "vite-plus/test";
import type { App } from "obsidian";
import { TFile } from "obsidian";
import { summarizeDiscoverySyntax } from "../../domain/cards/cardFormat";
import { createObsidianContinuitySourceStore } from "../continuityAdapters";
import {
	createCardIdentityContinuity,
	type CardIdentityContinuityState,
	type ContinuityStateStore,
} from "../../domain/identity/cardIdentityContinuity";
import type { Deck } from "../../../../core/shared/types";

vi.mock("obsidian", () => ({
	TFile: class MockTFile {
		constructor(
			public readonly path: string,
			public readonly basename: string,
		) {}
	},
}));

const CARD_ID = "550e8400-e29b-41d4-a716-446655440000";

class MemoryStateStore implements ContinuityStateStore {
	constructor(public state: CardIdentityContinuityState) {}

	async load(): Promise<CardIdentityContinuityState> {
		return this.state;
	}

	async commit(state: CardIdentityContinuityState): Promise<void> {
		this.state = state;
	}
}

describe("Obsidian continuity source store", () => {
	it.each([false, true])(
		"retains an unreadable deck and indexes unaffected sources (discovery-only read: %s)",
		async (discoveryOnly) => {
			const otherId = "123e4567-e89b-42d3-a456-426614174001";
			const goneId = "123e4567-e89b-42d3-a456-426614174002";
			const source = (cardId: string, front: string) =>
				`#单词\n<!-- wsr-card-id: ${cardId} -->\n${front}\n??\nback\n;;`;
			const contents = new Map([
				["words.md", source(CARD_ID, "old word")],
				["other.md", source(otherId, "before")],
				["gone.md", source(goneId, "removed")],
			]);
			let wordsUnreadable = false;
			const read = async (file: TFile) => {
				if (wordsUnreadable && file.path === "words.md") throw new Error("Locked file");
				return contents.get(file.path)!;
			};
			const app = {
				vault: {
					getMarkdownFiles: () =>
						[...contents.keys()].map((path) =>
							Object.assign(new TFile(), { path, basename: path }),
						),
					read,
					cachedRead: read,
				},
				metadataCache: {
					getFileCache: (file: TFile) => ({
						tags: [
							{
								tag:
									discoveryOnly && wordsUnreadable && file.path === "words.md"
										? "#其他"
										: "#单词",
							},
						],
					}),
				},
			} as unknown as App;
			const state = new MemoryStateStore({
				configuredTags: ["#单词"],
				decks: new Map(),
				continuity: { sources: {}, issues: [], journal: null },
			});
			const continuity = createCardIdentityContinuity({
				sources: createObsidianContinuitySourceStore(app),
				state,
				createIdentity: () => {
					throw new Error("Test sources already have stable identities");
				},
			});

			expect((await continuity.synchronize()).kind).toBe("current");
			const oldDeck = state.state.decks.get("words.md");
			wordsUnreadable = true;
			contents.delete("gone.md");
			contents.set("other.md", source(otherId, "after"));
			contents.set("claim.md", source(CARD_ID, "conflicting claim"));
			expect(await continuity.synchronize()).toMatchObject({
				kind: "attention-required",
				change: { changedDeckIds: ["other.md"], removedDeckIds: ["gone.md"] },
			});
			expect(state.state.decks.get("words.md")).toBe(oldDeck);
			expect(state.state.decks.get("claim.md")).toBeUndefined();
			expect(state.state.decks.get("other.md")?.cards[0]?.front).toBe("after");
			expect(state.state.continuity.sources["words.md"]).toEqual({
				type: "last-known-good",
				reason: "source-failure",
			});

			wordsUnreadable = false;
			contents.delete("claim.md");
			contents.set("words.md", source(CARD_ID, "recovered"));
			expect((await continuity.synchronize()).kind).toBe("current");
			expect(state.state.decks.get("words.md")?.cards[0]?.front).toBe("recovered");
			expect(state.state.continuity.sources["words.md"]).toEqual({ type: "current" });
		},
	);

	it("protects and indexes targeted source edits even when metadata incorrectly reports no tags", async () => {
		const path = "notes/empty.md";
		const file = Object.assign(new TFile(), { path, basename: "empty" });
		let content = "#单词\n";
		const read = vi.fn(async () => content);
		const process = vi.fn(async (_file: TFile, update: (source: string) => string) => {
			content = update(content);
		});
		const app = {
			vault: {
				getMarkdownFiles: () => [file],
				getAbstractFileByPath: () => file,
				read,
				process,
			},
			metadataCache: { getFileCache: () => ({ tags: [] }) },
		} as unknown as App;
		const state = new MemoryStateStore({
			configuredTags: ["#单词"],
			decks: new Map(),
			continuity: { sources: {}, issues: [], journal: null },
		});
		const sources = createObsidianContinuitySourceStore(app);
		expect(await sources.read?.(path)).toMatchObject({ path, content: "#单词\n" });
		const continuity = createCardIdentityContinuity({
			sources,
			state,
			createIdentity: () => CARD_ID,
		});
		expect(await continuity.sourceEdits.prepare(path, content)).toEqual({
			kind: "ready",
			cards: [],
		});
		expect(
			await continuity.sourceEdits.change({
				path,
				expectedContent: content,
				changes: [{ kind: "add", content: { front: "## apple", back: "苹果" } }],
			}),
		).toEqual({ kind: "applied" });
		expect(process).toHaveBeenCalledTimes(1);
		expect(state.state.decks.get(path)?.cards[0]?.id).toBe(CARD_ID);
	});

	it("discovers unconfigured flashcard tags without treating cached files as live sources", async () => {
		const configuredPath = "notes/words.md";
		const discoveredPath = "notes/phrases.md";
		const configuredFile = Object.assign(new TFile(), {
			path: configuredPath,
			basename: "words",
		});
		const discoveredFile = Object.assign(new TFile(), {
			path: discoveredPath,
			basename: "phrases",
		});
		const contents = new Map([
			[
				configuredPath,
				`#单词
<!-- wsr-card-id: ${CARD_ID} -->
apple
??
苹果
;;`,
			],
			[
				discoveredPath,
				`#短语
good morning
??
早上好
;;`,
			],
		]);
		const read = vi.fn(async (file: TFile) => contents.get(file.path) ?? "");
		const cachedRead = vi.fn(async (file: TFile) => contents.get(file.path) ?? "");
		const app = {
			vault: {
				getMarkdownFiles: () => [configuredFile, discoveredFile],
				read,
				cachedRead,
				getAbstractFileByPath: () => null,
				process: vi.fn(),
			},
			metadataCache: {
				getFileCache: (file: TFile) => ({
					tags: [{ tag: file === configuredFile ? "#单词" : "#短语" }],
				}),
			},
		} as unknown as App;
		const state = new MemoryStateStore({
			configuredTags: ["#单词"],
			availableTags: [],
			decks: new Map(),
			continuity: { sources: {}, issues: [], journal: null },
		});
		const continuity = createCardIdentityContinuity({
			sources: createObsidianContinuitySourceStore(app),
			state,
			createIdentity: () => CARD_ID,
		});

		expect(await continuity.synchronize()).toMatchObject({
			kind: "current",
		});
		expect(state.state.availableTags).toEqual(["#单词", "#短语"]);
		expect(state.state.decks.has(configuredPath)).toBe(true);
		expect(state.state.decks.has(discoveredPath)).toBe(false);
		expect(read).toHaveBeenCalledWith(configuredFile);
		expect(read).not.toHaveBeenCalledWith(discoveredFile);
		expect(cachedRead).toHaveBeenCalledWith(discoveredFile);
	});

	it("reuses discovery summaries and refreshes them after same-stat edits", async () => {
		const file = Object.assign(new TFile(), {
			path: "notes/tagged.md",
			basename: "tagged",
			stat: { mtime: 1, size: 24 },
		});
		let content = "#短语\nfront\n--\nback\n;;";
		const read = vi.fn(async () => content);
		const cachedRead = vi.fn(async () => content);
		const handlers = new Map<string, (file: TFile) => void>();
		const offref = vi.fn((event: string) => handlers.delete(event));
		const app = {
			vault: {
				getMarkdownFiles: () => [file],
				cachedRead,
				read,
				on: (event: string, handler: (file: TFile) => void) => {
					handlers.set(event, handler);
					return event;
				},
				offref,
			},
			metadataCache: { getFileCache: () => ({ tags: [{ tag: "#短语" }] }) },
		} as unknown as App;
		const state = new MemoryStateStore({
			configuredTags: ["#单词"],
			availableTags: [],
			decks: new Map(),
			continuity: { sources: {}, issues: [], journal: null },
		});
		let dispose = () => {};
		const sources = createObsidianContinuitySourceStore(app, (release: () => void) => {
			dispose = release;
		});
		const continuity = createCardIdentityContinuity({
			sources,
			state,
			createIdentity: () => CARD_ID,
		});

		await continuity.synchronize();
		await continuity.synchronize();
		expect(state.state.availableTags).toEqual([]);
		expect(cachedRead).toHaveBeenCalledTimes(1);

		content = content.replace("--", "??");
		handlers.get("modify")!(file);
		await continuity.synchronize();
		expect(state.state.availableTags).toEqual(["#短语"]);
		expect(cachedRead).toHaveBeenCalledTimes(2);
		expect(read).not.toHaveBeenCalled();

		handlers.get("modify")!(file);
		cachedRead.mockImplementationOnce(async () => {
			const previous = content;
			content = content.replace("#短语", "#句子");
			handlers.get("modify")!(file);
			return previous;
		});
		await continuity.synchronize();
		await continuity.synchronize();
		expect(state.state.availableTags).toEqual(["#句子"]);
		expect(cachedRead).toHaveBeenCalledTimes(4);

		state.state.configuredTags = ["#句型"];
		await continuity.synchronize();
		expect(cachedRead).toHaveBeenCalledTimes(5);

		state.state.configuredTags = ["句型", "#句型"];
		await continuity.synchronize();
		expect(cachedRead).toHaveBeenCalledTimes(5);

		state.state.configuredTags = ["#短语"];
		content = `#短语\n<!-- wsr-card-id: ${CARD_ID} -->\nfront\n??\nback\n;;`;
		expect(await continuity.synchronize()).toMatchObject({ kind: "current" });
		expect(read).toHaveBeenCalledExactlyOnceWith(file);
		expect(state.state.decks.get(file.path)?.cards[0]?.id).toBe(CARD_ID);

		dispose();
		expect(handlers.size).toBe(0);
	});

	it("reuses discovery summaries across a large vault and rereads only the changed file", async () => {
		const files = Array.from({ length: 3000 }, (_, index) =>
			Object.assign(new TFile(), {
				path: `notes/${index}.md`,
				basename: String(index),
				stat: { mtime: 1, size: 24 },
			}),
		);
		const changedFile = files[2999]!;
		let changed = false;
		const cachedRead = vi.fn(async (file: TFile) =>
			file === changedFile && changed
				? "#句子\nfront\n??\nback\n;;"
				: "#短语\nfront\n??\nback\n;;",
		);
		const read = vi.fn();
		const handlers = new Map<string, (file: TFile) => void>();
		const app = {
			vault: {
				getMarkdownFiles: () => files,
				cachedRead,
				read,
				on: (event: string, handler: (file: TFile) => void) => {
					handlers.set(event, handler);
					return event;
				},
			},
			metadataCache: { getFileCache: () => ({ tags: [{ tag: "#短语" }] }) },
		} as unknown as App;
		const sources = createObsidianContinuitySourceStore(app, () => {});
		const noteFailure = vi.fn();
		const scan = () =>
			sources.listForSynchronization!(["#单词"], noteFailure, summarizeDiscoverySyntax);
		expect(await scan()).toHaveLength(3000);
		expect(cachedRead).toHaveBeenCalledTimes(3000);
		cachedRead.mockClear();

		expect(await scan()).toHaveLength(3000);
		expect(cachedRead).toHaveBeenCalledTimes(0);

		changed = true;
		handlers.get("modify")!(changedFile);
		const entries = await scan();
		expect(cachedRead).toHaveBeenCalledExactlyOnceWith(changedFile);
		expect(entries[2999]).toEqual({
			kind: "discovery-summary",
			path: changedFile.path,
			syntax: { tag: "#句子", hasCards: true },
		});
		expect(noteFailure).not.toHaveBeenCalled();
		expect(read).not.toHaveBeenCalled();
	});

	it("skips files that are indexed with no tags when pre-filtering", async () => {
		const configuredFile = Object.assign(new TFile(), {
			path: "notes/words.md",
			basename: "words",
		});
		const untaggedFile = Object.assign(new TFile(), {
			path: "notes/journal.md",
			basename: "journal",
		});
		const unindexedFile = Object.assign(new TFile(), {
			path: "notes/new.md",
			basename: "new",
		});
		const read = vi.fn(async () => "");
		const cachedRead = vi.fn(async () => "");
		const app = {
			vault: {
				getMarkdownFiles: () => [configuredFile, untaggedFile, unindexedFile],
				read,
				cachedRead,
				getAbstractFileByPath: () => null,
				process: vi.fn(),
			},
			metadataCache: {
				getFileCache: (file: TFile) => {
					if (file === configuredFile) return { tags: [{ tag: "#单词" }] };
					if (file === untaggedFile) return { tags: [] };
					return null; // unindexedFile
				},
			},
		} as unknown as App;

		const store = createObsidianContinuitySourceStore(app);
		const docs = await store.list(["#单词"]);

		// configuredFile and unindexedFile should be read
		expect(read).toHaveBeenCalledWith(configuredFile);
		expect(read).toHaveBeenCalledWith(unindexedFile);
		// untaggedFile should be completely skipped
		expect(read).not.toHaveBeenCalledWith(untaggedFile);
		expect(cachedRead).not.toHaveBeenCalledWith(untaggedFile);
		expect(docs.map((d) => d.path)).toEqual(["notes/words.md", "notes/new.md"]);
	});

	it("uses an uncached read so migration previews match atomic writes", async () => {
		const path = "notes/legacy.md";
		const currentContent = `#单词
苹果
??
apple
;;`;
		const staleCachedContent = `${currentContent}\n\n<!-- stale cache -->`;
		const file = Object.assign(new TFile(), { path, basename: "legacy" });
		let diskContent = currentContent;
		const read = vi.fn(async () => diskContent);
		const cachedRead = vi.fn(async () => staleCachedContent);
		const vault = {
			getMarkdownFiles: () => [file],
			read,
			cachedRead,
			getAbstractFileByPath: () => file,
			process: async (_file: TFile, transform: (content: string) => string) => {
				diskContent = transform(diskContent);
				return diskContent;
			},
		};
		const app = {
			vault,
			metadataCache: undefined,
		} as unknown as App;
		const legacyDeck: Deck = {
			id: path,
			name: "legacy",
			filePath: path,
			tag: "#单词",
			cards: [
				{
					id: `${path}::0`,
					front: "苹果",
					back: "apple",
					fsrsCard: {
						...createEmptyCard(),
						state: State.Review,
						reps: 7,
					},
					sourceFile: path,
					indexInFile: 0,
				},
			],
			studyCount: 0,
			lastStudied: null,
		};
		const state = new MemoryStateStore({
			configuredTags: ["#单词"],
			decks: new Map([[path, legacyDeck]]),
			continuity: { sources: {}, issues: [], journal: null },
		});
		const continuity = createCardIdentityContinuity({
			sources: createObsidianContinuitySourceStore(app),
			state,
			createIdentity: () => CARD_ID,
		});

		await continuity.synchronize();
		const preview = continuity.inspect().migration;
		if (!preview) throw new Error("Expected migration preview");
		const outcome = await continuity.resolve({
			kind: "migrate",
			ticket: preview.ticket,
			deckIds: [path],
		});

		expect(outcome).toEqual({ kind: "applied" });
		expect(read).toHaveBeenCalled();
		expect(cachedRead).not.toHaveBeenCalled();
		expect(diskContent).toContain(`<!-- wsr-card-id: ${CARD_ID} -->`);
		expect(state.state.decks.get(path)?.cards[0]).toMatchObject({
			id: CARD_ID,
			fsrsCard: { reps: 7 },
		});
	});

	it("recognizes configured tags defined in frontmatter tags or tag property", async () => {
		const frontmatterFile = Object.assign(new TFile(), {
			path: "notes/fm.md",
			basename: "fm",
		});
		const read = vi.fn(async () => "");
		const app = {
			vault: {
				getMarkdownFiles: () => [frontmatterFile],
				read,
				cachedRead: vi.fn(),
				getAbstractFileByPath: () => null,
				process: vi.fn(),
			},
			metadataCache: {
				getFileCache: () => ({
					frontmatter: { tags: ["单词"] },
				}),
			},
		} as unknown as App;

		const store = createObsidianContinuitySourceStore(app);
		const docs = await store.list(["#单词"]);

		expect(read).toHaveBeenCalledWith(frontmatterFile);
		expect(docs).toHaveLength(1);
	});
});
