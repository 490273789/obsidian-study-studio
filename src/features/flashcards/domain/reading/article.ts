import { matchesForm } from "./inflection";
import type { ReadingRequest } from "./reading";
import type { ReadingWord } from "./words";

export class ReadingError extends Error {
	constructor(
		reason: string,
		readonly split?: ReadingWord[],
	) {
		super(reason);
	}
}

function check(ok: unknown, reason = "invalid JSON structure"): asserts ok {
	if (!ok) throw new ReadingError(reason);
}
function record(value: unknown): Record<string, unknown> {
	check(value && typeof value === "object" && !Array.isArray(value));
	return value as Record<string, unknown>;
}
function line(value: unknown, chinese = false) {
	check(
		typeof value === "string" && value.trim() && value.length <= 600 && !/[\r\n]/.test(value),
	);
	check(
		chinese
			? /\p{Script=Han}/u.test(value)
			: /[a-z]/i.test(value) && !/\p{Script=Han}/u.test(value),
		"wrong language",
	);
	return value.trim();
}

export interface Target {
	card: ReadingWord;
	sentence: number;
	start: number;
	form: string;
	meaning: string;
	phrase: string;
	usage: string;
}

function locate(sentences: string[], form: string, phrase: string, targets: Target[]) {
	const letter = /[\p{L}\p{N}]/u;
	for (const [sentence, text] of sentences.entries()) {
		const offset = text.indexOf(phrase);
		if (offset < 0) continue;
		for (let i = phrase.indexOf(form); i >= 0; i = phrase.indexOf(form, i + 1)) {
			const start = offset + i,
				end = start + form.length;
			if (letter.test(text.charAt(start - 1)) || letter.test(text.charAt(end))) continue;
			if (
				!targets.some(
					(t) =>
						t.sentence === sentence && t.start < end && t.start + t.form.length > start,
				)
			)
				return { sentence, start };
		}
	}
	throw new ReadingError("form or phrase missing from sentence");
}

function parseObject(raw: string) {
	let value: unknown;
	try {
		value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""));
	} catch {
		throw new ReadingError("invalid JSON");
	}
	return record(value);
}

export function verifyReview(raw: string, article: Article) {
	const { senses, translations } = parseObject(raw);
	function verify(flags: unknown, count: number, reason: string) {
		check(
			Array.isArray(flags) &&
				flags.length === count &&
				flags.every((flag) => typeof flag === "boolean"),
			"incomplete semantic review",
		);
		const failed = flags.flatMap((flag, i) => (flag ? [] : [i]));
		check(!failed.length, reason + " at indices " + failed.join(", "));
	}
	verify(senses, article.targets.length, "wrong sense or usage for target");
	verify(translations, article.sentences.length, "incorrect sentence translation");
}

export function parseArticle(raw: string, request: ReadingRequest) {
	const { title, paragraphs, uses, split } = parseObject(raw);
	const { words, level, topic, exact } = request;
	function resolve(index: unknown) {
		check(
			typeof index === "number" && Number.isInteger(index) && words[index],
			"invalid word index",
		);
		return words[index];
	}
	if (Array.isArray(split)) {
		const proposed = [...new Set(split.map(resolve))];
		check(proposed.length && proposed.length < words.length && proposed.length <= 10);
		throw new ReadingError("split", proposed);
	}
	check(
		Array.isArray(paragraphs) && paragraphs.length >= 2 && paragraphs.length <= 4,
		"need 2-4 paragraphs",
	);
	const sentences = paragraphs.flatMap((p) => {
		check(Array.isArray(p) && p.length);
		return p.map((item: unknown, i: number) => {
			const row = record(item);
			return { en: line(row.en), zh: line(row.zh, true), paragraph: i === 0 };
		});
	});
	const unique = new Set(sentences.map(({ en }) => en.toLowerCase()));
	check(unique.size >= sentences.length * 0.8, "avoid repeated sentences");
	check(
		new Set(sentences.map(({ zh }) => zh)).size >= unique.size * 0.8,
		"avoid repeated translations",
	);
	const wordCount = sentences.reduce(
		(n, s) => n + (s.en.match(/[a-z]+(?:[-'’][a-z]+)*/gi)?.length ?? 0),
		0,
	);
	check(wordCount >= 90 && wordCount <= 120, "need 90-120 English words");
	check(
		Array.isArray(uses) &&
			uses.length <= 10 &&
			(exact ? uses.length === words.length : uses.length >= 5),
		"incorrect target count",
	);
	const targets: Target[] = [];
	for (const item of uses) {
		const use = record(item),
			card = resolve(use.index);
		check(
			!targets.some((t) => t.card.word.toLowerCase() === card.word.toLowerCase()),
			"duplicate target",
		);
		const form = line(use.form),
			phrase = line(use.phrase);
		check(
			matchesForm(card.word, form),
			"use the entire target word or phrase, preferably its base form",
		);
		const position = locate(
			sentences.map((s) => s.en),
			form,
			phrase,
			targets,
		);
		targets.push({
			card,
			form,
			phrase,
			...position,
			meaning: line(use.meaning, true),
			usage: line(use.usage, true),
		});
	}
	check(
		targets.some((t) => t.card === words[0]),
		"missing first target",
	);
	return { title: line(title), sentences, targets, wordCount, level, topic };
}
export type Article = ReturnType<typeof parseArticle>;
