import type { SelectionHelperModifier, SelectionHelperSettings } from "../domain/types";
import { settingsRecord, type SettingsSlice } from "../../settings/slice";

interface SelectionPopupSliceSettings {
	selectionPopup: SelectionHelperSettings;
}

export const DEFAULT_SELECTION_POPUP_SETTINGS: SelectionHelperSettings = {
	enabled: true,
	modifier: "none",
};

export function normalizeSelectionPopupModifier(value: unknown): SelectionHelperModifier {
	if (value === "alt" || value === "shift" || value === "ctrl") {
		return value;
	}
	return "none";
}

export function normalizeSelectionPopupSettings(value: unknown): SelectionHelperSettings {
	if (typeof value !== "object" || value === null) {
		return { ...DEFAULT_SELECTION_POPUP_SETTINGS };
	}
	const candidate = value as Record<string, unknown>;

	return {
		enabled: typeof candidate.enabled === "boolean" ? candidate.enabled : true,
		modifier: normalizeSelectionPopupModifier(candidate.modifier),
	};
}

export const selectionPopupSettingsSlice: SettingsSlice<SelectionPopupSliceSettings> = {
	id: "selectionPopup",
	keys: ["selectionPopup"],

	defaults: () => ({
		selectionPopup: { ...DEFAULT_SELECTION_POPUP_SETTINGS },
	}),

	normalize: (raw) => ({
		selectionPopup: normalizeSelectionPopupSettings(settingsRecord(raw).selectionPopup),
	}),

	clone: (document) => ({
		selectionPopup: { ...document.selectionPopup },
	}),
};
