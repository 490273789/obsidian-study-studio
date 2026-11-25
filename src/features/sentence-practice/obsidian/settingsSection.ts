import { Notice } from "obsidian";
import type { AiService } from "../../../core/ai";
import { AI_ENGINE_SECTION_ID } from "../../../core/host/sectionIds";
import type { WorkbenchHost, WorkbenchSettingsSection } from "../../../core/host/workbench";
import { defineSettings } from "../../../core/settings/presentation";
import { isValidLogFilePath, normalizeLogFilePath } from "../domain/markdownLog";
import {
	DIFFICULTY_LEVEL_VALUES,
	MAX_QUESTION_COUNT,
	MIN_QUESTION_COUNT,
	normalizeDifficulty,
} from "../domain/types";
import type { SentencePracticeSettings } from "../settings/slice";
import { sentencePracticeStrings } from "../strings/sentencePractice";
import { LogPathPickerModal } from "./logPathPickerModal";

export const SENTENCE_PRACTICE_SECTION_ID = "sentence-practice";

export interface SentencePracticeSettingsSectionDeps {
	readonly host: WorkbenchHost<"sentencePractice">;
	readonly ai: AiService;
	readonly openAiSettings: () => void;
	readonly openLogFile: () => void;
}

/** Settings section for sentence practice AI engine, Markdown log path, and defaults. */
export function createSentencePracticeSettingsSection(
	deps: SentencePracticeSettingsSectionDeps,
): WorkbenchSettingsSection {
	const { host, ai, openAiSettings, openLogFile } = deps;
	const readSettings = () => host.settings.read();
	const refreshSettingsTab = () => host.settingsTab.refresh(SENTENCE_PRACTICE_SECTION_ID);

	const updateSettings = async (patch: Partial<SentencePracticeSettings>): Promise<void> => {
		await host.settings.update((current) => ({
			sentencePractice: {
				...current.sentencePractice,
				...patch,
			},
		}));
	};

	const llmEngines = () =>
		ai
			.getSnapshot()
			.settings.engines.filter((engine) => engine.kind === "llm")
			.map((engine) => ({ id: engine.id, name: engine.name }));

	let unsubscribeAiSettings: (() => void) | null = null;
	const stopAiSubscription = () => {
		unsubscribeAiSettings?.();
		unsubscribeAiSettings = null;
	};

	return {
		id: SENTENCE_PRACTICE_SECTION_ID,
		category: "learning",
		order: 6,
		label: (language) => sentencePracticeStrings(language).title,
		presentation: (language) => {
			const settings = readSettings().sentencePractice;
			const engines = llmEngines();
			const t = sentencePracticeStrings(language);
			const s = t.settings;

			// Credentials and base URLs remain in the shared AI engine section (ADR-0016).
			return defineSettings("sentence-practice", (page) => {
				page.group("general", s.heading, (group) => {
					group.toggle(
						"enabled",
						{ name: s.enabled, description: s.enabledDesc },
						{
							value: settings.enabled,
							onChange: (enabled) => updateSettings({ enabled }),
						},
					);
					group.select(
						"engine",
						{ name: s.engineLabel, description: s.engineDesc },
						{
							value: settings.engineId,
							options: [
								{ value: "", label: s.defaultEngine },
								...engines.map((engine) => ({
									value: engine.id,
									label: engine.name,
								})),
							],
							missingValueLabel: `${s.missingEngine}: ${settings.engineId}`,
							onChange: (engineId) => updateSettings({ engineId }),
						},
					);
					group.button(
						"open-ai-settings",
						{ name: s.manageAiHeading, description: s.manageAiDesc },
						{
							label: s.openAiSettings,
							onPress: () => openAiSettings(),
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
										new Notice(s.logFileInvalid);
										refreshSettingsTab();
										return;
									}
									const logFilePath = normalizeLogFilePath(raw);
									await updateSettings({ logFilePath });
									refreshSettingsTab();
								},
							});
							row.button("pick", {
								label: s.pickLogFile,
								onPress: () => {
									const pickerStrings = sentencePracticeStrings(
										readSettings().language,
									);
									new LogPathPickerModal(
										host.app,
										pickerStrings.settings.logFilePlaceholder,
										(path) => {
											void updateSettings({ logFilePath: path }).then(
												refreshSettingsTab,
											);
										},
									).open();
								},
							});
							row.button("open", {
								label: s.openLogFile,
								onPress: () => openLogFile(),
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
								updateSettings({
									defaultDifficulty: normalizeDifficulty(Number(value)),
								}),
						},
					);
					group.integer(
						"default-question-count",
						{
							name: s.defaultQuestionCountLabel,
							description: s.defaultQuestionCountDesc,
						},
						{
							value: settings.defaultQuestionCount,
							min: MIN_QUESTION_COUNT,
							max: MAX_QUESTION_COUNT,
							step: 1,
							onChange: (defaultQuestionCount) =>
								updateSettings({ defaultQuestionCount }),
						},
					);
				});
			});
		},
		activate: () => {
			if (unsubscribeAiSettings) return;
			unsubscribeAiSettings = ai.subscribe(refreshSettingsTab);
		},
		hide: stopAiSubscription,
	};
}

export { AI_ENGINE_SECTION_ID };
