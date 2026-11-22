import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_LOG_FILE_PATH } from "../../domain/types";
import { sentencePracticeSettingsSlice } from "../slice";

const normalize = (raw: unknown) => sentencePracticeSettingsSlice.normalize(raw).sentencePractice;

describe("sentencePracticeSettingsSlice", () => {
	it("provides defaults and clamps out-of-range values", () => {
		expect(sentencePracticeSettingsSlice.defaults().sentencePractice).toEqual({
			enabled: true,
			engineId: "",
			logFilePath: DEFAULT_LOG_FILE_PATH,
			defaultMode: "free",
			defaultDifficulty: 2,
			defaultQuestionCount: 5,
			hideTargetWords: false,
		});

		expect(
			normalize({
				sentencePractice: {
					enabled: false,
					engineId: " deepseek-1 ",
					logFilePath: "Notes/practice",
					defaultMode: "words",
					defaultDifficulty: 99,
					defaultQuestionCount: 25,
					hideTargetWords: true,
				},
			}),
		).toEqual({
			enabled: false,
			engineId: "deepseek-1",
			logFilePath: "Notes/practice.md",
			defaultMode: "words",
			defaultDifficulty: 2,
			defaultQuestionCount: 10,
			hideTargetWords: true,
		});
	});

	it("falls back to default log path when persisted path is unsafe", () => {
		expect(
			normalize({
				sentencePractice: {
					logFilePath: "../../outside.md",
					defaultQuestionCount: 0,
				},
			}),
		).toMatchObject({
			logFilePath: DEFAULT_LOG_FILE_PATH,
			defaultQuestionCount: 1,
		});
	});
});
