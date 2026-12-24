import { Notice } from "obsidian";
import type { AiService } from "../../../core/ai";
import { AI_ENGINE_SECTION_ID } from "../../../core/host/sectionIds";
import type { WorkbenchHost, WorkbenchSettingsSection } from "../../../core/host/workbench";
import { defineSettings } from "../../../core/settings/presentation";
import { validShadowVaultFolder, type VideoPlayerRuntime } from "../domain";
import type { VideoShadowingServices } from "../domain/shadowingServices";
import {
	DEFAULT_VIDEO_PLAYER_SHORTCUTS,
	hasDuplicateShortcuts,
	type VideoPlayerShortcuts,
} from "../settings/keyboardShortcut";
import {
	VIDEO_SKIP_INTERVALS,
	type VideoPlayerSettings,
	type VideoSkipInterval,
} from "../settings/slice";
import { videoPlayerStrings } from "../strings/videoPlayer";
import type { VideoShadowingDesktopAdapter } from "./videoShadowingDesktopAdapter";

export const VIDEO_PLAYER_SECTION_ID = "video-player";

type VideoPlayerWorkbenchHost = WorkbenchHost<"videoPlayer">;

interface VideoPlayerSettingsSectionDeps {
	readonly host: VideoPlayerWorkbenchHost;
	readonly runtime: Pick<VideoPlayerRuntime, "clearLocalData">;
	readonly desktopAdapter: Pick<VideoShadowingDesktopAdapter, "getFfmpegPath" | "setFfmpegPath">;
	readonly ai?: AiService;
	readonly shadowing?: Pick<VideoShadowingServices, "listTranslationProfiles">;
}

/** Settings section for local video playback shortcuts, shadowing engines, and local cache. */
export function createVideoPlayerSettingsSection(
	deps: VideoPlayerSettingsSectionDeps,
): WorkbenchSettingsSection {
	const { host, runtime, desktopAdapter, ai, shadowing } = deps;
	let unsubscribeAi: (() => void) | null = null;
	const stopAiSubscription = () => {
		unsubscribeAi?.();
		unsubscribeAi = null;
	};
	return {
		id: VIDEO_PLAYER_SECTION_ID,
		category: "content",
		order: 4,
		label: (language) => videoPlayerStrings(language).settingsHeading,
		presentation: (language) => {
			const settings = host.settings.read().videoPlayer;
			const t = videoPlayerStrings(language);
			const setShortcut = async (key: keyof VideoPlayerShortcuts, shortcut: string) => {
				let conflicted = false;
				await host.settings.update((current) => {
					const shortcuts = { ...current.videoPlayer.shortcuts, [key]: shortcut };
					if (hasDuplicateShortcuts(shortcuts)) {
						conflicted = true;
						return {};
					}
					return {
						videoPlayer: {
							...current.videoPlayer,
							shortcuts,
						} satisfies VideoPlayerSettings,
					};
				});
				if (conflicted) {
					new Notice(t.shortcutConflict);
					return;
				}
				host.settingsTab.refresh(VIDEO_PLAYER_SECTION_ID);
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
					for (const key of ["togglePlayback", "seekBackward", "seekForward"] as const) {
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
				if (shadowing) {
					const transcriptionEngines = asrEngineChoices(ai);
					const translationProfiles = shadowing.listTranslationProfiles();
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
										new Notice(t.shadowFolderInvalid);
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
		activate: () => {
			if (!ai || unsubscribeAi) return;
			unsubscribeAi = ai.subscribe(() => host.settingsTab.refresh(VIDEO_PLAYER_SECTION_ID));
		},
		hide: stopAiSubscription,
	};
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
	await host.settings.update((current) => ({
		videoPlayer: { ...current.videoPlayer, ...patch } satisfies VideoPlayerSettings,
	}));
}

/** ASR engines from the shared registry, offered by the same order the user sees elsewhere. */
function asrEngineChoices(ai: AiService | undefined): readonly { id: string; name: string }[] {
	if (!ai) return [];
	return ai
		.getSnapshot()
		.settings.engines.filter((engine) => engine.kind === "asr")
		.map((engine) => ({ id: engine.id, name: engine.name }));
}
