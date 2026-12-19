import { DEFAULT_LANGUAGE, normalizeLanguage } from "../i18n";
import type { Language } from "../shared/types";
import { settingsRecord, type SettingsSlice } from "./slice";

/** Settings the workbench host owns because every feature reads them. */
export interface HostSettings {
	/** Interface language. */
	language: Language;
}

export const hostSettingsSlice: SettingsSlice<HostSettings> = {
	id: "host",
	keys: ["language"],

	defaults: () => ({ language: DEFAULT_LANGUAGE }),

	normalize: (raw) => ({ language: normalizeLanguage(settingsRecord(raw).language) }),

	clone: (document) => ({ language: document.language }),
};

export const THEME_PALETTES = ["mint", "soda", "iris", "lime", "peach", "lilac"] as const;
export const THEME_MODES = ["auto", "light", "dark"] as const;

export type ThemePalette = (typeof THEME_PALETTES)[number];
export type ThemeMode = (typeof THEME_MODES)[number];

export interface AppearanceSettings {
	themePalette: ThemePalette;
	themeMode: ThemeMode;
	frostedGlass: boolean;
}

const DEFAULT_APPEARANCE: AppearanceSettings = {
	themePalette: "iris",
	themeMode: "auto",
	frostedGlass: false,
};

export const appearanceSettingsSlice: SettingsSlice<AppearanceSettings> = {
	id: "appearance",
	keys: ["themePalette", "themeMode", "frostedGlass"],
	defaults: () => ({ ...DEFAULT_APPEARANCE }),
	normalize: (raw) => {
		const { themePalette, themeMode, frostedGlass } = settingsRecord(raw);
		return {
			themePalette:
				THEME_PALETTES.find((id) => id === themePalette) ?? DEFAULT_APPEARANCE.themePalette,
			themeMode: THEME_MODES.find((id) => id === themeMode) ?? DEFAULT_APPEARANCE.themeMode,
			frostedGlass:
				typeof frostedGlass === "boolean" ? frostedGlass : DEFAULT_APPEARANCE.frostedGlass,
		};
	},
	clone: ({ themePalette, themeMode, frostedGlass }) => ({
		themePalette,
		themeMode,
		frostedGlass,
	}),
};
