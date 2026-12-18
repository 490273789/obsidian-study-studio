import type { ReadingWord } from "./words";
import { candidates } from "./reading";
import type { DeckHome } from "../decks/deckHome";
import { shuffleArray } from "../../../../core/shared/utils";
import type { StudyResultSnapshot } from "../sessions/sessionLifecycle";

import type { SessionPersistencePort } from "../sessions/sessionPersistence";

export function studyWords(
	source: Pick<SessionPersistencePort, "getCard">,
	result: StudyResultSnapshot,
): { words: ReadingWord[]; fallback: boolean } {
	const weak = new Set(result.lapseCards?.map((card) => card.identity));
	const ids = new Set([...weak, ...(result.studiedCardIds ?? [])]);
	const cards = Array.from(ids).flatMap((id) => source.getCard(result.originDeck.id, id) ?? []);
	const words = candidates([{ id: result.originDeck.id, cards }], false, 0);
	const lapses = words.filter((word) => weak.has(word.id));
	return { words: lapses.length ? lapses : words, fallback: !lapses.length };
}

export function deckWords(home: DeckHome, deckId: string, daily: boolean): ReadingWord[] {
	const ids = deckId ? [deckId] : home.getSnapshot().decks.map((deck) => deck.id);
	const decks = ids.flatMap((id) => home.getDeck(id) ?? []);
	if (!daily) return candidates(decks, false, Date.now());
	const words = candidates(decks, true, Date.now());
	return shuffleArray(words)
		.sort((a, b) => a.priority - b.priority)
		.slice(0, 30);
}

// Never expose an entire large deck or repeated spellings to a single model request.
export function group(words: readonly ReadingWord[], manual: boolean) {
	const batch: ReadingWord[] = [];
	const seen = new Set<string>();
	for (const word of words) {
		const key = word.word.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		batch.push(word);
		if (batch.length === 30) break;
	}
	return { words: batch, exact: batch.length <= 5 || (manual && batch.length <= 10) };
}
