import type { AiMessage } from "../../../core/ai";
import { isRecord } from "../../../core/shared/isRecord";
import {
	getDifficultyDescriptor,
	verdictForScore,
	type GenerateQuestionsRequest,
	type GradedSentenceItem,
	type GradeSetRequest,
	type SentencePracticeQuestion,
	type SentencePracticeRecord,
	type SentenceVerdict,
} from "./types";

const MAX_RESPONSE_TEXT_LENGTH = 120_000;
const HAS_CHINESE = /[\u3400-\u9fff]/u;
const HAS_LATIN = /[A-Za-z]/;

function stripCodeFence(text: string): string {
	const trimmed = text.trim();
	const fenced = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
	return fenced ? fenced[1]!.trim() : trimmed;
}

/** Parses a JSON object returned by an LLM, stripping a single optional code fence. */
export function extractJsonObject(rawText: string): Record<string, unknown> {
	if (rawText.length > MAX_RESPONSE_TEXT_LENGTH) {
		throw new Error("Response too large");
	}
	const cleaned = stripCodeFence(rawText);
	const parsed: unknown = JSON.parse(cleaned);
	if (!isRecord(parsed)) {
		throw new Error("Expected JSON object");
	}
	return parsed;
}

function cleanSingleLine(value: unknown): string {
	if (typeof value !== "string") return "";
	return value.replace(/[\r\n]+/g, " ").trim();
}

function normalizeVerdict(value: unknown, score: number, answered: boolean): SentenceVerdict {
	if (!answered) return "unanswered";
	if (value === "correct" || value === "mostly-correct" || value === "needs-work") {
		return value;
	}
	return verdictForScore(score);
}

function clampScore(value: unknown, answered: boolean): number {
	if (!answered) return 0;
	if (typeof value !== "number" || !Number.isFinite(value)) {
		throw new Error("Invalid score");
	}
	return Math.min(10, Math.max(0, Math.round(value)));
}

export function buildGenerationMessages(request: GenerateQuestionsRequest): readonly AiMessage[] {
	const level = getDifficultyDescriptor(request.difficulty);
	const expectedCount =
		request.mode === "words" ? request.targetWords.length : request.questionCount;

	const modeRules =
		request.mode === "words"
			? [
					`出题模式：指定词汇造句（共 ${expectedCount} 句，严格 1 词 1 句，顺序与下方词汇列表一致）。`,
					"每句中文必须自然、地道，且在该难度等级下明确适合使用对应的目标英语单词/短语进行翻译。",
					'在 JSON 中每项必须包含 "promptZh" 和对应的 "targetWord"。',
				].join("\n")
			: [
					`出题模式：自由主题造句（共 ${expectedCount} 句）。`,
					request.topic.trim()
						? `指定场景或语法主题：${request.topic.trim()}。`
						: "主题不限：请覆盖多样化的日常、职场或观点表达场景，句型尽量丰富不重复。",
					'在 JSON 中每项包含 "promptZh"，不要附带英文答案或提示词。',
				].join("\n");

	const system = [
		"你是面向中文母语英语学习者的汉译英造句出题老师。",
		`难度标准：${level.promptGuidance}`,
		modeRules,
		"严格只输出一个 JSON 对象，不要包含 Markdown 解释或额外文字，格式如下：",
		'{ "questions": [{ "promptZh": "简体中文造句题目", "targetWord": "仅指定词汇模式填写" }] }',
		`questions 数组长度必须严格等于 ${expectedCount}。`,
		"每道题的 promptZh 必须是纯简体中文单句（可含合理中文标点），不得泄露英文译文。",
	].join("\n\n");

	const user =
		request.mode === "words"
			? [
					`请根据以下 ${expectedCount} 个目标词汇各生成 1 道难度为 ${level.level} 级（${level.cefr}）的中文造句题：`,
					...request.targetWords.map((word, idx) => `${idx + 1}. ${word}`),
				].join("\n")
			: `请生成 ${expectedCount} 道难度为 ${level.level} 级（${level.cefr}）的中文造句题${request.topic.trim() ? `（主题：${request.topic.trim()}）` : ""}。`;

	return [
		{ role: "system", text: system },
		{ role: "user", text: user },
	];
}

export function parseGeneratedQuestions(
	rawText: string,
	request: GenerateQuestionsRequest,
	createId: () => string,
): readonly SentencePracticeQuestion[] {
	const payload = extractJsonObject(rawText);
	if (!Array.isArray(payload.questions)) {
		throw new Error("Missing questions array");
	}
	const expectedCount =
		request.mode === "words" ? request.targetWords.length : request.questionCount;
	if (payload.questions.length !== expectedCount || expectedCount === 0) {
		throw new Error("Question count mismatch");
	}

	const rawItems = payload.questions.map((entry) => {
		if (!isRecord(entry)) throw new Error("Invalid question item");
		const promptZh = cleanSingleLine(entry.promptZh);
		if (!promptZh || !HAS_CHINESE.test(promptZh)) {
			throw new Error("Invalid Chinese prompt");
		}
		const targetWord = cleanSingleLine(entry.targetWord);
		return { promptZh, targetWord };
	});

	if (request.mode === "free") {
		return rawItems.map((item, idx) => ({
			id: createId(),
			index: idx + 1,
			promptZh: item.promptZh,
		}));
	}

	// For words mode, align returned prompts cleanly with canonical target words.
	const remaining = new Map<number, { promptZh: string; targetWord: string }>();
	rawItems.forEach((item, idx) => remaining.set(idx, item));

	const matched = request.targetWords.map((expectedWord) => {
		const expectedKey = expectedWord.toLocaleLowerCase("en-US");
		for (const [idx, candidate] of remaining) {
			if (candidate.targetWord.toLocaleLowerCase("en-US") === expectedKey) {
				remaining.delete(idx);
				return { promptZh: candidate.promptZh, targetWord: expectedWord };
			}
		}
		return null;
	});

	const unmatchedIndices = [...remaining.keys()];
	return request.targetWords.map((expectedWord, idx) => {
		const hit = matched[idx];
		if (hit) {
			return {
				id: createId(),
				index: idx + 1,
				promptZh: hit.promptZh,
				targetWord: hit.targetWord,
			};
		}
		const fallbackKey = unmatchedIndices.shift();
		const fallbackItem = fallbackKey !== undefined ? remaining.get(fallbackKey) : undefined;
		if (!fallbackItem) {
			throw new Error("Missing target word prompt");
		}
		return {
			id: createId(),
			index: idx + 1,
			promptZh: fallbackItem.promptZh,
			targetWord: expectedWord,
		};
	});
}

export function buildGradingMessages(request: GradeSetRequest): readonly AiMessage[] {
	const { set, answers } = request;
	const level = getDifficultyDescriptor(set.difficulty);

	const system = [
		"你是面向中文母语英语学习者的专业汉译英批改老师。请对一整组造句练习进行严格、有建设性的批改。",
		`本次练习难度：${level.level} 级（${level.cefr}）— ${level.promptGuidance}`,
		`练习模式：${set.mode === "words" ? "指定词汇造句（需检查目标词使用是否准确自然）" : "自由主题造句"}。`,
		"批改规则：",
		"1. 对每道题从语法、时态、拼写、固定搭配、自然度五个维度逐点点评，说明具体错因与改法。",
		"2. 对每道题提供 1 到 2 个自然、地道且符合当前难度等级的英文标准参考答案（referenceAnswers）。",
		'3. 若学生作答为空（answered: false），score 必须为 0，verdict 为 "unanswered"，仍须提供简短要点提示与 1–2 个标准参考答案。',
		"4. summary 用 1–2 句简体中文总结本组整体表现；weakPoints 总结 1–3 个最突出的共性薄弱点（若全部表现优秀可给出 1 条进阶提升建议）。",
		"5. 严格只输出一个 JSON 对象，不要包含 Markdown 代码围栏或额外说明：",
		JSON.stringify({
			summary: "整体总结",
			weakPoints: ["薄弱点1", "薄弱点2"],
			items: [
				{
					index: 1,
					score: 8,
					verdict: "mostly-correct",
					feedback: "逐点点评",
					referenceAnswers: ["Reference 1.", "Reference 2."],
					targetWordFeedback: "仅指定词汇模式填写",
				},
			],
		}),
	].join("\n\n");

	const payload = {
		mode: set.mode,
		difficulty: level.level,
		topic: set.topic || undefined,
		questions: set.questions.map((question) => {
			const rawAnswer = answers[question.id] ?? "";
			const trimmed = rawAnswer.trim();
			return {
				index: question.index,
				promptZh: question.promptZh,
				...(question.targetWord ? { targetWord: question.targetWord } : {}),
				answered: trimmed.length > 0,
				userAnswer: trimmed,
			};
		}),
	};

	return [
		{ role: "system", text: system },
		{ role: "user", text: JSON.stringify(payload, null, 2) },
	];
}

export function parseGradingResult(
	rawText: string,
	request: GradeSetRequest,
	recordId: string,
	gradedAt: number,
): SentencePracticeRecord {
	const { set, answers } = request;
	const payload = extractJsonObject(rawText);
	const summary = cleanSingleLine(payload.summary);
	if (!summary) {
		throw new Error("Missing grading summary");
	}
	if (!Array.isArray(payload.items) || payload.items.length !== set.questions.length) {
		throw new Error("Grading items length mismatch");
	}

	const weakPoints: string[] = [];
	if (Array.isArray(payload.weakPoints)) {
		for (const point of payload.weakPoints) {
			const cleaned = cleanSingleLine(point);
			if (cleaned && !weakPoints.includes(cleaned)) {
				weakPoints.push(cleaned);
			}
			if (weakPoints.length >= 3) break;
		}
	}

	const byIndex = new Map<number, Record<string, unknown>>();
	for (const rawItem of payload.items) {
		if (!isRecord(rawItem)) throw new Error("Invalid graded item");
		const idx = rawItem.index;
		if (typeof idx !== "number" || !Number.isInteger(idx) || byIndex.has(idx)) {
			throw new Error("Duplicate or invalid item index");
		}
		byIndex.set(idx, rawItem);
	}

	const items: GradedSentenceItem[] = set.questions.map((question) => {
		const rawItem = byIndex.get(question.index);
		if (!rawItem) {
			throw new Error(`Missing graded item for question ${question.index}`);
		}

		const userAnswer = cleanSingleLine(answers[question.id] ?? "");
		const answered = userAnswer.length > 0;
		const score = clampScore(rawItem.score, answered);
		const verdict = normalizeVerdict(rawItem.verdict, score, answered);

		if (!Array.isArray(rawItem.referenceAnswers)) {
			throw new Error("Missing referenceAnswers");
		}
		const referenceAnswers = rawItem.referenceAnswers
			.map((entry) => cleanSingleLine(entry))
			.filter((entry) => entry.length > 0 && HAS_LATIN.test(entry))
			.slice(0, 2);
		if (referenceAnswers.length === 0) {
			throw new Error("Empty referenceAnswers");
		}

		const feedback =
			cleanSingleLine(rawItem.feedback) ||
			(answered ? "已批改。" : "本题未作答，可参考下方标准答案。");
		const targetWordFeedback =
			question.targetWord !== undefined ? cleanSingleLine(rawItem.targetWordFeedback) : "";

		return {
			index: question.index,
			promptZh: question.promptZh,
			...(question.targetWord ? { targetWord: question.targetWord } : {}),
			userAnswer,
			score,
			verdict,
			feedback,
			referenceAnswers,
			...(targetWordFeedback ? { targetWordFeedback } : {}),
		};
	});

	const totalScore = items.reduce((sum, item) => sum + item.score, 0);
	const averageScore = Math.round((totalScore / items.length) * 10) / 10;

	return {
		id: recordId,
		createdAt: gradedAt,
		mode: set.mode,
		difficulty: set.difficulty,
		topic: set.topic,
		targetWords: [...set.targetWords],
		averageScore,
		summary,
		weakPoints,
		items,
	};
}
