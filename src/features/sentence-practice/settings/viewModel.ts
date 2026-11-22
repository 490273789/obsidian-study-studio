import { defineSettings } from "../../../core/settings/presentation";
import type { Language } from "../../../core/shared/types";
import { isValidLogFilePath, normalizeLogFilePath } from "../domain/markdownLog";
import {
	DIFFICULTY_LEVEL_VALUES,
	MAX_QUESTION_COUNT,
	MIN_QUESTION_COUNT,
	normalizeDifficulty,
} from "../domain/types";
import { sentencePracticeStrings } from "../strings/sentencePractice";
import type { SentencePracticeSettings } from "./slice";

export interface SentencePracticeLlmEngine {
	readonly id: string;
	readonly name: string;
}

export interface SentencePracticeSettingsCallbacks {
	readonly update: (patch: Partial<SentencePracticeSettings>) => Promise<void>;
	readonly onOpenAiSettings: () => void;
	readonly onPickLogFile: () => void;
	readonly onOpenLogFile: () => void;
	readonly onNotify: (message: string) => void;
	readonly onRefresh: () => void;
}

/**
 * Builds the settings presentation for Sentence Practice.
 * Credentials and base URLs remain in the shared AI engine section (ADR-0016).
 */
export function sentencePracticeSettingsPresentation(
	settings: SentencePracticeSettings,
	engines: readonly SentencePracticeLlmEngine[],
	callbacks: SentencePracticeSettingsCallbacks,
	language: Language,
) {
	const t = sentencePracticeStrings(language);
	const s = t.settings;

	return defineSettings("sentence-practice", (page) => {
		page.group("general", s.heading, (group) => {
			group.toggle(
				"enabled",
				{ name: s.enabled, description: s.enabledDesc },
				{
					value: settings.enabled,
					onChange: (enabled) => callbacks.update({ enabled }),
				},
			);
			group.select(
				"engine",
				{ name: s.engineLabel, description: s.engineDesc },
				{
					value: settings.engineId,
					options: [
						{ value: "", label: s.defaultEngine },
						...engines.map((engine) => ({ value: engine.id, label: engine.name })),
					],
					missingValueLabel: `${s.missingEngine}: ${settings.engineId}`,
					onChange: (engineId) => callbacks.update({ engineId }),
				},
			);
			group.button(
				"open-ai-settings",
				{ name: s.manageAiHeading, description: s.manageAiDesc },
				{
					label: s.openAiSettings,
					onPress: () => callbacks.onOpenAiSettings(),
				},
			);
		});

		page.group("log", t.history.pathLabel, (group) => {
			group.row(
				"log-file-path",
				{ name: s.logFileLabel, description: s.logFileDesc },
				(row) => {
					row.text("path", {
						value: settings.logFilePath,
						placeholder: s.logFilePlaceholder,
						onChange: async (raw) => {
							if (!isValidLogFilePath(raw)) {
								callbacks.onNotify(s.logFileInvalid);
								callbacks.onRefresh();
								return;
							}
							const logFilePath = normalizeLogFilePath(raw);
							await callbacks.update({ logFilePath });
							callbacks.onRefresh();
						},
					});
					row.button("pick", {
						label: s.pickLogFile,
						onPress: () => callbacks.onPickLogFile(),
					});
					row.button("open", {
						label: s.openLogFile,
						onPress: () => callbacks.onOpenLogFile(),
					});
				},
			);
		});

		page.group("defaults", s.defaultDifficultyLabel, (group) => {
			group.select(
				"default-difficulty",
				{ name: s.defaultDifficultyLabel },
				{
					value: String(settings.defaultDifficulty),
					options: DIFFICULTY_LEVEL_VALUES.map((level) => ({
						value: String(level),
						label: t.difficulties[level].title,
					})),
					onChange: (value) =>
						callbacks.update({
							defaultDifficulty: normalizeDifficulty(Number(value)),
						}),
				},
			);
			group.integer(
				"default-question-count",
				{ name: s.defaultQuestionCountLabel, description: s.defaultQuestionCountDesc },
				{
					value: settings.defaultQuestionCount,
					min: MIN_QUESTION_COUNT,
					max: MAX_QUESTION_COUNT,
					step: 1,
					onChange: (defaultQuestionCount) => callbacks.update({ defaultQuestionCount }),
				},
			);
		});
	});
}
