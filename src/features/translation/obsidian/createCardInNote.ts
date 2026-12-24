import type { TFile, Vault } from "obsidian";
import type {
	CardSnippetFormatResult,
	CardSourceContent,
	CardSourceMutation,
} from "../../../core/shared/cardSourceMutation";
import type { Language } from "../../../core/shared/types";
import { translationStrings } from "../strings/translation";

export type TranslationCardCreateOutcome =
	| { readonly status: "created" }
	| { readonly status: "failed"; readonly message: string };

interface CreateCardInNoteInput {
	readonly vault: Pick<Vault, "read" | "process">;
	readonly file: TFile;
	readonly content: CardSourceContent;
	readonly sourceEdits?: CardSourceMutation;
	readonly language: Language;
}

const RESERVED_MARKER_LINES = new Set(["??", "::", ";;"]);

function formatFallbackSnippet(
	content: CardSourceContent,
	newline: "\n" | "\r\n",
): CardSnippetFormatResult {
	const front = content.front.trim();
	const back = content.back.trim();
	if (!front) return { kind: "validation-failed", error: { type: "missing-front" } };
	if (!back) return { kind: "validation-failed", error: { type: "missing-back" } };
	for (const value of [front, back]) {
		for (const line of value.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (RESERVED_MARKER_LINES.has(trimmed)) {
				return {
					kind: "validation-failed",
					error: { type: "reserved-marker", marker: trimmed as "??" | "::" | ";;" },
				};
			}
		}
	}
	const text = `${front}\n??\n${back}\n;;\n`.replaceAll("\r\n", "\n").replaceAll("\n", newline);
	return { kind: "formatted", text };
}

function appendPreservingBlankLine(
	current: string,
	snippet: string,
	newline: "\n" | "\r\n",
): string {
	if (!current) return snippet;
	const doubleNewline = `${newline}${newline}`;
	const separator = current.endsWith(doubleNewline)
		? ""
		: current.endsWith(newline)
			? newline
			: doubleNewline;
	return `${current}${separator}${snippet}`;
}

/**
 * Formats one Study Studio card snippet for clipboard fallback when no active note is open.
 * Delegates to the flashcards feature's snippet formatter whenever available.
 */
export function formatTranslationCardClipboard(
	content: CardSourceContent,
	sourceEdits?: CardSourceMutation,
): string {
	const formatted = sourceEdits?.formatSnippet
		? sourceEdits.formatSnippet(content, { newline: "\n", forEmptyDeck: false })
		: formatFallbackSnippet(content, "\n");
	if (formatted.kind === "formatted") return formatted.text;
	return `${content.front.trim()}\n??\n${content.back.trim()}\n;;\n`;
}

/**
 * Writes a Study Studio flashcard into an open Markdown note through the shared
 * card-source edit guard. Managed decks receive a stable card identity and stay
 * synchronized; blocked or concurrently modified notes fail without raw appends.
 */
export async function createCardInNote(
	input: CreateCardInNoteInput,
): Promise<TranslationCardCreateOutcome> {
	const strings = translationStrings(input.language);
	const content: CardSourceContent = {
		front: input.content.front.trim(),
		back: input.content.back.trim(),
	};
	if (!content.front || !content.back) {
		return { status: "failed", message: strings.cardContentInvalid };
	}

	const expectedContent = await input.vault.read(input.file);
	const preparation = input.sourceEdits
		? await input.sourceEdits.prepare(input.file.path, expectedContent)
		: ({ kind: "unmanaged" } as const);

	if (preparation.kind === "blocked") {
		return {
			status: "failed",
			message:
				preparation.reason === "migration-required"
					? strings.cardMigrationRequired
					: strings.cardSourceNeedsRepair,
		};
	}
	if (preparation.kind === "source-changing") {
		return { status: "failed", message: strings.cardSourceChanging };
	}
	if (preparation.kind === "failed") {
		return { status: "failed", message: strings.cardCreateFailed };
	}

	if (preparation.kind === "ready") {
		const outcome = await input.sourceEdits!.change({
			path: input.file.path,
			expectedContent,
			changes: [{ kind: "add", content }],
		});
		if (outcome.kind === "applied") return { status: "created" };
		if (outcome.kind === "blocked") {
			return {
				status: "failed",
				message:
					outcome.reason === "migration-required"
						? strings.cardMigrationRequired
						: strings.cardSourceNeedsRepair,
			};
		}
		if (outcome.kind === "source-changing") {
			return { status: "failed", message: strings.cardSourceChanging };
		}
		if (outcome.kind === "validation-failed") {
			return { status: "failed", message: strings.cardContentInvalid };
		}
		return { status: "failed", message: strings.cardCreateFailed };
	}

	// Unmanaged Markdown note: format a Study Studio card block and write atomically.
	// Empty notes are initialized as a fresh tagged deck with a stable identity marker;
	// non-empty prose notes receive a plain `??`/`;;` block without orphaned ID markers.
	const newline: "\n" | "\r\n" = expectedContent.includes("\r\n") ? "\r\n" : "\n";
	const bom = expectedContent.startsWith("\uFEFF") ? "\uFEFF" : "";
	const bodyWithoutBom = bom ? expectedContent.slice(1) : expectedContent;
	const isEmptyNote = bodyWithoutBom.trim().length === 0;
	const formatted = input.sourceEdits?.formatSnippet
		? input.sourceEdits.formatSnippet(content, { newline, forEmptyDeck: isEmptyNote })
		: formatFallbackSnippet(content, newline);
	if (formatted.kind === "validation-failed") {
		return { status: "failed", message: strings.cardContentInvalid };
	}

	let written = false;
	await input.vault.process(input.file, (current) => {
		if (current !== expectedContent) return current;
		written = true;
		if (isEmptyNote) return `${bom}${formatted.text}`;
		return appendPreservingBlankLine(current, formatted.text, newline);
	});
	if (!written) {
		return { status: "failed", message: strings.cardSourceChanging };
	}
	return { status: "created" };
}
