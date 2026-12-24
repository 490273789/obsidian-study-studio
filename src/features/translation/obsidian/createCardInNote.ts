import type { TFile, Vault } from "obsidian";
import type {
	CardSourceContent,
	CardSourceMutation,
} from "../../../core/shared/cardSourceMutation";
import type { Language } from "../../../core/shared/types";
import { translationStrings } from "../strings/translation";

export type TranslationCardCreateOutcome =
	| { readonly status: "created" }
	| { readonly status: "sync-pending" }
	| { readonly status: "failed"; readonly message: string };

interface CreateCardInNoteInput {
	readonly vault: Pick<Vault, "read" | "process">;
	readonly file: TFile;
	readonly content: CardSourceContent;
	readonly sourceEdits?: CardSourceMutation;
	readonly language: Language;
}

/** A rejected snippet must never be copied as raw card syntax. */
export function formatTranslationCardClipboard(
	content: CardSourceContent,
	sourceEdits?: CardSourceMutation,
): string | null {
	const formatted = sourceEdits?.formatSnippet?.(content);
	return formatted?.kind === "formatted" ? formatted.text : null;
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

	const { sourceEdits, file, vault } = input;
	const failed = (message = strings.cardCreateFailed): TranslationCardCreateOutcome => ({
		status: "failed",
		message,
	});
	if (!sourceEdits) return failed();
	try {
		const expectedContent = await vault.read(file);
		const preparation = await sourceEdits.prepare(file.path, expectedContent);
		if (preparation.kind === "unmanaged") {
			const formatted = sourceEdits.formatSnippet?.(content, expectedContent);
			if (!formatted) return failed();
			if (formatted.kind === "validation-failed") {
				return failed(
					formatted.error.type === "missing-deck-tag"
						? strings.cardTagRequired
						: strings.cardContentInvalid,
				);
			}
			let written = false;
			await vault.process(file, (current) => {
				if (current !== expectedContent) return current;
				written = true;
				return formatted.text;
			});
			return written ? { status: "created" } : failed(strings.cardSourceChanging);
		}

		const outcome =
			preparation.kind === "ready"
				? await sourceEdits.change({
						path: file.path,
						expectedContent,
						changes: [{ kind: "add", content }],
					})
				: preparation;
		switch (outcome.kind) {
			case "applied":
				return { status: "created" };
			case "blocked":
				return failed(
					outcome.reason === "migration-required"
						? strings.cardMigrationRequired
						: strings.cardSourceNeedsRepair,
				);
			case "source-changing":
				return failed(strings.cardSourceChanging);
			case "validation-failed":
				return failed(strings.cardContentInvalid);
			case "failed":
				return "sourceWritten" in outcome && outcome.sourceWritten
					? { status: "sync-pending" }
					: failed();
		}
	} catch {
		return failed();
	}
}
