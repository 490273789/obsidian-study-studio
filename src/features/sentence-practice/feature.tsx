import { Notice } from "obsidian";
import { PenLine } from "lucide-react";
import type { AiService } from "../../core/ai";
import { defineFeatureLifetime } from "../../core/host/featureLifetime";
import { createReactItemView } from "../../core/host/reactItemView";
import { AI_ENGINE_SECTION_ID } from "../../core/host/sectionIds";
import type { WorkbenchModule } from "../../core/host/workbench";
import { FlashcardButton } from "../../core/ui/primitives/Button";
import { ModalProvider } from "../../core/ui/primitives/Modal";
import { createSentencePracticeAiClient } from "./domain/aiClient";
import { SentencePracticeRuntime } from "./domain/runtime";
import { LogPathPickerModal } from "./obsidian/logPathPickerModal";
import { ObsidianSentencePracticeLogStore } from "./obsidian/markdownLogStore";
import type { SentencePracticeSettings } from "./settings/slice";
import { sentencePracticeSettingsPresentation } from "./settings/viewModel";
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
				presentation: (language) =>
					sentencePracticeSettingsPresentation(
						readSettings().sentencePractice,
						llmEngines(),
						{
							update: updateSettings,
							onOpenAiSettings: openAiSettings,
							onPickLogFile: () => {
								const t = sentencePracticeStrings(readSettings().language);
								new LogPathPickerModal(
									host.app,
									t.settings.logFilePlaceholder,
									(path) => {
										void updateSettings({ logFilePath: path }).then(
											refreshSettingsTab,
										);
									},
								).open();
							},
							onOpenLogFile: () => {
								void logStore.open(readSettings().sentencePractice.logFilePath);
							},
							onNotify: (message) => {
								new Notice(message);
							},
							onRefresh: refreshSettingsTab,
						},
						language,
					),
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
