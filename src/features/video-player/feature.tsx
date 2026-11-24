import { Notice } from "obsidian";
import { CirclePlay } from "lucide-react";
import type { AiService } from "../../core/ai";
import { errorMessage } from "../../core/shared/utils";
import { FlashcardButton } from "../../core/ui/primitives/Button";
import { ModalProvider } from "../../core/ui/primitives/Modal";
import { createReactItemView } from "../../core/host/reactItemView";
import { defineFeatureLifetime } from "../../core/host/featureLifetime";
import { AI_ENGINE_SECTION_ID } from "../../core/host/sectionIds";
import type {
	WorkbenchHost,
	WorkbenchModule,
	WorkbenchSettingsSection,
} from "../../core/host/workbench";
import { defineSettings } from "../../core/settings/presentation";
import { validShadowVaultFolder, VideoPlayerRuntime } from "./domain";
import {
	createDesktopVideoFilePicker,
	localVideoMediaUrl,
	ObsidianVideoPlayerStateStore,
	ObsidianVideoSourceIdentityStore,
} from "./obsidian";
import {
	DEFAULT_VIDEO_PLAYER_SHORTCUTS,
	hasDuplicateShortcuts,
	type VideoPlayerShortcuts,
} from "./settings/keyboardShortcut";
import {
	VIDEO_SKIP_INTERVALS,
	type VideoPlayerSettings,
	type VideoSkipInterval,
} from "./settings/slice";
import { videoPlayerStrings } from "./strings/videoPlayer";
import { subtitleEditingStrings } from "./strings/subtitleEditing";
import { PlayerViewInteraction } from "./ui/playerViewInteraction";
import { VideoPlayerView } from "./ui/VideoPlayerView";
import {
	VideoShadowingDesktopAdapter,
	type VideoShadowingServices,
} from "./obsidian/videoShadowingDesktopAdapter";

export const VIDEO_PLAYER_SECTION_ID = "video-player";
export const VIEW_TYPE_VIDEO_PLAYER = "study-studio-local-video-player";

const OPEN_COMMAND_ID = "open-local-video-player";

type VideoPlayerWorkbenchHost = WorkbenchHost<"videoPlayer">;

export type { VideoShadowingServices };

export function createVideoPlayerFeature(
	deps: { ai?: AiService; shadowing?: VideoShadowingServices } = {},
): WorkbenchModule<"videoPlayer"> {
	return defineFeatureLifetime({
		id: "videoPlayer",
		start(host, lifetime) {
			if (deps.ai) {
				lifetime.defer(
					deps.ai.subscribe(() => host.settingsTab.refresh(VIDEO_PLAYER_SECTION_ID)),
				);
			}
			const runtime = lifetime.own(
				new VideoPlayerRuntime({
					store: new ObsidianVideoPlayerStateStore(host.app),
					identityStore: new ObsidianVideoSourceIdentityStore(host.app),
					picker: createDesktopVideoFilePicker(),
					reportNotice: (message) => new Notice(message),
					toMediaUrl: localVideoMediaUrl,
					reportError: (error) =>
						console.error("Failed to save local video player state:", error),
				}),
			);
			const desktopAdapter = lifetime.own(
				new VideoShadowingDesktopAdapter({
					app: host.app,
					readSettings: () => host.settings.read().videoPlayer,
					runtime,
					services: deps.shadowing,
					reportError: (error) => {
						new Notice(
							subtitleEditingStrings(host.settings.read().language).statusFailure(
								errorMessage(error),
							),
						);
					},
				}),
			);
			const interaction = lifetime.own(
				new PlayerViewInteraction({
					runtime,
					readSettings: () => host.settings.read().videoPlayer,
					readShadowing: () => desktopAdapter.shadowingSession,
					onPresenterActivated: (win) => desktopAdapter.bindPresenterWindow(win),
					onPresenterLost: () => desktopAdapter.handlePresenterLost(),
					onAllViewsUnmounted: () => desktopAdapter.handleAllViewsUnmounted(),
				}),
			);

			const open = async (): Promise<void> => {
				try {
					await interaction.open(() =>
						host.activateView(VIEW_TYPE_VIDEO_PLAYER, { mainTab: true }),
					);
				} catch (error) {
					console.error("Failed to open the local video player:", error);
					new Notice(videoPlayerStrings(host.settings.read().language).openFailed);
				}
			};

			host.registerView(
				VIEW_TYPE_VIDEO_PLAYER,
				createReactItemView({
					type: VIEW_TYPE_VIDEO_PLAYER,
					icon: "circle-play",
					title: (language) => videoPlayerStrings(language).title,
					readSettings: () => host.settings.read(),
					renderErrorMessage: (language) => videoPlayerStrings(language).openFailed,
					acquire: ({ rootEl }) => {
						const view = interaction.mount({ ownerDocument: rootEl.ownerDocument });
						return {
							resource: { view },
							dispose: () => view.dispose(),
						};
					},
					render: ({ language, rootEl, resource: { view } }) => {
						const strings = videoPlayerStrings(language);
						if (!host.settings.read().videoPlayer.enabled) {
							return (
								<div className="fc-page fc-page__content">
									<p className="fc-kicker">{strings.disabled}</p>
									<FlashcardButton
										variant="primary"
										onClick={() =>
											host.settingsTab.open(VIDEO_PLAYER_SECTION_ID)
										}
									>
										{strings.openSettings}
									</FlashcardButton>
								</div>
							);
						}
						return (
							<ModalProvider host={rootEl}>
								<VideoPlayerView
									runtime={runtime}
									view={view}
									language={language}
									rootEl={rootEl}
									settings={host.settings.read().videoPlayer}
									shadowing={desktopAdapter.shadowingSession}
									onFocusExisting={() => void open()}
									onOpenSettings={() =>
										host.settingsTab.open(VIDEO_PLAYER_SECTION_ID)
									}
								/>
							</ModalProvider>
						);
					},
				}),
			);

			host.catalog({
				id: "video-player",
				icon: CirclePlay,
				order: 40,
				title: (language) => videoPlayerStrings(language).title,
				openCommandId: OPEN_COMMAND_ID,
				shortcutKey: "videoPlayer",
				settingsSectionId: VIDEO_PLAYER_SECTION_ID,
				available: () => host.settings.read().videoPlayer.enabled,
				open: () => void open(),
			});

			const section: WorkbenchSettingsSection = {
				id: VIDEO_PLAYER_SECTION_ID,
				category: "content",
				order: 4,
				label: (language) => videoPlayerStrings(language).settingsHeading,
				presentation: (language) => {
					const settings = host.settings.read().videoPlayer;
					const t = videoPlayerStrings(language);
					const setShortcut = async (
						key: keyof VideoPlayerShortcuts,
						shortcut: string,
					) => {
						const current = host.settings.read().videoPlayer.shortcuts;
						const shortcuts = { ...current, [key]: shortcut };
						if (hasDuplicateShortcuts(shortcuts)) {
							new Notice(t.shortcutConflict);
							return;
						}
						await updateSettings(host, { shortcuts });
					};

					return defineSettings("video-player", (page) => {
						page.group("general", t.settingsGeneral, (group) => {
							group.toggle(
								"enabled",
								{ name: t.enabled, description: t.enabledDescription },
								{
									value: settings.enabled,
									onChange: (enabled) => updateSettings(host, { enabled }),
								},
							);
							group.select(
								"skip-interval",
								{ name: t.skipInterval, description: t.skipIntervalDescription },
								{
									value: String(settings.skipInterval),
									options: VIDEO_SKIP_INTERVALS.map((seconds) => ({
										value: String(seconds),
										label: t.seconds(seconds),
									})),
									onChange: (value) =>
										updateSettings(host, {
											skipInterval: Number(value) as VideoSkipInterval,
										}),
								},
							);
						});
						page.group("keyboard", t.keyboardSettings, (group) => {
							group.row("scope", {
								name: "",
								description: t.shortcutDescription,
							});
							for (const key of [
								"togglePlayback",
								"seekBackward",
								"seekForward",
							] as const) {
								const unavailableValues = Object.entries(settings.shortcuts)
									.filter(([other]) => other !== key)
									.map(([, shortcut]) => shortcut)
									.filter(Boolean);
								const resetValue = DEFAULT_VIDEO_PLAYER_SHORTCUTS[key];
								group.row(
									key,
									{
										name: t.shortcutNames[key],
									},
									(row) => {
										row.keybinding("binding", {
											value: settings.shortcuts[key],
											emptyLabel: t.shortcutUnassigned,
											recordingLabel: t.shortcutRecording,
											conflictMessage: t.shortcutConflict,
											unavailableValues,
											onChange: (shortcut) => setShortcut(key, shortcut),
										});
										row.button("clear", {
											label: t.shortcutClear,
											disabled: settings.shortcuts[key] === "",
											onPress: () => setShortcut(key, ""),
										});
										row.button("reset", {
											label: t.shortcutReset,
											disabled:
												settings.shortcuts[key] === resetValue ||
												unavailableValues.includes(resetValue),
											onPress: () => setShortcut(key, resetValue),
										});
									},
								);
							}
						});
						if (deps.shadowing) {
							const transcriptionEngines = asrEngineChoices(deps.ai);
							const translationProfiles = deps.shadowing.listTranslationProfiles();
							page.group("shadowing", t.shadowSettings, (group) => {
								group.select(
									"transcription-engine",
									{
										name: t.shadowProvider,
										description: t.shadowProviderDescription,
									},
									{
										value: settings.shadowTranscriptionEngineId,
										options: [
											{ value: "", label: t.shadowProviderDefault },
											...transcriptionEngines.map((engine) => ({
												value: engine.id,
												label: engine.name,
											})),
										],
										missingValueLabel: t.shadowProviderMissing,
										onChange: (shadowTranscriptionEngineId) =>
											updateSettings(host, { shadowTranscriptionEngineId }),
									},
								);
								group.button(
									"open-ai-settings",
									{ name: t.aiSettings, description: t.aiSettingsDescription },
									{
										label: t.openAiSettings,
										onPress: () => host.settingsTab.open(AI_ENGINE_SECTION_ID),
									},
								);
								group.select(
									"translation-profile",
									{
										name: t.shadowTranslation,
										description: t.shadowTranslationDescription,
									},
									{
										value: settings.shadowTranslationProfileId,
										options: [
											{
												value: "",
												label:
													language === "zh"
														? "自动选择已启用配置"
														: "First enabled profile",
											},
											...translationProfiles.map((profile) => ({
												value: profile.id,
												label: profile.name,
											})),
										],
										onChange: (shadowTranslationProfileId) =>
											updateSettings(host, { shadowTranslationProfileId }),
									},
								);
								group.text(
									"vault-folder",
									{
										name: t.shadowFolder,
										description: t.shadowFolderDescription,
									},
									{
										value: settings.shadowVaultFolder,
										onChange: (value) => {
											const shadowVaultFolder = value.trim();
											if (!validShadowVaultFolder(shadowVaultFolder)) {
												new Notice(
													"练习资料目录必须是资料库内的有效相对路径。",
												);
												return;
											}
											return updateSettings(host, { shadowVaultFolder });
										},
									},
								);
								group.text(
									"ffmpeg-path",
									{
										name: t.shadowFfmpeg,
										description: t.shadowFfmpegDescription,
									},
									{
										value: desktopAdapter.getFfmpegPath(),
										onChange: (value) => {
											desktopAdapter.setFfmpegPath(value.trim());
										},
									},
								);
							});
						}
						page.group("local-data", t.localData, (group) => {
							group.button(
								"clear",
								{
									name: t.localData,
									description: t.localDataDescription,
									tone: "warning",
								},
								{
									label: t.clearLocalData,
									tone: "warning",
									onPress: () => {
										runtime.clearLocalData();
										new Notice(t.cleared);
									},
								},
							);
						});
					});
				},
			};
			host.settingsSection(section);
		},
	});
}

async function updateSettings(
	host: VideoPlayerWorkbenchHost,
	patch: Partial<
		Pick<
			VideoPlayerSettings,
			| "enabled"
			| "skipInterval"
			| "shortcuts"
			| "shadowTranscriptionEngineId"
			| "shadowTranslationProfileId"
			| "shadowVaultFolder"
		>
	>,
): Promise<void> {
	const current = host.settings.read().videoPlayer;
	await host.settings.update({
		videoPlayer: { ...current, ...patch } satisfies VideoPlayerSettings,
	});
}

/** ASR engines from the shared registry, offered by the same order the user sees elsewhere. */
function asrEngineChoices(ai: AiService | undefined): readonly { id: string; name: string }[] {
	if (!ai) return [];
	return ai
		.getSnapshot()
		.settings.engines.filter((engine) => engine.kind === "asr")
		.map((engine) => ({ id: engine.id, name: engine.name }));
}
