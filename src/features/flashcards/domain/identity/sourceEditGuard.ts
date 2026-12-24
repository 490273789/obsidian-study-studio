import type { Deck, FlashCard } from "../../../../core/shared/types";
import { extractCardIdentityMarker, extractFirstTag } from "../cards/cardFormat";
import { parseFlashcards } from "../cards/parser";
import type {
	ContinuitySourceDocument,
	ContinuitySourceStore,
	PersistedCardIdentityContinuityState,
} from "./cardIdentityContinuity";

/** The persisted facts one editability decision needs. */
interface SourceEditState {
	readonly configuredTags: readonly string[];
	readonly decks: ReadonlyMap<string, Deck>;
	readonly continuity: PersistedCardIdentityContinuityState;
}

export type SourceEditGuardOutcome =
	| {
			readonly kind: "ready";
			readonly document: ContinuitySourceDocument;
			readonly deck: Deck | undefined;
			readonly cards: readonly FlashCard[];
	  }
	| {
			readonly kind: "blocked";
			readonly reason: "source-needs-repair" | "migration-required";
			readonly issueId?: string;
	  }
	| { readonly kind: "unmanaged" }
	| { readonly kind: "source-changing" }
	| { readonly kind: "failed"; readonly message: string };

export function isLegacyIdentity(filePath: string, cardIdentity: string): boolean {
	return cardIdentity.startsWith(`${filePath}::`);
}

/**
 * The single "may this source be edited?" decision. Both edit entries (whole
 * source batch from another feature, and card-identity edits from the flashcard
 * UI) cross this guard so journal, migration, repair, duplicate identity and
 * managed-source rules cannot drift apart.
 *
 * `expectedContent` is supplied by callers that read the file before starting
 * the transaction; without it the guard still reads a fresh source and applies
 * every other rule.
 */
export async function guardSourceForEdit(input: {
	readonly path: string;
	readonly expectedContent?: string;
	readonly state: SourceEditState;
	readonly sourceStore: ContinuitySourceStore;
}): Promise<SourceEditGuardOutcome> {
	try {
		const { state, sourceStore } = input;
		if (state.continuity.journal) {
			return { kind: "blocked", reason: "source-needs-repair" };
		}
		// Check the target first. Ordinary prose without identity markers needs no global scan.
		let listed: ContinuitySourceDocument[] | undefined;
		let target: ContinuitySourceDocument | null | undefined;
		if (sourceStore.read) {
			target = await sourceStore.read(input.path);
		} else {
			listed = await sourceStore.list();
			target = listed.find((document) => document.path === input.path);
		}
		if (!target) {
			return input.expectedContent === undefined
				? { kind: "blocked", reason: "source-needs-repair" }
				: { kind: "source-changing" };
		}
		if (input.expectedContent !== undefined && target.content !== input.expectedContent) {
			return { kind: "source-changing" };
		}

		const deck = state.decks.get(input.path);
		const tag = extractFirstTag(target.content);
		const managed =
			Boolean(deck || state.continuity.sources[input.path]) ||
			Boolean(
				tag &&
				state.configuredTags.some(
					(configured) => configured.toLowerCase() === tag.toLowerCase(),
				),
			);
		if (!managed) {
			// Identity markers remain protected even after a source leaves the
			// configured index. Raw block edits could orphan or reattach them.
			const hasStableIdentity = target.content
				.split(/\r?\n/)
				.some((line) => extractCardIdentityMarker(line) !== null);
			return hasStableIdentity
				? { kind: "blocked", reason: "source-needs-repair" }
				: { kind: "unmanaged" };
		}
		if (
			deck &&
			(!tag ||
				!state.configuredTags.some(
					(configured) => configured.toLowerCase() === tag.toLowerCase(),
				))
		) {
			return { kind: "blocked", reason: "source-needs-repair" };
		}
		const condition = state.continuity.sources[input.path];
		if (
			condition?.type === "legacy" ||
			deck?.cards.some((card) => isLegacyIdentity(input.path, card.id))
		) {
			return { kind: "blocked", reason: "migration-required" };
		}
		if (condition?.type === "last-known-good") {
			return {
				kind: "blocked",
				reason: "source-needs-repair",
				issueId: state.continuity.issues.find((issue) =>
					issue.affectedSources.includes(input.path),
				)?.id,
			};
		}
		const cards = parseFlashcards(target.content, input.path);
		if (cards.some((card) => isLegacyIdentity(input.path, card.id))) {
			const currentIdentities = new Set(cards.map((card) => card.id));
			const missingStableIdentity = deck?.cards.some(
				(card) => !currentIdentities.has(card.id),
			);
			return {
				kind: "blocked",
				reason: missingStableIdentity ? "source-needs-repair" : "migration-required",
			};
		}
		// Only the target's existing identities need a global uniqueness check.
		// Never filter other sources by tags: duplicates can live outside configured decks.
		if (cards.length > 0) {
			const ids = new Set(cards.map((card) => card.id));
			if (!hasUniqueMarkers(target, ids))
				return { kind: "blocked", reason: "source-needs-repair" };
			const result = sourceStore.checkOtherIdentities
				? await sourceStore.checkOtherIdentities(input.path, ids)
				: checkDocuments(input.path, ids, listed ?? (await sourceStore.list()));
			if (result === "changed") return { kind: "source-changing" };
			if (result === "duplicate") {
				return { kind: "blocked", reason: "source-needs-repair" };
			}
		}
		return { kind: "ready", document: target, deck, cards };
	} catch (error) {
		return {
			kind: "failed",
			message: error instanceof Error ? error.message : "Card source preparation failed",
		};
	}
}

function hasUniqueMarkers(target: ContinuitySourceDocument, ids: ReadonlySet<string>): boolean {
	const seen = new Set<string>();
	for (const line of target.content.split(/\r?\n/)) {
		const id = extractCardIdentityMarker(line);
		if (!id || !ids.has(id)) continue;
		if (seen.has(id)) return false;
		seen.add(id);
	}
	return seen.size === ids.size;
}

function checkDocuments(
	path: string,
	ids: ReadonlySet<string>,
	documents: readonly ContinuitySourceDocument[],
): "duplicate" | "clear" {
	for (const document of documents) {
		if (document.path === path) continue;
		for (const line of document.content.split(/\r?\n/)) {
			const id = extractCardIdentityMarker(line);
			if (id && ids.has(id)) return "duplicate";
		}
	}
	return "clear";
}
