import { Notice } from "obsidian";
import type { WorkbenchHost, WorkbenchSettingsSection } from "../../host/workbench";
import { defineSettings } from "../../settings/presentation";
import { orderSelectionDictionaries } from "../domain/dictionaryOrder";
import type {
	SelectionDictionarySource,
	SelectionHelperModifier,
	SelectionHelperSettings,
} from "../domain/types";
import { DEFAULT_OPEN_MAIN_SHORTCUT, parseOpenMainShortcut } from "../settings/openMainShortcut";
import { selectionHelperStrings } from "../strings/selectionPopup";
import type { WebviewSelectionStatus } from "./webviewSelection";

export const SELECTION_HELPER_SECTION_ID = "selectionPopup";

type SelectionHelperWorkbenchHost = WorkbenchHost<"selectionHelper">;

export interface SelectionHelperSettingsSectionDeps {
	readonly host: SelectionHelperWorkbenchHost;
	readonly dictionarySources?: () => readonly SelectionDictionarySource[];
	readonly getWebStatus: () => "mobile" | WebviewSelectionStatus;
}

/** Settings section for selection popup activation, open shortcut, and dictionary ordering. */
export function createSelectionHelperSettingsSection(
	deps: SelectionHelperSettingsSectionDeps,
): WorkbenchSettingsSection {
	const { host, dictionarySources, getWebStatus } = deps;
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
			const sources = dictionarySources?.() ?? [];
			const strings = selectionHelperStrings(language);
			const status = getWebStatus();

			const setOpenMainShortcut = async (value: string) => {
				const shortcut = parseOpenMainShortcut(value);
				if (!shortcut) {
					new Notice(strings.shortcutInvalid);
					host.settingsTab.refresh(SELECTION_HELPER_SECTION_ID);
					return;
				}
				await save({ openMainShortcut: shortcut });
			};

			const toggleDictionary = async (id: string, enabled: boolean) => {
				const base = resolveSelectedDictionaries(
					host.settings.read().selectionPopup.selectedDictionaries,
					sources,
				);
				const selectedDictionaries = enabled
					? Array.from(new Set([...base, id]))
					: base.filter((item) => item !== id);
				await save({ selectedDictionaries });
			};

			const moveDictionary = async (fromIndex: number, toIndex: number) => {
				const current = host.settings.read().selectionPopup;
				const dictionaryOrder = orderSelectionDictionaries(
					sources,
					current.dictionaryOrder ?? [],
				).map((source) => source.id);
				const [moved] = dictionaryOrder.splice(fromIndex, 1);
				if (!moved) return;
				dictionaryOrder.splice(toIndex, 0, moved);
				// Keep preferences for dictionaries that are temporarily unavailable.
				const available = new Set(dictionaryOrder);
				await save({
					dictionaryOrder: [
						...dictionaryOrder,
						...(current.dictionaryOrder ?? []).filter((id) => !available.has(id)),
					],
				});
			};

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
					group.row(
						"open-main-shortcut",
						{
							name: strings.openMainShortcut,
							description: strings.openMainShortcutDesc,
						},
						(row) => {
							row.keybinding("binding", {
								value: settings.openMainShortcut,
								disabled: saving,
								emptyLabel: DEFAULT_OPEN_MAIN_SHORTCUT,
								recordingLabel: strings.shortcutRecording,
								conflictMessage: strings.shortcutInvalid,
								unavailableValues: [],
								onChange: setOpenMainShortcut,
							});
							row.button("reset", {
								label: strings.shortcutReset,
								disabled:
									saving ||
									settings.openMainShortcut === DEFAULT_OPEN_MAIN_SHORTCUT,
								onPress: () => setOpenMainShortcut(DEFAULT_OPEN_MAIN_SHORTCUT),
							});
						},
					);

					group.row("web-compatibility", {
						name: strings.webCompatibility,
						description: strings.webStatus[status],
					});

					if (sources.length === 0) return;
					const selectedSet = new Set(
						resolveSelectedDictionaries(settings.selectedDictionaries, sources),
					);
					group.reorderable(
						"dictionary-selection",
						{
							name: strings.dictSelectionHeading,
							description: strings.dictSelectionDesc,
						},
						{
							allowDrag: true,
							disabled: saving,
							items: orderSelectionDictionaries(
								sources,
								settings.dictionaryOrder ?? [],
							).map((dictionary) => ({
								id: dictionary.id,
								label: dictionary.label,
								kindLabel: "",
								enabled: selectedSet.has(dictionary.id),
								onToggle: (enabled) => toggleDictionary(dictionary.id, enabled),
							})),
							onMove: moveDictionary,
							tooltips: {
								drag: strings.dictDrag,
								moveUp: strings.dictMoveUp,
								moveDown: strings.dictMoveDown,
							},
						},
					);
				});
			});
		},
	};
}

function resolveSelectedDictionaries(
	configured: readonly string[] | undefined,
	sources: readonly { id: string }[],
): string[] {
	return configured && configured.length > 0
		? [...configured]
		: sources.map((source) => source.id);
}

async function commitSelectionSettings(
	host: SelectionHelperWorkbenchHost,
	patch: Partial<SelectionHelperSettings>,
): Promise<void> {
	await host.settings.update({
		selectionPopup: { ...host.settings.read().selectionPopup, ...patch },
	});
}
