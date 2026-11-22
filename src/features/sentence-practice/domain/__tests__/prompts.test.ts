import { describe, expect, it } from "vite-plus/test";
import {
	buildGenerationMessages,
	buildGradingMessages,
	parseGeneratedQuestions,
	parseGradingResult,
} from "../prompts";
import type { GenerateQuestionsRequest, SentencePracticeSet } from "../types";

function makeIdFactory() {
	let n = 0;
	return () => `id-${++n}`;
}

describe("sentence-practice prompts and parsers", () => {
	it("injects 1-easiest to 5-hardest CEFR guidance and parses free-mode JSON with code fence", () => {
		const level1Req: GenerateQuestionsRequest = {
			mode: "free",
			difficulty: 1,
			questionCount: 2,
			topic: "日常问候",
			targetWords: [],
			engineId: "",
		};
		const level5Req: GenerateQuestionsRequest = { ...level1Req, difficulty: 5 };

		const msg1 = buildGenerationMessages(level1Req);
		const msg5 = buildGenerationMessages(level5Req);
		expect(msg1[0]!.text).toContain("A1");
		expect(msg5[0]!.text).toContain("C1");

		const parsed = parseGeneratedQuestions(
			'```json\n{"questions":[{"promptZh":"今天天气真好。"},{"promptZh":"我每天早上喝咖啡。"}]}\n```',
			level1Req,
			makeIdFactory(),
		);
		expect(parsed).toEqual([
			{ id: "id-1", index: 1, promptZh: "今天天气真好。" },
			{ id: "id-2", index: 2, promptZh: "我每天早上喝咖啡。" },
		]);
	});

	it("aligns target words cleanly in words mode and rejects mismatched counts", () => {
		const wordsReq: GenerateQuestionsRequest = {
			mode: "words",
			difficulty: 3,
			questionCount: 2,
			topic: "",
			targetWords: ["take off", "in spite of"],
			engineId: "",
		};
		const parsed = parseGeneratedQuestions(
			JSON.stringify({
				questions: [
					{ promptZh: "尽管下着大雨，他还是按时到了。", targetWord: "IN SPITE OF" },
					{ promptZh: "飞机将于十分钟后起飞。", targetWord: "take off" },
				],
			}),
			wordsReq,
			makeIdFactory(),
		);
		expect(parsed).toEqual([
			{
				id: "id-1",
				index: 1,
				promptZh: "飞机将于十分钟后起飞。",
				targetWord: "take off",
			},
			{
				id: "id-2",
				index: 2,
				promptZh: "尽管下着大雨，他还是按时到了。",
				targetWord: "in spite of",
			},
		]);

		expect(() =>
			parseGeneratedQuestions(
				JSON.stringify({ questions: [{ promptZh: "只有一题。", targetWord: "take off" }] }),
				wordsReq,
				makeIdFactory(),
			),
		).toThrow();
	});

	it("grades a full set, enforces unanswered=0, and computes average score deterministically", () => {
		const set: SentencePracticeSet = {
			id: "set-1",
			createdAt: 1_700_000_000_000,
			mode: "words",
			difficulty: 2,
			topic: "",
			targetWords: ["take off", "deadline"],
			questions: [
				{ id: "q1", index: 1, promptZh: "飞机马上要起飞了。", targetWord: "take off" },
				{ id: "q2", index: 2, promptZh: "我们必须在周五前完成。", targetWord: "deadline" },
			],
		};
		const answers = { q1: "The plane is about to take off.", q2: "   " };
		const messages = buildGradingMessages({ set, answers, engineId: "" });
		expect(messages[1]!.text).toContain('"answered": false');

		const record = parseGradingResult(
			JSON.stringify({
				summary: "第一句表达地道，第二句未作答。",
				weakPoints: ["时间状语表达"],
				items: [
					{
						index: 1,
						score: 9,
						verdict: "correct",
						feedback: "语法和短语搭配完全正确。",
						referenceAnswers: ["The plane is about to take off."],
						targetWordFeedback: "take off 使用自然准确。",
					},
					{
						index: 2,
						// Even if model mistakenly gives a non-zero score to blank input, parser enforces 0/unanswered.
						score: 5,
						verdict: "needs-work",
						feedback: "未作答。",
						referenceAnswers: [
							"We must meet the deadline by Friday.",
							"We have to finish it before Friday's deadline.",
						],
						targetWordFeedback: "可尝试用 meet the deadline。",
					},
				],
			}),
			{ set, answers, engineId: "" },
			"rec-1",
			1_700_000_010_000,
		);

		expect(record.averageScore).toBe(4.5);
		expect(record.items[0]!.verdict).toBe("correct");
		expect(record.items[1]!.score).toBe(0);
		expect(record.items[1]!.verdict).toBe("unanswered");
		expect(record.items[1]!.referenceAnswers).toHaveLength(2);
	});
});
