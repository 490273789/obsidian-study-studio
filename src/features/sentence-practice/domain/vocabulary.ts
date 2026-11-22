import { MAX_TARGET_WORDS } from "./types";

export type TargetVocabularyResult =
	| { readonly ok: true; readonly words: readonly string[] }
	| { readonly ok: false; readonly reason: "empty" }
	| {
			readonly ok: false;
			readonly reason: "too-many";
			readonly count: number;
			readonly max: number;
			readonly words: readonly string[];
	  }
	| {
			readonly ok: false;
			readonly reason: "invalid-token";
			readonly invalidTokens: readonly string[];
	  };

const DELIMITER_PATTERN = /[\r\n,，;；]+/;
const HAS_LATIN_LETTER = /[A-Za-z]/;
const ALLOWED_TOKEN_CHARS = /^[A-Za-z0-9\s'’./-]+$/;
const MAX_TOKEN_LENGTH = 80;

function normalizeToken(token: string): string {
	return token.trim().replace(/\s+/g, " ");
}

function isValidTargetToken(token: string): boolean {
	return (
		token.length > 0 &&
		token.length <= MAX_TOKEN_LENGTH &&
		HAS_LATIN_LETTER.test(token) &&
		ALLOWED_TOKEN_CHARS.test(token)
	);
}

/**
 * Parses learner-supplied target words or English phrases.
 *
 * Splits on newlines, commas, and semicolons (never spaces, so multi-word phrases
 * such as "take off" remain intact), deduplicates case-insensitively while
 * preserving first-seen casing, and blocks inputs exceeding `MAX_TARGET_WORDS`
 * instead of silently truncating them.
 */
export function parseTargetVocabulary(raw: string): TargetVocabularyResult {
	const chunks = raw.split(DELIMITER_PATTERN);
	const words: string[] = [];
	const seen = new Set<string>();
	const invalidTokens: string[] = [];

	for (const chunk of chunks) {
		const normalized = normalizeToken(chunk);
		if (!normalized) continue;
		if (!isValidTargetToken(normalized)) {
			invalidTokens.push(normalized);
			continue;
		}
		const key = normalized.toLocaleLowerCase("en-US");
		if (seen.has(key)) continue;
		seen.add(key);
		words.push(normalized);
	}

	if (invalidTokens.length > 0) {
		return { ok: false, reason: "invalid-token", invalidTokens };
	}
	if (words.length === 0) {
		return { ok: false, reason: "empty" };
	}
	if (words.length > MAX_TARGET_WORDS) {
		return {
			ok: false,
			reason: "too-many",
			count: words.length,
			max: MAX_TARGET_WORDS,
			words,
		};
	}
	return { ok: true, words };
}
