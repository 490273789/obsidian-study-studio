import { Notice } from "obsidian";
import { aiFailureCode, aiFailureHttpStatus, type AiService } from "../../../core/ai";
import { aiErrorText } from "../../../core/i18n/ai";
import { translationSettingsStrings } from "../strings/settings";
import type { Language } from "../../../core/shared/types";
import { defineSettings, type SettingsPresentation } from "../../../core/settings/presentation";
import { DEFAULT_TRANSLATION_PROMPT, normalizeTranslationSettings } from "../domain/configuration";
import type { TranslationRuntime } from "../domain/translationRuntime";
import type { TranslationProfile, TranslationSettings } from "../domain/types";

export type TranslationSettingsRuntime = Pick<
	TranslationRuntime,
	"getSnapshot" | "subscribe" | "configure"
>;

/** Holds one unsaved settings draft; TranslationRuntime remains the committed authority. */
export class TranslationSettingsEditor {
	private draft: TranslationSettings;
	private saving = false;
	private unsubscribeRuntime: (() => void) | null = null;
	private unsubscribeAi: (() => void) | null = null;

	constructor(
		private readonly runtime: TranslationSettingsRuntime,
		private readonly ai: AiService,
		private readonly language: () => Language,
		private readonly refresh: () => void,
		private readonly openAiSettings?: () => void,
	) {
		this.draft = normalizeTranslationSettings(runtime.getSnapshot().settings);
	}

	activate(): void {
		this.unsubscribeRuntime ??= this.runtime.subscribe(this.refresh);
		this.unsubscribeAi ??= this.ai.subscribe(this.refresh);
	}

	hide(): void {
		this.unsubscribeRuntime?.();
		this.unsubscribeRuntime = null;
		this.unsubscribeAi?.();
		this.unsubscribeAi = null;
		if (!this.saving)
			this.draft = normalizeTranslationSettings(this.runtime.getSnapshot().settings);
	}

	presentation(): SettingsPresentation {
		const language = this.language();
		const t = translationSettingsStrings(language);
		const draft = this.draft;
		const saving = this.saving || this.runtime.getSnapshot().saving;
		// Profiles may select any engine that is not speech recognition: LLM engines
		// translate through a prompt, translation engines call their provider's API.
		const engines = this.ai
			.getSnapshot()
			.settings.engines.filter((engine) => engine.kind !== "asr");

		return defineSettings("translation", (page) => {
			page.group("general", t.generalHeading, (group) => {
				group.toggle(
					"enabled",
					{ name: t.enabled, description: t.enabledDesc },
					{
						value: draft.enabled,
						disabled: saving,
						onChange: (enabled) => this.patch({ enabled }),
					},
				);
				group.toggle(
					"thinking",
					{ name: t.thinking, description: t.thinkingDesc },
					{
						value: draft.thinkingEnabled,
						disabled: saving,
						onChange: (thinkingEnabled) => this.patch({ thinkingEnabled }),
					},
				);
			});

			page.group("profiles", t.profilesHeading, (group) => {
				group.button(
					"add",
					{
						name: t.profiles,
						description: engines.length
							? `${t.profilesDesc} ${t.engineSelectDesc}`
							: t.profilesDesc,
					},
					{
						label: t.addProfile,
						disabled: saving,
						onPress: () => this.addProfile(),
					},
				);
				group.cards(
					"profile-cards",
					{ name: "", layout: "wide" },
					{
						emptyText: t.profilesDesc,
						disabled: saving,
						items: draft.profiles.map((profile, index) => ({
							key: profile.id,
							badge: t.profile(index + 1),
							enabled: profile.enabled,
							build: (card) => {
								card.title("name", {
									value: profile.name,
									placeholder: t.profileNamePlaceholder,
									onChange: (name) => this.patchProfile(profile.id, { name }),
								});
								card.toggle("enabled", {
									value: profile.enabled,
									tooltip: t.profileEnabled,
									onChange: (enabled) =>
										this.patchProfile(profile.id, { enabled }),
								});
								card.action("move-up", {
									label: t.moveUp,
									icon: "move-up",
									disabled: index === 0,
									onPress: () => this.moveProfile(profile.id, -1),
								});
								card.action("move-down", {
									label: t.moveDown,
									icon: "move-down",
									disabled: index === draft.profiles.length - 1,
									onPress: () => this.moveProfile(profile.id, 1),
								});
								card.action("remove", {
									label: t.remove,
									icon: "remove",
									disabled: draft.profiles.length <= 1,
									onPress: () => this.removeProfile(profile.id),
								});
								card.field(
									"engine",
									{
										name: t.engine,
										description: engines.length ? undefined : t.noEngineConfigs,
									},
									(row) => {
										row.select("engine", {
											value: profile.engineId,
											options: [
												{ value: "", label: t.selectEngine },
												...engines.map((engine) => ({
													value: engine.id,
													label: engine.name,
												})),
											],
											missingValueLabel: t.missingEngineConfig,
											onChange: (engineId) =>
												this.patchProfile(profile.id, { engineId }),
										});
									},
								);
							},
						})),
					},
				);
			});

			page.group("prompt", t.promptHeading, (group) => {
				group.row("template", { name: t.prompt, description: t.promptDesc }, (row) => {
					row.textarea("template", {
						value: draft.promptTemplate,
						disabled: saving,
						onChange: (promptTemplate) => this.patch({ promptTemplate }),
					});
					row.button("reset", {
						label: t.resetPrompt,
						disabled: saving,
						onPress: () => this.resetPrompt(),
					});
				});
			});

			if (this.openAiSettings)
				page.group("connections", t.connectionsHeading, (group) => {
					group.button(
						"ai-engine-settings",
						{ name: t.connectionsName, description: t.connectionsDesc },
						{ label: t.openAiSettings, onPress: this.openAiSettings! },
					);
				});

			page.group("save", t.saveHeading, (group) => {
				group.button(
					"save",
					{ name: t.save, description: t.saveDesc },
					{
						label: t.save,
						disabled: saving,
						tone: "primary",
						onPress: () => this.save(),
					},
				);
			});
		});
	}

	private patch(patch: Partial<TranslationSettings>): void {
		if (this.saving) return;
		this.draft = normalizeTranslationSettings({ ...this.draft, ...patch });
		this.refresh();
	}

	private patchProfile(id: string, patch: Partial<TranslationProfile>): void {
		this.patch({
			profiles: this.draft.profiles.map((profile) =>
				profile.id === id ? { ...profile, ...patch } : profile,
			),
		});
	}

	private addProfile(): void {
		const number = this.draft.profiles.length + 1;
		this.patch({
			profiles: [
				...this.draft.profiles,
				{
					id: `translation-profile-${crypto.randomUUID()}`,
					name: translationSettingsStrings(this.language()).newProfileName(number),
					enabled: true,
					// ADR-0016: a profile always selects its engine explicitly.
					engineId: "",
				},
			],
		});
	}

	private removeProfile(id: string): void {
		if (this.draft.profiles.length <= 1) return;
		this.patch({
			profiles: this.draft.profiles.filter((profile) => profile.id !== id),
		});
	}

	private moveProfile(id: string, offset: -1 | 1): void {
		if (this.saving) return;
		const from = this.draft.profiles.findIndex((profile) => profile.id === id);
		const to = from + offset;
		if (from < 0 || to < 0 || to >= this.draft.profiles.length) return;
		const profiles = [...this.draft.profiles];
		const [profile] = profiles.splice(from, 1);
		if (!profile) return;
		profiles.splice(to, 0, profile);
		this.patch({ profiles });
	}

	private resetPrompt(): void {
		this.patch({ promptTemplate: DEFAULT_TRANSLATION_PROMPT });
	}

	private async save(): Promise<void> {
		if (this.saving || this.runtime.getSnapshot().saving) return;
		this.saving = true;
		this.refresh();
		try {
			// The translation view owns direction and swaps it independently of settings.
			const committed = this.runtime.getSnapshot().settings;
			await this.runtime.configure({ ...this.draft, direction: committed.direction });
			this.draft = normalizeTranslationSettings(this.runtime.getSnapshot().settings);
			new Notice(translationSettingsStrings(this.language()).saved);
		} catch (error) {
			this.report(error);
		} finally {
			this.saving = false;
			if (this.unsubscribeRuntime) this.refresh();
		}
	}

	private report(error: unknown): void {
		const t = translationSettingsStrings(this.language());
		const code = aiFailureCode(error);
		const httpStatus = aiFailureHttpStatus(error);
		new Notice(
			`${t.errorPrefix}${aiErrorText(this.language(), code)}${httpStatus ? ` (HTTP ${httpStatus})` : ""}`,
		);
	}
}
