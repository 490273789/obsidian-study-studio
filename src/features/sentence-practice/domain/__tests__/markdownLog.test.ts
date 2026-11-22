import { describe, expect, it } from "vite-plus/test";
import {
	appendSentencePracticeRecord,
	formatSentencePracticeRecord,
	normalizeLogFilePath,
	parseSentencePracticeLog,
	removeSentencePracticeRecord,
} from "../markdownLog";
import type { SentencePracticeRecord } from "../types";

const sampleRecord1: SentencePracticeRecord = {
	id: "sp_1",
	createdAt: new Date(2026, 10, 22, 20, 30, 10).getTime(),
	mode: "free",
	difficulty: 2,
	topic: "日常通勤",
	targetWords: [],
	averageScore: 8.5,
	summary: "整体表达流畅，注意介词搭配。",
	weakPoints: ["介词搭配", "一般现在时三单"],
	items: [
		{
			index: 1,
			promptZh: "我每天坐地铁去上班。",
			userAnswer: "I take the subway to work every day.",
			score: 9,
			verdict: "correct",
			feedback: "地道自然。",
			referenceAnswers: ["I take the subway to work every day."],
		},
		{
			index: 2,
			promptZh: "会议通常在九点开始。",
			userAnswer: "",
			score: 0,
			verdict: "unanswered",
			feedback: "本题未作答。",
			referenceAnswers: [
				"The meeting usually starts at nine.",
				"Meetings normally begin at 9 a.m.",
			],
		},
	],
};

const sampleRecord2: SentencePracticeRecord = {
	id: "sp_2",
	createdAt: new Date(2026, 10, 22, 20, 30, 50).getTime(),
	mode: "words",
	difficulty: 4,
	topic: "",
	targetWords: ["in spite of"],
	averageScore: 8.0,
	summary: "目标词使用恰当 <!-- test -->。",
	weakPoints: [],
	items: [
		{
			index: 1,
			promptZh: "尽管任务紧迫，团队还是按期交付了。",
			targetWord: "in spite of",
			userAnswer: "In spite of the tight schedule, the team delivered on time.",
			score: 8,
			verdict: "mostly-correct",
			feedback: "结构清晰，可继续优化衔接。",
			targetWordFeedback: "in spite of 后接名词短语非常准确。",
			referenceAnswers: ["Despite the tight schedule, the team delivered on time."],
		},
	],
};

describe("markdownLog", () => {
	it("normalizes log file paths and blocks traversal or illegal characters", () => {
		expect(normalizeLogFilePath("Notes/english")).toBe("Notes/english.md");
		expect(normalizeLogFilePath("\\Study\\log.MD")).toBe("Study/log.MD");
		expect(normalizeLogFilePath("../secret.md", "")).toBe("");
		expect(normalizeLogFilePath("bad:name.md", "")).toBe("");
	});

	it("round-trips records including comment delimiters and sorts newest first", () => {
		const combined = appendSentencePracticeRecord(
			appendSentencePracticeRecord("", sampleRecord1),
			sampleRecord2,
		);
		const parsed = parseSentencePracticeLog(combined);
		expect(parsed.malformedCount).toBe(0);
		expect(parsed.records).toHaveLength(2);
		expect(parsed.records[0]!.id).toBe("sp_2");
		expect(parsed.records[0]!.summary).toBe("目标词使用恰当 <!-- test -->。");
		expect(parsed.records[0]!.items[0]!.targetWord).toBe("in spite of");
		expect(parsed.records[1]!).toEqual(sampleRecord1);
	});

	it("preserves handwritten notes, frontmatter, and CRLF line endings on append and remove", () => {
		const prefix =
			"---\r\ntags: [english]\r\n---\r\n\r\n# My Notes\r\n\r\nKeep this paragraph.\r\n";
		const afterFirst = appendSentencePracticeRecord(prefix, sampleRecord1);
		const afterSecond = appendSentencePracticeRecord(afterFirst, sampleRecord2);
		expect(afterSecond).toContain("\r\n");

		const removedFirst = removeSentencePracticeRecord(afterSecond, "sp_1");
		expect(removedFirst.changed).toBe(true);
		expect(removedFirst.content).toContain("# My Notes\r\n\r\nKeep this paragraph.\r\n");
		const parsedAfterDelete = parseSentencePracticeLog(removedFirst.content);
		expect(parsedAfterDelete.malformedCount).toBe(0);
		expect(parsedAfterDelete.records.map((r) => r.id)).toEqual(["sp_2"]);

		const removedSecond = removeSentencePracticeRecord(removedFirst.content, "sp_2");
		expect(removedSecond.changed).toBe(true);
		expect(removedSecond.content).toBe(prefix);
	});

	it("skips malformed blocks and reports malformedCount without failing valid records", () => {
		const valid = formatSentencePracticeRecord(sampleRecord1);
		const broken = [
			'<!-- study-studio:sentence-practice:start id="broken_1" v="1" -->',
			"## corrupted",
			"<!-- no closing tag",
			"",
			valid,
		].join("\n");

		const parsed = parseSentencePracticeLog(broken);
		expect(parsed.malformedCount).toBe(1);
		expect(parsed.records).toHaveLength(1);
		expect(parsed.records[0]!.id).toBe("sp_1");
	});
});
