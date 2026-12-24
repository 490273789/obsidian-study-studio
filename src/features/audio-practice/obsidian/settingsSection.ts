import type { AiService } from "../../../core/ai";
import { AI_ENGINE_SECTION_ID } from "../../../core/host/sectionIds";
import type { WorkbenchHost, WorkbenchSettingsSection } from "../../../core/host/workbench";
import { defineSettings } from "../../../core/settings/presentation";
import { audioSettingsCopy } from "../settings/copy";
import type { AudioPracticeSettings } from "../settings/slice";
import { audioPracticeStrings } from "../strings/audioPractice";

export const AUDIO_PRACTICE_SECTION_ID = "audio-practice";

type AudioPracticeWorkbenchHost = WorkbenchHost<"audioPractice">;

interface AudioPracticeSettingsSectionDeps {
	readonly host: AudioPracticeWorkbenchHost;
	readonly ai: AiService;
}

/** Settings section for listening practice enablement and shared ASR engine selection. */
export function createAudioPracticeSettingsSection(
	deps: AudioPracticeSettingsSectionDeps,
): WorkbenchSettingsSection {
	const { host, ai } = deps;
	let unsubscribeAi: (() => void) | null = null;
	const stopAiSubscription = () => {
		unsubscribeAi?.();
		unsubscribeAi = null;
	};
	const updateSettings = async (patch: Partial<AudioPracticeSettings>): Promise<void> => {
		await host.settings.update((current) => ({
			audioPractice: {
				...current.audioPractice,
				...patch,
			},
		}));
	};

	return {
		id: AUDIO_PRACTICE_SECTION_ID,
		category: "learning",
		order: 5,
		label: (language) => audioPracticeStrings(language).title,
		presentation: (language) => {
			const settings = host.settings.read().audioPractice;
			const engines = asrEngines(ai);
			const copy = audioSettingsCopy(language);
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
							onPress: () => host.settingsTab.open(AI_ENGINE_SECTION_ID),
						},
					);
				});
			});
		},
		activate: () => {
			if (unsubscribeAi) return;
			unsubscribeAi = ai.subscribe(() => host.settingsTab.refresh(AUDIO_PRACTICE_SECTION_ID));
		},
		hide: stopAiSubscription,
	};
}

/** ASR engines come from the shared registry; credentials stay in its section. */
function asrEngines(ai: AiService): readonly { id: string; name: string }[] {
	return ai
		.getSnapshot()
		.settings.engines.filter((engine) => engine.kind === "asr")
		.map((engine) => ({ id: engine.id, name: engine.name }));
}
