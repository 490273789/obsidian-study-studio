import { Notice } from "obsidian";
import { CirclePlay } from "lucide-react";
import type { AiService } from "../../core/ai";
import { errorMessage } from "../../core/shared/utils";
import { FlashcardButton } from "../../core/ui/primitives/Button";
import { ModalProvider } from "../../core/ui/primitives/Modal";
import { createReactItemView } from "../../core/host/reactItemView";
import { defineFeatureLifetime } from "../../core/host/featureLifetime";
import type { WorkbenchModule } from "../../core/host/workbench";
import { VideoPlayerRuntime } from "./domain";
import {
	createDesktopVideoFilePicker,
	localVideoMediaUrl,
	ObsidianVideoPlayerStateStore,
	ObsidianVideoSourceIdentityStore,
} from "./obsidian";
import {
	VIDEO_PLAYER_SECTION_ID,
	createVideoPlayerSettingsSection,
} from "./obsidian/settingsSection";
import { videoPlayerStrings } from "./strings/videoPlayer";
import { subtitleEditingStrings } from "./strings/subtitleEditing";
import { PlayerViewInteraction } from "./ui/playerViewInteraction";
import { VideoPlayerView } from "./ui/VideoPlayerView";
import {
	VideoShadowingDesktopAdapter,
	type VideoShadowingServices,
} from "./obsidian/videoShadowingDesktopAdapter";

export { VIDEO_PLAYER_SECTION_ID };
export const VIEW_TYPE_VIDEO_PLAYER = "study-studio-local-video-player";

const OPEN_COMMAND_ID = "open-local-video-player";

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

			host.settingsSection(
				createVideoPlayerSettingsSection({
					host,
					runtime,
					desktopAdapter,
					ai: deps.ai,
					shadowing: deps.shadowing,
				}),
			);
		},
	});
}
