import { Headphones } from "lucide-react";
import type { AiService } from "../../core/ai";
import { AI_ENGINE_SECTION_ID } from "../../core/host/sectionIds";
import { defineFeatureLifetime } from "../../core/host/featureLifetime";
import { createReactItemView } from "../../core/host/reactItemView";
import type { WorkbenchModule } from "../../core/host/workbench";
import { defineSettings } from "../../core/settings/presentation";
import type { WorkbenchStore } from "../../core/storage/workbenchStore";
import type { OutboundPort } from "../../core/net/types";
import { FlashcardButton } from "../../core/ui/primitives/Button";
import { ModalProvider } from "../../core/ui/primitives/Modal";
import { AudioPracticeRuntime } from "./domain/audioPracticeRuntime";
import { SubtitleDraftEngine, normalizeGenerationDraft } from "./domain/subtitleDraftEngine";
import { createBrowserAudioPreparation } from "./domain/transcription/browserAudio";
import { MediaTranscriptionEngine } from "../../core/media/transcription/mediaTranscriptionEngine";
import { normalizeAudioPracticeData } from "./domain/repository";
import type { AudioPracticeRepository } from "./domain/types";
import { createAudioPracticeCatalog, createAudioPracticeFiles } from "./obsidian/vaultFiles";
import { AudioPracticeView } from "./ui/AudioPracticeView";
import { audioPracticeStrings } from "./strings/audioPractice";
import { audioSettingsCopy } from "./settings/copy";
import type { AudioPracticeSettings } from "./settings/slice";

export const AUDIO_PRACTICE_VIEW = "study-studio-audio-practice";
const SECTION = "audio-practice";
const DRAFT_PREFIX = "study-studio.audio-practice.draft.";
const PARTITION = "audioPractice";

function createAudioPracticeRepository(store: WorkbenchStore): AudioPracticeRepository {
	const source = {};
	return {
		load: () => normalizeAudioPracticeData(store.getPartition(PARTITION)),
		save: (data) =>
			store.savePartition(PARTITION, data, { source, expectedRevision: store.getRevision() }),
		subscribeExternal: (listener) =>
			store.subscribe((change) => {
				if (
					change.kind === "external" ||
					(change.source !== source &&
						(change.kind === "document" ||
							(change.kind === "partition" && change.partitionKey === PARTITION)))
				) {
					listener();
				}
			}),
	};
}

export function createAudioPracticeFeature(deps: {
	ai: AiService;
	store: WorkbenchStore;
	net: OutboundPort;
}): WorkbenchModule<"audioPractice"> {
	return defineFeatureLifetime({
		id: "audioPractice",
		start(host, lifetime) {
			const files = createAudioPracticeFiles(host.app);
			const catalog = createAudioPracticeCatalog(host.app);
			let mediaWindow: Window = window;
			const readSettings = () => host.settings.read();
			const openSettings = () => host.settingsTab.open(SECTION);
			const openAiSettings = () => host.settingsTab.open(AI_ENGINE_SECTION_ID);
			/** ASR engines come from the shared registry; credentials stay in its section. */
			const asrEngines = () =>
				deps.ai
					.getSnapshot()
					.settings.engines.filter((engine) => engine.kind === "asr")
					.map((engine) => ({ id: engine.id, name: engine.name }));
			let unsubscribeAiSettings: (() => void) | null = null;
			const stopAiSubscription = () => {
				unsubscribeAiSettings?.();
				unsubscribeAiSettings = null;
			};
			lifetime.defer(stopAiSubscription);

			const transcriptionEngine = new MediaTranscriptionEngine({
				readRegistry: () => deps.store.getSettings().ai,
				resolveEngineId: () => readSettings().audioPractice.transcriptionEngineId,
				outbound: deps.net,
			});

			const runtime = lifetime.own(
				new AudioPracticeRuntime({
					repository: createAudioPracticeRepository(deps.store),
					files,
				}),
			);
			const generation = lifetime.own(
				new SubtitleDraftEngine({
					prepare: createBrowserAudioPreparation(() => mediaWindow),
					transcription: transcriptionEngine,
					source: files,
					commitSubtitles: (id, cues, timings) =>
						runtime.saveSubtitles(id, cues, timings),
					drafts: {
						load: async (key) =>
							normalizeGenerationDraft(host.app.loadLocalStorage(DRAFT_PREFIX + key)),
						save: async (draft) => {
							host.app.saveLocalStorage(DRAFT_PREFIX + draft.taskKey, draft);
						},
						remove: async (key) => {
							host.app.saveLocalStorage(DRAFT_PREFIX + key, null);
						},
					},
				}),
			);
			lifetime.defer(runtime.attachObserver(generation.asMaterialObserver()));
			host.registerView(
				AUDIO_PRACTICE_VIEW,
				createReactItemView({
					type: AUDIO_PRACTICE_VIEW,
					icon: "headphones",
					title: (language) => audioPracticeStrings(language).title,
					readSettings,
					renderErrorMessage: (language) => audioPracticeStrings(language).error,
					acquire: ({ rootEl }) => {
						mediaWindow = rootEl.ownerDocument.defaultView ?? window;
						return {
							resource: undefined,
							dispose: () => {
								runtime.pause();
								generation.cancel();
							},
						};
					},
					render: ({ language, settings, rootEl }) =>
						settings.audioPractice.enabled ? (
							<ModalProvider host={rootEl}>
								<AudioPracticeView
									runtime={runtime}
									draftEngine={generation}
									files={files}
									catalog={catalog}
									language={language}
									onOpenSettings={openSettings}
								/>
							</ModalProvider>
						) : (
							<div className="fc-page fc-page__content">
								<p>{audioPracticeStrings(language).disabled}</p>
								<FlashcardButton onClick={openSettings}>
									{audioPracticeStrings(language).openSettings}
								</FlashcardButton>
							</div>
						),
				}),
			);
			host.catalog({
				id: SECTION,
				title: (language) => audioPracticeStrings(language).title,
				icon: Headphones,
				order: 30,
				openCommandId: "open-audio-practice",
				shortcutKey: "audioPractice",
				settingsSectionId: SECTION,
				available: () => readSettings().audioPractice.enabled,
				open: () => {
					void host.activateView(AUDIO_PRACTICE_VIEW, { mainTab: true });
				},
			});
			host.settingsSection({
				id: SECTION,
				category: "learning",
				order: 5,
				label: (language) => audioPracticeStrings(language).title,
				presentation: (language) => {
					const settings = readSettings().audioPractice;
					const engines = asrEngines();
					const copy = audioSettingsCopy(language);
					const updateSettings = async (
						patch: Partial<AudioPracticeSettings>,
					): Promise<void> => {
						await host.settings.update({
							audioPractice: {
								...readSettings().audioPractice,
								...patch,
							},
						});
					};
					// Listening practice only selects an ASR engine; credentials, models,
					// and Base URLs stay in the shared AI engine section (ADR-0016).
					return defineSettings("audio-practice", (page) => {
						page.group("general", copy.title, (group) => {
							group.toggle(
								"enabled",
								{ name: copy.enabled },
								{
									value: settings.enabled,
									onChange: (enabled) => updateSettings({ enabled }),
								},
							);
							group.select(
								"engine",
								{ name: copy.engineLabel, description: copy.engineHint },
								{
									value: settings.transcriptionEngineId,
									options: [
										{ value: "", label: copy.defaultEngine },
										...engines.map((engine) => ({
											value: engine.id,
											label: engine.name,
										})),
									],
									missingValueLabel: `${copy.missingEngine}: ${settings.transcriptionEngineId}`,
									onChange: (transcriptionEngineId) =>
										updateSettings({ transcriptionEngineId }),
								},
							);
							group.button(
								"open-ai-settings",
								{ name: copy.manageHeading, description: copy.manageHint },
								{
									label: copy.openAiSettings,
									onPress: () => openAiSettings(),
								},
							);
						});
					});
				},
				activate: () => {
					if (unsubscribeAiSettings) return;
					unsubscribeAiSettings = deps.ai.subscribe(() =>
						host.settingsTab.refresh(SECTION),
					);
				},
				hide: stopAiSubscription,
			});
			return () => {
				if (!readSettings().audioPractice.enabled) {
					runtime.pause();
					generation.cancel();
				}
			};
		},
	});
}
