import type { TFile } from "obsidian";
import { describe, expect, it, vi } from "vite-plus/test";
import type {
	CardSourceChangeOutcome,
	CardSourceMutation,
	CardSourcePreparation,
} from "../../../../core/shared/cardSourceMutation";
import { translationStrings } from "../../strings/translation";
import { createCardInNote, formatTranslationCardClipboard } from "../createCardInNote";

const UUID = "11111111-2222-4333-8444-555555555555";

function makeMemoryVault(initial: string) {
	let content = initial;
	const file = { path: "notes/deck.md", basename: "deck" } as TFile;
	const process = vi.fn(async (_target: TFile, fn: (current: string) => string) => {
		content = fn(content);
		return content;
	});
	const read = vi.fn(async () => content);
	return {
		file,
		vault: { read, process },
		readContent: () => content,
		setContent: (next: string) => {
			content = next;
		},
	};
}

function makeFormatter(starterTag = "#wordTag"): NonNullable<CardSourceMutation["formatSnippet"]> {
	return (content, source) => {
		const nl = source?.includes("\r\n") ? "\r\n" : "\n";
		const front = content.front.trim();
		const back = content.back.trim();
		if (!front) return { kind: "validation-failed", error: { type: "missing-front" } };
		if (!back) return { kind: "validation-failed", error: { type: "missing-back" } };
		if (source === "") {
			return {
				kind: "formatted",
				text: `${starterTag}${nl}${nl}<!-- wsr-card-id: ${UUID} -->${nl}${front}${nl}??${nl}${back}${nl};;${nl}`,
			};
		}
		return {
			kind: "formatted",
			text: `${front}${nl}??${nl}${back}${nl};;${nl}${source ?? ""}`,
		};
	};
}

describe("createCardInNote", () => {
	it.each(["read", "process", "prepare", "change"] as const)(
		"returns a localized failure if %s rejects",
		async (step) => {
			const mem = makeMemoryVault("Reading notes");
			const sourceEdits = {
				prepare: vi
					.fn<CardSourceMutation["prepare"]>()
					.mockResolvedValue(
						step === "change" ? { kind: "ready", cards: [] } : { kind: "unmanaged" },
					),
				change: vi.fn<CardSourceMutation["change"]>(),
				formatSnippet: makeFormatter(),
			};
			const operations = { ...mem.vault, ...sourceEdits };
			operations[step].mockRejectedValueOnce(new Error("file unavailable"));
			await expect(
				createCardInNote({
					vault: mem.vault,
					file: mem.file,
					sourceEdits,
					content: { front: "lucid", back: "清晰的" },
					language: "zh",
				}),
			).resolves.toEqual({
				status: "failed",
				message: translationStrings("zh").cardCreateFailed,
			});
			expect(mem.readContent()).toBe("Reading notes");
			if (step !== "process") expect(mem.vault.process).not.toHaveBeenCalled();
		},
	);

	it("routes managed deck additions through sourceEdits.change without raw vault writes", async () => {
		const initial =
			"#wordTag\n\n<!-- wsr-card-id: aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee -->\nold\n??\n旧\n;;\n";
		const mem = makeMemoryVault(initial);
		const change = vi.fn<CardSourceMutation["change"]>(async () => ({ kind: "applied" }));
		const sourceEdits: CardSourceMutation = {
			prepare: vi.fn(async () => ({ kind: "ready" as const, cards: [] })),
			change,
			formatSnippet: makeFormatter(),
		};

		const outcome = await createCardInNote({
			vault: mem.vault,
			file: mem.file,
			content: { front: "  serendipity  ", back: "  意外之喜  " },
			sourceEdits,
			language: "zh",
		});

		expect(outcome).toEqual({ status: "created" });
		expect(change).toHaveBeenCalledWith({
			path: "notes/deck.md",
			expectedContent: initial,
			changes: [{ kind: "add", content: { front: "serendipity", back: "意外之喜" } }],
		});
		expect(mem.vault.process).not.toHaveBeenCalled();
	});

	it.each<{
		preparation: CardSourcePreparation;
		expectedMessage: string;
	}>([
		{
			preparation: { kind: "blocked", reason: "migration-required" },
			expectedMessage: translationStrings("zh").cardMigrationRequired,
		},
		{
			preparation: { kind: "blocked", reason: "source-needs-repair" },
			expectedMessage: translationStrings("zh").cardSourceNeedsRepair,
		},
		{
			preparation: { kind: "source-changing" },
			expectedMessage: translationStrings("zh").cardSourceChanging,
		},
		{
			preparation: { kind: "failed", retryable: true, message: "disk busy" },
			expectedMessage: translationStrings("zh").cardCreateFailed,
		},
	])(
		"never falls back to raw writes when sourceEdits.prepare rejects ($preparation.kind)",
		async ({ preparation, expectedMessage }) => {
			const initial = "#wordTag\n\nlegacy\n??\n旧卡\n;;\n";
			const mem = makeMemoryVault(initial);
			const change = vi.fn<CardSourceMutation["change"]>();
			const sourceEdits: CardSourceMutation = {
				prepare: vi.fn(async () => preparation),
				change,
				formatSnippet: makeFormatter(),
			};

			const outcome = await createCardInNote({
				vault: mem.vault,
				file: mem.file,
				content: { front: "hello", back: "你好" },
				sourceEdits,
				language: "zh",
			});

			expect(outcome).toEqual({ status: "failed", message: expectedMessage });
			expect(change).not.toHaveBeenCalled();
			expect(mem.vault.process).not.toHaveBeenCalled();
			expect(mem.readContent()).toBe(initial);
		},
	);

	it("reports validation errors from sourceEdits.change without mutating the note", async () => {
		const initial = "#wordTag\n";
		const mem = makeMemoryVault(initial);
		const validationOutcome: CardSourceChangeOutcome = {
			kind: "validation-failed",
			error: { type: "reserved-marker", marker: "??" },
		};
		const sourceEdits: CardSourceMutation = {
			prepare: vi.fn(async () => ({ kind: "ready" as const, cards: [] })),
			change: vi.fn(async () => validationOutcome),
			formatSnippet: makeFormatter(),
		};

		const outcome = await createCardInNote({
			vault: mem.vault,
			file: mem.file,
			content: { front: "a\n??\nb", back: "译文" },
			sourceEdits,
			language: "en",
		});

		expect(outcome).toEqual({
			status: "failed",
			message: translationStrings("en").cardContentInvalid,
		});
		expect(mem.vault.process).not.toHaveBeenCalled();
		expect(mem.readContent()).toBe(initial);
	});

	it("initializes an empty unmanaged note with starter tag and stable UUID via formatSnippet", async () => {
		const mem = makeMemoryVault("");
		const sourceEdits: CardSourceMutation = {
			prepare: vi.fn(async () => ({ kind: "unmanaged" as const })),
			change: vi.fn(),
			formatSnippet: makeFormatter("#单词"),
		};

		const outcome = await createCardInNote({
			vault: mem.vault,
			file: mem.file,
			content: { front: "ephemeral", back: "短暂的" },
			sourceEdits,
			language: "zh",
		});

		expect(outcome).toEqual({ status: "created" });
		expect(mem.readContent()).toBe(
			`#单词\n\n<!-- wsr-card-id: ${UUID} -->\nephemeral\n??\n短暂的\n;;\n`,
		);
	});

	it("inserts a clean Study Studio card block without orphaned IDs to a non-empty unmanaged prose note", async () => {
		const mem = makeMemoryVault("Reading notes\r\n");
		const sourceEdits: CardSourceMutation = {
			prepare: vi.fn(async () => ({ kind: "unmanaged" as const })),
			change: vi.fn(),
			formatSnippet: makeFormatter(),
		};

		const outcome = await createCardInNote({
			vault: mem.vault,
			file: mem.file,
			content: { front: "lucid", back: "清晰的" },
			sourceEdits,
			language: "zh",
		});

		expect(outcome).toEqual({ status: "created" });
		expect(mem.readContent()).toBe("lucid\r\n??\r\n清晰的\r\n;;\r\nReading notes\r\n");
		expect(mem.readContent()).not.toContain("wsr-card-id");
	});

	it("rejects unmanaged writes when the file changed concurrently before vault.process", async () => {
		const mem = makeMemoryVault("Original prose\n");
		const sourceEdits: CardSourceMutation = {
			prepare: vi.fn(async () => {
				mem.setContent("Concurrent edit\n");
				return { kind: "unmanaged" as const };
			}),
			change: vi.fn(),
			formatSnippet: makeFormatter(),
		};

		const outcome = await createCardInNote({
			vault: mem.vault,
			file: mem.file,
			content: { front: "hello", back: "你好" },
			sourceEdits,
			language: "zh",
		});

		expect(outcome).toEqual({
			status: "failed",
			message: translationStrings("zh").cardSourceChanging,
		});
		expect(mem.readContent()).toBe("Concurrent edit\n");
	});

	it("formats clipboard fallback in Study Studio ??/;; syntax rather than #flashcards Q:/A:", () => {
		const text = formatTranslationCardClipboard(
			{ front: "apple", back: "苹果" },
			{
				prepare: vi.fn(),
				change: vi.fn(),
				formatSnippet: makeFormatter(),
			},
		);
		expect(text).toBe("apple\n??\n苹果\n;;\n");
		expect(text).not.toContain("#flashcards");
		expect(text).not.toContain("Q:");
	});
});
