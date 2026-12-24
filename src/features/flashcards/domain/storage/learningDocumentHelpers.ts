import type { Deck, SpellingCardProgress } from "../../../../core/shared/types";
import type { PersistedCardIdentityContinuityState } from "../identity/cardIdentityContinuity";
import { FlashcardPersistenceError, type LearningStateDocument } from "./persistenceTypes";

/** Compare JSON learning values structurally; record insertion order is irrelevant. */
export function equalLearningValue(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
		return false;
	}
	const leftIsArray = Array.isArray(left);
	const rightIsArray = Array.isArray(right);
	if (leftIsArray || rightIsArray) {
		if (!leftIsArray || !rightIsArray) return false;
		const leftArr = left as readonly unknown[];
		const rightArr = right as readonly unknown[];
		const len = leftArr.length;
		if (len !== rightArr.length) return false;
		for (let index = 0; index < len; index++) {
			if (!equalLearningValue(leftArr[index], rightArr[index])) return false;
		}
		return true;
	}
	const leftRecord = left as Record<string, unknown>;
	const rightRecord = right as Record<string, unknown>;
	const leftKeys = Object.keys(leftRecord);
	const rightKeys = Object.keys(rightRecord);
	const len = leftKeys.length;
	if (len !== rightKeys.length) return false;
	for (let index = 0; index < len; index++) {
		const key = leftKeys[index]!;
		if (!Object.prototype.hasOwnProperty.call(rightRecord, key)) return false;
		if (!equalLearningValue(leftRecord[key], rightRecord[key])) return false;
	}
	return true;
}

/**
 * Compares two LearningStateDocument instances by comparing smaller/faster
 * partitions first, checking cards only when all other metadata matches.
 */
export function equalLearningDocument(
	left: LearningStateDocument | undefined,
	right: LearningStateDocument | undefined,
): boolean {
	if (left === right) return true;
	if (!left || !right) return false;
	if (left.journalSeq !== right.journalSeq) return false;
	if (!equalLearningValue(left.journalWriters, right.journalWriters)) return false;
	if (!equalLearningValue(left.continuity, right.continuity)) return false;
	if (!equalLearningValue(left.challengeProgress, right.challengeProgress)) return false;
	if (!equalLearningValue(left.decks, right.decks)) return false;
	if (!equalLearningValue(left.spellingProgress, right.spellingProgress)) return false;
	if (!equalLearningValue(left.studyHistory, right.studyHistory)) return false;
	if (!equalLearningValue(left.dailyLearningActivities, right.dailyLearningActivities)) {
		return false;
	}
	if (!equalLearningValue(left.cards, right.cards)) return false;
	return true;
}

export function retainUnindexedLearning(
	nextDecks: Map<string, Deck>,
	previousDecks: ReadonlyMap<string, Deck>,
	sources: PersistedCardIdentityContinuityState["sources"],
	placeholderDeckId: string,
): void {
	const indexedIds = new Set(
		Array.from(nextDecks.values()).flatMap((deck) => deck.cards.map((card) => card.id)),
	);
	for (const [path, placeholder] of previousDecks) {
		const condition = sources[path];
		const keep =
			path === placeholderDeckId ||
			(condition?.type === "last-known-good" && condition.reason === "source-failure");
		if (!keep || placeholder.tag || nextDecks.has(path)) continue;
		const cards = placeholder.cards.filter((card) => {
			const source = sources[card.sourceFile];
			const unresolved =
				!card.sourceFile ||
				(source?.type === "last-known-good" && source.reason === "source-failure");
			if (unresolved && indexedIds.has(card.id)) {
				// The scan already deferred claims to known unresolved identities.
				// Learning can Sync during the scan and add another one before commit.
				throw new FlashcardPersistenceError(
					"invariant-violated",
					"Learning changed during an incomplete source scan. Refresh to verify card identities.",
					true,
				);
			}
			return unresolved;
		});
		if (path === placeholderDeckId && cards.length === 0) continue;
		nextDecks.set(
			path,
			cards.length === placeholder.cards.length ? placeholder : { ...placeholder, cards },
		);
	}
}

export function createEmptyContinuityState(): PersistedCardIdentityContinuityState {
	return {
		sources: {},
		issues: [],
		journal: null,
	};
}

export function emptyLearningState(): LearningStateDocument {
	return {
		cards: {},
		decks: {},
		studyHistory: [],
		dailyLearningActivities: [],
		spellingProgress: {},
		continuity: createEmptyContinuityState(),
	};
}

export function normalizeJournalSeq(value: unknown): number {
	return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

export function sameDeckObjects(
	left: ReadonlyMap<string, Deck>,
	right: ReadonlyMap<string, Deck>,
): boolean {
	if (left.size !== right.size) return false;
	for (const [deckId, deck] of right) {
		if (left.get(deckId) !== deck) return false;
	}
	return true;
}

export function cloneContinuityState(
	state: PersistedCardIdentityContinuityState | undefined,
): PersistedCardIdentityContinuityState {
	if (!state) return createEmptyContinuityState();
	return {
		sources: Object.fromEntries(
			Object.entries(state.sources ?? {}).map(([path, condition]) => [
				path,
				{ ...condition },
			]),
		),
		issues: (state.issues ?? []).map((issue) => ({
			...issue,
			affectedSources: [...issue.affectedSources],
			candidates: (issue.candidates ?? []).map((candidate) => ({ ...candidate })),
			...(issue.type === "identity-ambiguity"
				? { missingIdentities: [...issue.missingIdentities] }
				: {}),
		})),
		journal: state.journal
			? {
					...state.journal,
					completedSources: [...state.journal.completedSources],
					pendingSources: [...state.journal.pendingSources],
					sources: (state.journal.sources ?? []).map((source) => ({
						...source,
						identityMap: { ...source.identityMap },
					})),
				}
			: null,
	};
}

export function normalizeSpellingProgress(
	value: Record<string, SpellingCardProgress> | undefined,
): Record<string, SpellingCardProgress> {
	if (!value || typeof value !== "object") return {};
	const normalized: Record<string, SpellingCardProgress> = {};
	for (const [cardId, progress] of Object.entries(value)) {
		if (
			!progress ||
			typeof progress.attempts !== "number" ||
			typeof progress.correctAttempts !== "number" ||
			typeof progress.correctStreak !== "number" ||
			typeof progress.lastAttemptAt !== "number"
		) {
			continue;
		}
		normalized[cardId] = {
			attempts: Math.max(0, progress.attempts),
			correctAttempts: Math.max(0, progress.correctAttempts),
			correctStreak: Math.max(0, progress.correctStreak),
			lastAttemptAt: progress.lastAttemptAt,
			...(typeof progress.lastIncorrectAt === "number"
				? { lastIncorrectAt: progress.lastIncorrectAt }
				: {}),
		};
	}
	return normalized;
}

export function cloneSpellingProgress(
	progress: Readonly<Record<string, SpellingCardProgress>>,
): Record<string, SpellingCardProgress> {
	return Object.fromEntries(
		Object.entries(progress).map(([cardId, value]) => [cardId, { ...value }]),
	);
}

export function applySpellingAttempt(
	progress: Record<string, SpellingCardProgress>,
	cardId: string,
	correct: boolean,
	attemptedAt: number,
): void {
	const current = progress[cardId] ?? {
		attempts: 0,
		correctAttempts: 0,
		correctStreak: 0,
		lastAttemptAt: attemptedAt,
	};
	progress[cardId] = {
		...current,
		attempts: current.attempts + 1,
		correctAttempts: current.correctAttempts + (correct ? 1 : 0),
		correctStreak: correct ? current.correctStreak + 1 : 0,
		lastAttemptAt: attemptedAt,
		...(correct ? {} : { lastIncorrectAt: attemptedAt }),
	};
}
