import type { WorkbenchHost, WorkbenchSettingsSection } from "../../host/workbench";
import { defineSettings } from "../../settings/presentation";
import type {
	SelectionHelperModifier,
	SelectionHelperSettings,
	SelectionSlotDefinition,
} from "../domain/types";
import { selectionHelperStrings } from "../strings/selectionPopup";
import type { WebviewSelectionStatus } from "./webviewSelection";

export const SELECTION_HELPER_SECTION_ID = "selectionPopup";

type SelectionHelperWorkbenchHost = WorkbenchHost<"selectionHelper">;

export interface SelectionHelperSettingsSectionDeps {
	readonly host: SelectionHelperWorkbenchHost;
	readonly slots?: Readonly<Record<string, SelectionSlotDefinition>>;
	readonly getWebStatus: () => "mobile" | WebviewSelectionStatus;
}

/** Settings section for selection helper activation, web compatibility, and slot settings. */
export function createSelectionHelperSettingsSection(
	deps: SelectionHelperSettingsSectionDeps,
): WorkbenchSettingsSection {
	const { host, slots, getWebStatus } = deps;
	let saving = false;

	const save = async (patch: Partial<SelectionHelperSettings>) => {
		if (saving) return;
		saving = true;
		host.settingsTab.refresh(SELECTION_HELPER_SECTION_ID);
		try {
			await commitSelectionSettings(host, patch);
		} finally {
			saving = false;
			host.settingsTab.refresh(SELECTION_HELPER_SECTION_ID);
		}
	};

	return {
		id: SELECTION_HELPER_SECTION_ID,
		category: "language",
		order: 4,
		label: (language) => selectionHelperStrings(language).settingsHeading,
		presentation: (language) => {
			const settings = host.settings.read().selectionPopup;
			const strings = selectionHelperStrings(language);
			const status = getWebStatus();

			return defineSettings("selection-helper", (page) => {
				page.group("general", strings.settingsHeading, (group) => {
					group.toggle(
						"enabled",
						{ name: strings.enablePopup, description: strings.enablePopupDesc },
						{
							value: settings.enabled,
							disabled: saving,
							onChange: (enabled) => save({ enabled }),
						},
					);
					group.select(
						"modifier",
						{ name: strings.modifier, description: strings.modifierDesc },
						{
							value: settings.modifier,
							disabled: saving,
							options: [
								{ value: "none", label: strings.modifierNone },
								{ value: "alt", label: strings.modifierAlt },
								{ value: "shift", label: strings.modifierShift },
								{ value: "ctrl", label: strings.modifierCtrl },
							],
							onChange: (value) =>
								save({ modifier: value as SelectionHelperModifier }),
						},
					);
					group.row("web-compatibility", {
						name: strings.webCompatibility,
						description: strings.webStatus[status],
					});

					for (const slot of Object.values(slots ?? {})) {
						slot.contributeSettings?.(group, {
							language,
							disabled: saving,
							refresh: () => host.settingsTab.refresh(SELECTION_HELPER_SECTION_ID),
						});
					}
				});
			});
		},
	};
}

async function commitSelectionSettings(
	host: SelectionHelperWorkbenchHost,
	patch: Partial<SelectionHelperSettings>,
): Promise<void> {
	await host.settings.update({
		selectionPopup: { ...host.settings.read().selectionPopup, ...patch },
	});
}
