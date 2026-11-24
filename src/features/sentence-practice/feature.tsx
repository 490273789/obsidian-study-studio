import { Notice } from "obsidian";
import { PenLine } from "lucide-react";
import type { AiService } from "../../core/ai";
import { defineFeatureLifetime } from "../../core/host/featureLifetime";
import { createReactItemView } from "../../core/host/reactItemView";
import { AI_ENGINE_SECTION_ID } from "../../core/host/sectionIds";
import type { WorkbenchModule } from "../../core/host/workbench";
import { defineSettings } from "../../core/settings/presentation";
import { FlashcardButton } from "../../core/ui/primitives/Button";
import { ModalProvider } from "../../core/ui/primitives/Modal";
import { createSentencePracticeAiClient } from "./domain/aiClient";
import { isValidLogFilePath, normalizeLogFilePath } from "./domain/markdownLog";
import { SentencePracticeRuntime } from "./domain/runtime";
import {
	DIFFICULTY_LEVEL_VALUES,
	MAX_QUESTION_COUNT,
	MIN_QUESTION_COUNT,
	normalizeDifficulty,
} from "./domain/types";
import { LogPathPickerModal } from "./obsidian/logPathPickerModal";
import { ObsidianSentencePracticeLogStore } from "./obsidian/markdownLogStore";
import type { SentencePracticeSettings } from "./settings/slice";
import { sentencePracticeStrings } from "./strings/sentencePractice";
import { SentencePracticeView } from "./ui/SentencePracticeView";

export const SENTENCE_PRACTICE_VIEW = "study-studio-sentence-practice";
const SECTION_ID = "sentence-practice";

function generateEntityId(): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return `sp_${crypto.randomUUID()}`;
	}
	return `sp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Sentence Practice workbench feature: Chinese-to-English guided practice,
 * batch AI grading, and single-authority Markdown log management.
 */
export function createSentencePracticeFeature(deps: {
	ai: AiService;
}): WorkbenchModule<"sentencePractice"> {
	return defineFeatureLifetime({
		id: "sentencePractice",
		start(host, lifetime) {
			const readSettings = () => host.settings.read();
			const openSettings = () => host.settingsTab.open(SECTION_ID);
			const openAiSettings = () => host.settingsTab.open(AI_ENGINE_SECTION_ID);
			const refreshSettingsTab = () => host.settingsTab.refresh(SECTION_ID);

			const updateSettings = async (
				patch: Partial<SentencePracticeSettings>,
			): Promise<void> => {
				await host.settings.update((current) => ({
					sentencePractice: {
						...current.sentencePractice,
						...patch,
					},
				}));
			};

			const llmEngines = () =>
				deps.ai
					.getSnapshot()
					.settings.engines.filter((engine) => engine.kind === "llm")
					.map((engine) => ({ id: engine.id, name: engine.name }));

			let unsubscribeAiSettings: (() => void) | null = null;
			const stopAiSubscription = () => {
				unsubscribeAiSettings?.();
				unsubscribeAiSettings = null;
			};
			lifetime.defer(stopAiSubscription);

			const logStore = new ObsidianSentencePracticeLogStore(
				host.app,
				() => sentencePracticeStrings(readSettings().language).settings.logFileNotFound,
			);
			const aiClient = createSentencePracticeAiClient(deps.ai, generateEntityId);

			const runtime = lifetime.own(
				new SentencePracticeRuntime({
					ai: aiClient,
					logStore,
					initialSettings: readSettings().sentencePractice,
					persistPreferences: (patch) => updateSettings(patch),
					createId: generateEntityId,
				}),
			);

			lifetime.defer(
				logStore.watch(
					() => readSettings().sentencePractice.logFilePath,
					() => runtime.notifyLogFileChanged(),
				),
			);

			host.registerView(
				SENTENCE_PRACTICE_VIEW,
				createReactItemView({
					type: SENTENCE_PRACTICE_VIEW,
					icon: "pen-line",
					title: (language) => sentencePracticeStrings(language).title,
					readSettings,
					renderErrorMessage: (language) => sentencePracticeStrings(language).viewError,
					render: ({ language, settings, rootEl }) =>
						settings.sentencePractice.enabled ? (
							<ModalProvider host={rootEl}>
								<SentencePracticeView
									runtime={runtime}
									language={language}
									onOpenLogFile={() => {
										void logStore.open(
											readSettings().sentencePractice.logFilePath,
										);
									}}
									onOpenSettings={openSettings}
									onOpenAiSettings={openAiSettings}
								/>
							</ModalProvider>
						) : (
							<div className="fc-page fc-page__content">
								<p>{sentencePracticeStrings(language).disabled}</p>
								<FlashcardButton onClick={openSettings}>
									{sentencePracticeStrings(language).openSettings}
								</FlashcardButton>
							</div>
						),
				}),
			);

			host.catalog({
				id: SECTION_ID,
				title: (language) => sentencePracticeStrings(language).title,
				icon: PenLine,
				order: 40,
				openCommandId: "open-sentence-practice",
				shortcutKey: "sentencePractice",
				settingsSectionId: SECTION_ID,
				available: () => readSettings().sentencePractice.enabled,
				open: () => {
					void host.activateView(SENTENCE_PRACTICE_VIEW, { mainTab: true });
				},
			});

			host.settingsSection({
				id: SECTION_ID,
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
										onPress: () => {
											void logStore.open(
												readSettings().sentencePractice.logFilePath,
											);
										},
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
					unsubscribeAiSettings = deps.ai.subscribe(refreshSettingsTab);
				},
				hide: stopAiSubscription,
			});

			return () => {
				const current = readSettings().sentencePractice;
				runtime.syncSettings(current);
				if (!current.enabled) {
					runtime.cancelRequest();
				}
			};
		},
	});
}
