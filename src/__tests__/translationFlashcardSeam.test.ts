import type { TFile } from "obsidian";
import { describe, expect, it, vi } from "vite-plus/test";
import type { CardSourceMutation } from "../core/shared/cardSourceMutation";
import {
	editCards,
	formatCardSnippet,
	maintainIdentities,
} from "../features/flashcards/domain/cards/cardSourceText";
import {
	cardSourceBodyStart,
	formatCardIdentityMarker,
} from "../features/flashcards/domain/cards/cardFormat";
import { parseFlashcards } from "../features/flashcards/domain/cards/parser";
import {
	createCardIdentityContinuity,
	type CardIdentityContinuityState,
} from "../features/flashcards/domain/identity/cardIdentityContinuity";
import {
	createCardInNote,
	formatTranslationCardClipboard,
} from "../features/translation/obsidian/createCardInNote";

const UUID = "11111111-2222-4333-8444-555555555555";

function makeRealFlashcardFormatter(
	starterTag = "#wordTag",
): NonNullable<CardSourceMutation["formatSnippet"]> {
	return (content, source) =>
		formatCardSnippet(content, {
			source,
			configuredTags: [starterTag],
			createIdentity: () => UUID,
		});
}

describe("translation to flashcards card creation seam", () => {
	it.each([";;", "??", "::", "<!-- wsr-card-id: " + UUID + " -->"])(
		"rejects clipboard content containing a standalone %s",
		(line) => {
			const sourceEdits = {
				prepare: vi.fn(),
				change: vi.fn(),
				formatSnippet: makeRealFlashcardFormatter(),
			};
			const unsafe = ["first", line, "second"].join("\r\n");
			expect(
				formatTranslationCardClipboard({ front: unsafe, back: "译文" }, sourceEdits),
			).toBeNull();
			expect(
				formatTranslationCardClipboard({ front: "word", back: unsafe }, sourceEdits),
			).toBeNull();
		},
	);
	it.each([
		{
			source: [
				"#wordTag",
				"",
				formatCardIdentityMarker("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"),
				"apple",
				"??",
				"苹果",
				";;",
				"",
			].join("\r\n"),
			expectedReads: 5000,
			managed: true,
		},
		{ source: "#wordTag\r\n", expectedReads: 0, managed: true },
		{ source: "Reading notes\r\n", expectedReads: 0, managed: false },
	])(
		"limits unrelated reads during card creation (managed=$managed, reads=$expectedReads)",
		async ({ source, expectedReads, managed }) => {
			const doc = { path: "words.md", basename: "words", content: source };
			let unrelatedReads = 0;
			let state: CardIdentityContinuityState = {
				configuredTags: ["#wordTag"],
				decks: new Map(),
				continuity: { sources: {}, issues: [], journal: null },
			};
			const continuity = createCardIdentityContinuity({
				state: {
					load: async () => state,
					commit: async (next) => {
						state = next;
					},
				},
				sources: {
					list: async (tags) => {
						if (tags?.length) return [{ ...doc }];
						const others = Array.from({ length: 5000 }, (_, i) => {
							unrelatedReads++;
							return {
								path: i + ".md",
								basename: String(i),
								content: "Ordinary note",
							};
						});
						return [{ ...doc }, ...others];
					},
					read: async () => ({ ...doc }),
					replaceIfUnchanged: async (_, expected, next) => {
						if (doc.content !== expected) return "stale";
						doc.content = next;
						return "written";
					},
				},
				createIdentity: () => UUID,
			});
			const result = await createCardInNote({
				file: { path: doc.path } as TFile,
				vault: {
					read: async () => doc.content,
					process: async (_, change) => (doc.content = change(doc.content)),
				},
				content: { front: "pear", back: "梨" },
				sourceEdits: {
					...continuity.sourceEdits,
					formatSnippet: makeRealFlashcardFormatter(),
				},
				language: "zh",
			});
			expect(result.status).toBe("created");
			expect(doc.content).toContain(source);
			expect(doc.content).toContain("pear\r\n??\r\n梨\r\n;;");
			expect(doc.content.includes(UUID)).toBe(managed);
			expect(state.decks.has(doc.path)).toBe(managed);
			expect(unrelatedReads).toBe(expectedReads);
		},
	);

	it("recovers a failed post-write sync without adding the translated card twice", async () => {
		const doc = { path: "words.md", basename: "words", content: "#wordTag\n" };
		let state: CardIdentityContinuityState = {
			configuredTags: ["#wordTag"],
			decks: new Map(),
			continuity: { sources: {}, issues: [], journal: null },
		};
		const commit = vi.fn(async (next: CardIdentityContinuityState) => {
			state = next;
		});
		commit.mockRejectedValueOnce(new Error("disk full"));
		const continuity = createCardIdentityContinuity({
			state: { load: async () => state, commit },
			sources: {
				list: async () => [{ ...doc }],
				read: async () => ({ ...doc }),
				replaceIfUnchanged: async (_, expected, next) => {
					if (doc.content !== expected) return "stale";
					doc.content = next;
					return "written";
				},
			},
			createIdentity: () => UUID,
		});
		const outcome = await createCardInNote({
			file: { path: doc.path, basename: doc.basename } as TFile,
			vault: { read: async () => doc.content, process: vi.fn() },
			content: { front: "apple", back: "苹果" },
			sourceEdits: continuity.sourceEdits,
			language: "zh",
		});
		const written = doc.content;
		expect(parseFlashcards(written, doc.path)).toHaveLength(1);
		expect(outcome.status).toBe("sync-pending");
		expect((await continuity.synchronize()).kind).toBe("current");
		expect(doc.content).toBe(written);
		expect(state.decks.get(doc.path)?.cards).toMatchObject([{ id: UUID, front: "apple" }]);
	});
	it.each([[], [" "], ["wordTag"], ["#not-a-tag"]].map((tags) => ({ tags })))(
		"keeps an empty note untouched when no deck tag matches ($tags)",
		async ({ tags }) => {
			let note = "\uFEFF\r\n";
			const process = vi.fn(
				async (_file: TFile, change: (text: string) => string) => (note = change(note)),
			);
			const createIdentity = vi.fn(() => UUID);
			const input = {
				file: { path: "empty.md" } as TFile,
				vault: { read: async () => note, process },
				sourceEdits: {
					prepare: vi.fn(),
					change: async () => ({ kind: "unmanaged" as const }),
					formatSnippet: (content, source) =>
						formatCardSnippet(content, {
							source,
							configuredTags: tags,
							createIdentity,
						}),
				} satisfies CardSourceMutation,
				content: { front: "apple", back: "苹果" },
				language: "zh" as const,
			};
			for (let i = 0; i < 2; i++) {
				expect(await createCardInNote(input)).toMatchObject({
					status: "failed",
					message: expect.stringContaining("标签"),
				});
			}
			expect(process).not.toHaveBeenCalled();
			expect(createIdentity).not.toHaveBeenCalled();
		},
	);

	it.each([
		"Reading notes\r\n",
		"\uFEFF---\ntitle: Example\n---\nNotes\n??\nUnfinished",
		"old\n??\n旧\n;;\n\nTail prose",
	])("keeps prose outside the card through registration and deletion in %j", async (original) => {
		let note = original;
		const file = { path: "notes.md" } as TFile;
		const result = await createCardInNote({
			file,
			vault: {
				read: async () => note,
				process: async (_, change) => (note = change(note)),
			},
			sourceEdits: {
				prepare: vi.fn(),
				change: async () => ({ kind: "unmanaged" }),
				formatSnippet: makeRealFlashcardFormatter(),
			},
			content: { front: "lucid", back: "清晰的" },
			language: "zh",
		});
		expect(result.status).toBe("created");
		expect(note).not.toContain("wsr-card-id");
		const register = (source: string) => {
			const start = cardSourceBodyStart(source);
			const tagged = source.slice(0, start) + "#wordTag\n" + source.slice(start);
			let id = 0;
			return maintainIdentities(
				tagged,
				{ kind: "register-missing" },
				() => "11111111-2222-4333-8444-" + String(++id).padStart(12, "0"),
			).nextContent;
		};
		const registered = register(note);
		const cards = parseFlashcards(registered, file.path);
		const added = cards[cards.length - 1]!;
		expect(added).toMatchObject({ front: "lucid", back: "清晰的" });
		const deleted = editCards(registered, [{ kind: "delete", identity: added.id }], () => UUID);
		expect(deleted.nextContent).toBe(register(original));
	});

	it("produces Study Studio parser-compatible cards with wsr-card-id for managed decks, empty notes, and clipboard snippets", async () => {
		let managedContent =
			"#wordTag\n\n<!-- wsr-card-id: aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee -->\nold\n??\n旧\n;;\n";
		const file = { path: "notes/deck.md", basename: "deck" } as TFile;
		const managedVault = {
			read: vi.fn(async () => managedContent),
			process: vi.fn(),
		};
		const sourceEdits: CardSourceMutation = {
			prepare: vi.fn(async () => ({ kind: "ready" as const, cards: [] })),
			change: vi.fn(async (request) => {
				managedContent = editCards(
					request.expectedContent,
					request.changes,
					() => UUID,
				).nextContent;
				return { kind: "applied" as const };
			}),
			formatSnippet: makeRealFlashcardFormatter("#单词"),
		};

		const managedOutcome = await createCardInNote({
			vault: managedVault,
			file,
			content: { front: "serendipity", back: "意外之喜" },
			sourceEdits,
			language: "zh",
		});
		expect(managedOutcome).toEqual({ status: "created" });
		const managedCards = parseFlashcards(managedContent, file.path);
		expect(managedCards).toHaveLength(2);
		expect(managedCards[1]).toMatchObject({
			id: UUID,
			front: "serendipity",
			back: "意外之喜",
		});

		let emptyContent = "";
		const emptyVault = {
			read: vi.fn(async () => emptyContent),
			process: vi.fn(async (_f: TFile, fn: (current: string) => string) => {
				emptyContent = fn(emptyContent);
				return emptyContent;
			}),
		};
		const emptyOutcome = await createCardInNote({
			vault: emptyVault,
			file,
			content: { front: "ephemeral", back: "短暂的" },
			sourceEdits: {
				...sourceEdits,
				change: vi.fn(async () => ({ kind: "unmanaged" as const })),
			},
			language: "zh",
		});
		expect(emptyOutcome).toEqual({ status: "created" });
		const emptyCards = parseFlashcards(emptyContent, file.path);
		expect(emptyCards).toHaveLength(1);
		expect(emptyCards[0]).toMatchObject({
			id: UUID,
			front: "ephemeral",
			back: "短暂的",
		});

		const clipboardText = formatTranslationCardClipboard(
			{ front: "apple", back: "苹果" },
			sourceEdits,
		);
		expect(clipboardText).not.toBeNull();
		expect(parseFlashcards(clipboardText!, "clipboard.md")).toMatchObject([
			{ front: "apple", back: "苹果" },
		]);
		expect(clipboardText).not.toContain("#flashcards");
	});
});
