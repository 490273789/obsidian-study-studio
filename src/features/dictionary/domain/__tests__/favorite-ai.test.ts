import { describe, expect, it, vi } from "vite-plus/test";
import type { AiService } from "../../../../core/ai";
import { generateFavoriteDraft, isFavoriteAiWord, parseFavoriteAiDraft } from "../favorite-ai";

function response(overrides: Record<string, unknown> = {}): string {
	return JSON.stringify({
		definitions: [
			{ partOfSpeech: "n.", meanings: ["交换", "交流"] },
			{ partOfSpeech: "vt.", meanings: ["交换", "兑换"] },
		],
		phonetic: "ɪksˈtʃeɪndʒ",
		morphology: [],
		example: {
			sentence: "We exchanged ideas after the meeting.",
			translation: "会议结束后我们交流了想法。",
		},
		...overrides,
	});
}

describe("favorite AI draft", () => {
	it("formats common meanings and one bilingual example, without an empty morphology block", () => {
		expect(parseFavoriteAiDraft(response(), "exchange")).toEqual({
			meaning: "n. 交换；交流\nvt. 交换；兑换",
			note: "/ɪksˈtʃeɪndʒ/\n\nWe exchanged ideas after the meeting.\n会议结束后我们交流了想法。",
		});
	});
	it("groups repeated parts of speech and formats provided morphology", () => {
		const result = parseFavoriteAiDraft(
			response({
				definitions: [
					{ partOfSpeech: "vt.", meanings: ["交换"] },
					{ partOfSpeech: "vt.", meanings: ["交换", "兑换"] },
				],
				morphology: [
					{
						kind: "prefix",
						form: "re-",
						englishMeaning: "again",
						chineseMeaning: "再次",
					},
					{ kind: "root", form: "play", englishMeaning: "play", chineseMeaning: "播放" },
				],
			}),
			"replay",
		);
		expect(result.meaning).toBe("vt. 交换；兑换");
		expect(result.note).toContain("\n\nprefix: re- = again 再次\nroot: play = play 播放\n\n");
	});
	it.each(["θɪŋk", "ˈθɜrti", "ðɪs", "ˈbʌt̬ɚ", "ˈwɔːtɚ"])("accepts American IPA %s", (phonetic) => {
		expect(parseFavoriteAiDraft(response({ phonetic }), "word").note).toContain(
			`/${phonetic}/`,
		);
	});
	it("accepts words and phrases but never includes morphology for a phrase", () => {
		for (const word of ["take off", "mother-in-law", "don't", "Exchange"])
			expect(isFavoriteAiWord(word)).toBe(true);
		for (const word of ["你好", "word\n;;", "<script>", "123", ""])
			expect(isFavoriteAiWord(word)).toBe(false);
		expect(
			parseFavoriteAiDraft(
				response({
					morphology: [
						{
							kind: "root",
							form: "take",
							englishMeaning: "take",
							chineseMeaning: "拿",
						},
					],
				}),
				"take off",
			).note,
		).not.toContain("root:");
	});
	it.each([
		"not json",
		"{}",
		response({ definitions: [] }),
		response({ phonetic: "" }),
		response({ phonetic: "中文" }),
		response({ example: { sentence: "English sentence.", translation: "" } }),
		response({ example: { sentence: "", translation: "中文" } }),
		response({ definitions: [{ partOfSpeech: "noun", meanings: ["词义"] }] }),
		response({ definitions: [{ partOfSpeech: "n.", meanings: ["English only"] }] }),
		response({ phonetic: "test\n;;" }),
		response({ morphology: [{ kind: "guess" }] }),
		response({ definitions: [{ partOfSpeech: "n.", meanings: ["中".repeat(8001)] }] }),
		response({ example: { sentence: "x".repeat(16001), translation: "中文" } }),
	])("rejects invalid, incomplete, unsafe or oversized responses", (text) => {
		expect(() => parseFavoriteAiDraft(text, "exchange")).toThrow("invalid-response");
	});
});

describe("generateFavoriteDraft", () => {
	it("rejects invalid words and blank config ids before calling AiService.generate", async () => {
		const generate = vi.fn<AiService["generate"]>();
		const ai: Pick<AiService, "generate"> = { generate };
		const signal = new AbortController().signal;

		await expect(generateFavoriteDraft(ai, "你好", "llm-1", signal)).rejects.toMatchObject({
			code: "invalid-input",
		});
		await expect(generateFavoriteDraft(ai, "exchange", "   ", signal)).rejects.toMatchObject({
			code: "config-not-found",
		});
		expect(generate).not.toHaveBeenCalled();
	});

	it("delegates JSON draft generation to AiService.generate and parses the response", async () => {
		const generate = vi.fn<AiService["generate"]>().mockResolvedValue({
			configId: "llm-1",
			model: "gpt-test",
			text: response(),
			usage: null,
		});
		const ai: Pick<AiService, "generate"> = { generate };
		const signal = new AbortController().signal;

		const draft = await generateFavoriteDraft(ai, "exchange", "llm-1", signal);
		expect(generate).toHaveBeenCalledWith({
			configId: "llm-1",
			signal,
			jsonMode: true,
			thinkingEnabled: false,
			messages: [
				expect.objectContaining({ role: "system" }),
				{ role: "user", text: "exchange" },
			],
		});
		expect(draft).toEqual({
			meaning: "n. 交换；交流\nvt. 交换；兑换",
			note: "/ɪksˈtʃeɪndʒ/\n\nWe exchanged ideas after the meeting.\n会议结束后我们交流了想法。",
		});
	});
});
