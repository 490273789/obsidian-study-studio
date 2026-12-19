import { createSharedTranslator } from "../i18n";
import { THEME_MODES, THEME_PALETTES, type AppearanceSettings } from "../settings/hostSlice";
import { defineSettings } from "../settings/presentation";
import { APPEARANCE_SETTINGS_SECTION_ID } from "./sectionIds";
import type { WorkbenchSettingsSection } from "./workbench";

export { APPEARANCE_SETTINGS_SECTION_ID } from "./sectionIds";

interface AppearanceSettingsSectionOptions {
	read(): Readonly<AppearanceSettings>;
	update(patch: Partial<AppearanceSettings>): Promise<void>;
	refresh(): void;
}

export function createAppearanceSettingsSection(
	options: AppearanceSettingsSectionOptions,
): WorkbenchSettingsSection {
	let saving = false;
	let saveFailed = false;

	async function save(patch: Partial<AppearanceSettings>): Promise<void> {
		if (saving) return;
		saving = true;
		saveFailed = false;
		options.refresh();
		try {
			await options.update(patch);
		} catch (error) {
			saveFailed = true;
			console.error("Failed to save Study Studio appearance:", error);
		} finally {
			saving = false;
			options.refresh();
		}
	}

	return {
		id: APPEARANCE_SETTINGS_SECTION_ID,
		category: "general",
		order: 0,
		label: (language) => createSharedTranslator(language)("settings.appearance"),
		presentation: (language) => {
			const t = createSharedTranslator(language);
			const appearance = options.read();
			return defineSettings(APPEARANCE_SETTINGS_SECTION_ID, (page) => {
				page.group("appearance", t("settings.appearance"), (group) => {
					group.choiceButtons(
						"theme",
						{
							name: t("settings.appearance.palette"),
							description: t("settings.appearance.paletteDescription"),
						},
						{
							value: appearance.themePalette,
							style: "swatches",
							disabled: saving,
							choices: THEME_PALETTES.map((id) => ({
								id,
								label: t(`settings.appearance.${id}`),
							})),
							emptyText: "",
							onChoose: async (id) => {
								const themePalette = THEME_PALETTES.find(
									(candidate) => candidate === id,
								);
								if (themePalette && themePalette !== options.read().themePalette) {
									await save({ themePalette });
								}
							},
						},
					);
					group.select(
						"mode",
						{
							name: t("settings.appearance.mode"),
							description: t("settings.appearance.modeDescription"),
						},
						{
							value: appearance.themeMode,
							disabled: saving,
							options: THEME_MODES.map((value) => ({
								value,
								label: t(`settings.appearance.${value}`),
							})),
							onChange: async (themeMode) => {
								if (themeMode !== options.read().themeMode)
									await save({ themeMode });
							},
						},
					);
					group.toggle(
						"frostedGlass",
						{
							name: t("settings.appearance.frostedGlass"),
							description: t("settings.appearance.frostedGlassDescription"),
						},
						{
							value: appearance.frostedGlass,
							disabled: saving,
							onChange: async (frostedGlass) => {
								if (frostedGlass !== options.read().frostedGlass)
									await save({ frostedGlass });
							},
						},
					);
					if (saveFailed) {
						group.row("save-error", { name: t("settings.saveFailed"), tone: "danger" });
					}
				});
			});
		},
	};
}
