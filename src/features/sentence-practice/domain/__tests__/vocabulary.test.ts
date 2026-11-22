import { describe, expect, it } from "vite-plus/test";
import { parseTargetVocabulary } from "../vocabulary";

describe("parseTargetVocabulary", () => {
	it("splits on newlines, English/Chinese commas and semicolons while keeping phrase spaces", () => {
		const result = parseTargetVocabulary(
			"take off, in spite of，give up on; look forward to；\nbreak down\r\n  make   sense  ",
		);
		expect(result).toEqual({
			ok: true,
			words: [
				"take off",
				"in spite of",
				"give up on",
				"look forward to",
				"break down",
				"make sense",
			],
		});
	});

	it("deduplicates case-insensitively while preserving first-seen casing", () => {
		const result = parseTargetVocabulary("Take Off, take   off, Deadline, deadline");
		expect(result).toEqual({
			ok: true,
			words: ["Take Off", "Deadline"],
		});
	});

	it("accepts up to 10 items and rejects 11 items without silent truncation", () => {
		const ten = Array.from({ length: 10 }, (_, idx) => `word${idx + 1}`).join(", ");
		expect(parseTargetVocabulary(ten)).toEqual({
			ok: true,
			words: Array.from({ length: 10 }, (_, idx) => `word${idx + 1}`),
		});

		const eleven = Array.from({ length: 11 }, (_, idx) => `word${idx + 1}`).join(", ");
		expect(parseTargetVocabulary(eleven)).toMatchObject({
			ok: false,
			reason: "too-many",
			count: 11,
			max: 10,
		});
	});

	it("returns empty for blank input and invalid-token for non-English tokens", () => {
		expect(parseTargetVocabulary(" \n , ； ")).toEqual({ ok: false, reason: "empty" });
		expect(parseTargetVocabulary("take off, 你好, 12345")).toEqual({
			ok: false,
			reason: "invalid-token",
			invalidTokens: ["你好", "12345"],
		});
	});
});
