import type { FlashCard } from "../../../../core/shared/types";
import { extractSpellingWord } from "../cards/spellingWord";

export interface ReadingWord {
	id: string;
	deckId: string;
	word: string;
	meaning: string;
	/** Original short definition, retained locally when the learner selects a sense. */
	sourceMeaning?: string;
}

export function readingWord({ id, front, back, sourceFile }: FlashCard): ReadingWord | null {
	const word = extractSpellingWord(front);
	if (!word || word.length > 80 || word.split(/\s+/).length > 6) return null;
	const meaning = back
		.replace(/<!--[\s\S]*?-->|!?\[\[.*?\]\]|!\[.*?\]\(.*?\)|https?:\/\/\S+|<[^>]*>/g, " ")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[*_#]/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 100);
	return { id, word, meaning, deckId: sourceFile };
}

export function stillMatches(expected: ReadingWord, card: FlashCard) {
	const current = readingWord(card);
	return (
		current?.word === expected.word &&
		current.meaning === (expected.sourceMeaning ?? expected.meaning)
	);
}
