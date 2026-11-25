import { PenLine } from "lucide-react";
import type { AiService } from "../../core/ai";
import { defineFeatureLifetime } from "../../core/host/featureLifetime";
import { createReactItemView } from "../../core/host/reactItemView";
import { AI_ENGINE_SECTION_ID } from "../../core/host/sectionIds";
import type { WorkbenchModule } from "../../core/host/workbench";
import { FlashcardButton } from "../../core/ui/primitives/Button";
import { ModalProvider } from "../../core/ui/primitives/Modal";
import { SentencePracticeRuntime } from "./domain/runtime";
import { ObsidianSentencePracticeLogStore } from "./obsidian/markdownLogStore";
import {
	SENTENCE_PRACTICE_SECTION_ID,
	createSentencePracticeSettingsSection,
} from "./obsidian/settingsSection";
import type { SentencePracticeSettings } from "./settings/slice";
import { sentencePracticeStrings } from "./strings/sentencePractice";
import { SentencePracticeView } from "./ui/SentencePracticeView";

export const SENTENCE_PRACTICE_VIEW = "study-studio-sentence-practice";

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
			const openSettings = () => host.settingsTab.open(SENTENCE_PRACTICE_SECTION_ID);
			const openAiSettings = () => host.settingsTab.open(AI_ENGINE_SECTION_ID);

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

			const logStore = new ObsidianSentencePracticeLogStore(
				host.app,
				() => sentencePracticeStrings(readSettings().language).settings.logFileNotFound,
			);

			const runtime = lifetime.own(
				new SentencePracticeRuntime({
					ai: deps.ai,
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

			const openLogFile = () => {
				void logStore.open(readSettings().sentencePractice.logFilePath);
			};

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
									onOpenLogFile={openLogFile}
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
				id: SENTENCE_PRACTICE_SECTION_ID,
				title: (language) => sentencePracticeStrings(language).title,
				icon: PenLine,
				order: 40,
				openCommandId: "open-sentence-practice",
				shortcutKey: "sentencePractice",
				settingsSectionId: SENTENCE_PRACTICE_SECTION_ID,
				available: () => readSettings().sentencePractice.enabled,
				open: () => {
					void host.activateView(SENTENCE_PRACTICE_VIEW, { mainTab: true });
				},
			});

			const settingsSection = createSentencePracticeSettingsSection({
				host,
				ai: deps.ai,
				openAiSettings,
				openLogFile,
			});
			lifetime.defer(() => settingsSection.hide?.());
			host.settingsSection(settingsSection);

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
