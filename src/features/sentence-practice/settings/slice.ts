import { settingsRecord, type SettingsSlice } from "../../../core/settings/slice";
import { normalizeLogFilePath } from "../domain/markdownLog";
import {
	clampQuestionCount,
	DEFAULT_DIFFICULTY,
	DEFAULT_LOG_FILE_PATH,
	DEFAULT_QUESTION_COUNT,
	normalizeDifficulty,
	type SentencePracticeMode,
	type SentencePracticeSettingsSnapshot,
} from "../domain/types";

export type SentencePracticeSettings = SentencePracticeSettingsSnapshot;

function normalizeMode(value: unknown): SentencePracticeMode {
	return value === "words" ? "words" : "free";
}

function normalizeEngineId(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

export const sentencePracticeSettingsSlice: SettingsSlice<{
	sentencePractice: SentencePracticeSettings;
}> = {
	id: "sentencePractice",
	keys: ["sentencePractice"],

	defaults: () => ({
		sentencePractice: {
			enabled: true,
			engineId: "",
			logFilePath: DEFAULT_LOG_FILE_PATH,
			defaultMode: "free",
			defaultDifficulty: DEFAULT_DIFFICULTY,
			defaultQuestionCount: DEFAULT_QUESTION_COUNT,
			hideTargetWords: false,
		},
	}),

	normalize: (raw) => {
		const value = settingsRecord(settingsRecord(raw).sentencePractice);
		const rawCount =
			typeof value.defaultQuestionCount === "number"
				? value.defaultQuestionCount
				: DEFAULT_QUESTION_COUNT;
		return {
			sentencePractice: {
				enabled: value.enabled !== false,
				engineId: normalizeEngineId(value.engineId),
				logFilePath: normalizeLogFilePath(value.logFilePath, DEFAULT_LOG_FILE_PATH),
				defaultMode: normalizeMode(value.defaultMode),
				defaultDifficulty: normalizeDifficulty(value.defaultDifficulty),
				defaultQuestionCount: clampQuestionCount(rawCount),
				hideTargetWords: value.hideTargetWords === true,
			},
		};
	},

	clone: (document) => ({ sentencePractice: { ...document.sentencePractice } }),
};
