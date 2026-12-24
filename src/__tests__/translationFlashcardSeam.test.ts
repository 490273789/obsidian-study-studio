import type { TFile } from "obsidian";
import { describe, expect, it, vi } from "vite-plus/test";
import type { CardSourceMutation } from "../core/shared/cardSourceMutation";
import {
	DeckSourceEditException,
	editCards,
	formatCardSnippet,
} from "../features/flashcards/domain/cards/cardSourceText";
import { parseFlashcards } from "../features/flashcards/domain/cards/parser";
import {
	createCardInNote,
	formatTranslationCardClipboard,
} from "../features/translation/obsidian/createCardInNote";

const UUID = "11111111-2222-4333-8444-555555555555";

function makeRealFlashcardFormatter(
	starterTag = "#wordTag",
): NonNullable<CardSourceMutation["formatSnippet"]> {
	return (content, options) => {
		try {
			const text = formatCardSnippet(content, {
				newline: options?.newline ?? "\n",
				...(options?.forEmptyDeck ? { starterTag, createIdentity: () => UUID } : {}),
			});
			return { kind: "formatted", text };
		} catch (error) {
			if (error instanceof DeckSourceEditException) {
				const editError = error.editError;
				if (editError.type === "reserved-marker") {
					return { kind: "validation-failed", error: editError };
				}
				if (
					editError.type === "missing-front" ||
					editError.type === "missing-back" ||
					editError.type === "source-file-invalid"
				) {
					return { kind: "validation-failed", error: { type: editError.type } };
				}
			}
			return { kind: "validation-failed", error: { type: "source-file-invalid" } };
		}
	};
}

describe("translation to flashcards card creation seam", () => {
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
				prepare: vi.fn(async () => ({ kind: "unmanaged" as const })),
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
		expect(parseFlashcards(clipboardText, "clipboard.md")).toMatchObject([
			{ front: "apple", back: "苹果" },
		]);
		expect(clipboardText).not.toContain("#flashcards");
	});
});
