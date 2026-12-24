import { Notice } from "obsidian";
import type { SelectionSlotSettingsContext } from "../../../core/selectionHelper/domain/types";
import type { SettingsGroupBuilder } from "../../../core/settings/presentation";
import { orderSelectionDictionaries } from "../domain/lookupAssistantSession";
import { DEFAULT_OPEN_MAIN_SHORTCUT, parseOpenMainShortcut } from "../domain/openMainShortcut";
import type { LookupAssistantSettings } from "../domain/types";
import { dictionaryStrings } from "../strings/dictionary";

export interface LookupAssistantSettingsSource {
	readonly id: string;
	readonly label: string;
	readonly kind: "dictionary" | "ai";
}

interface LookupAssistantSettingsContributorDeps {
	readonly isActive: () => boolean;
	readonly readPreferences: () => LookupAssistantSettings;
	readonly readSources: () => readonly LookupAssistantSettingsSource[];
	readonly updatePreferences: (patch: Partial<LookupAssistantSettings>) => Promise<boolean>;
}

/**
 * Contributes lookup-assistant controls into the selection-helper settings group
 * while encapsulating its own in-flight save lock outside `dictionary/feature.tsx`.
 */
export function createLookupAssistantSettingsContributor(
	deps: LookupAssistantSettingsContributorDeps,
): {
	readonly contribute: (
		group: SettingsGroupBuilder,
		context: SelectionSlotSettingsContext,
	) => void;
	readonly reset: () => void;
} {
	let saving = false;

	const contribute = (
		group: SettingsGroupBuilder,
		context: SelectionSlotSettingsContext,
	): void => {
		if (!deps.isActive()) return;
		const prefs = deps.readPreferences();
		const sources = deps.readSources();
		const strings = dictionaryStrings(context.language).lookupAssistantSettings;
		const disabled = context.disabled || saving;

		const saveLookupAssistant = async (patch: Partial<LookupAssistantSettings>) => {
			if (!deps.isActive() || saving) return;
			saving = true;
			context.refresh();
			try {
				const saved = await deps.updatePreferences(patch);
				if (!saved) throw new Error("Could not save lookup assistant preferences");
			} finally {
				saving = false;
				context.refresh();
			}
		};

		const setOpenMainShortcut = async (value: string) => {
			const shortcut = parseOpenMainShortcut(value);
			if (!shortcut) {
				new Notice(strings.shortcutInvalid);
				context.refresh();
				return;
			}
			await saveLookupAssistant({ openMainShortcut: shortcut });
		};

		const toggleDictionary = async (id: string, enabled: boolean) => {
			const { selectedDictionaries: configured, selectionRequired } = deps.readPreferences();
			const base =
				selectionRequired || configured.length > 0
					? [...configured]
					: sources.map((source) => source.id);
			const selectedDictionaries = enabled
				? Array.from(new Set([...base, id]))
				: base.filter((item) => item !== id);
			await saveLookupAssistant({
				selectedDictionaries,
				selectionRequired: selectedDictionaries.length === 0,
			});
		};

		const moveDictionary = async (fromIndex: number, toIndex: number) => {
			const currentOrder = deps.readPreferences().dictionaryOrder;
			const dictionaryOrder = orderSelectionDictionaries(sources, currentOrder).map(
				(source) => source.id,
			);
			const [moved] = dictionaryOrder.splice(fromIndex, 1);
			if (!moved) return;
			dictionaryOrder.splice(toIndex, 0, moved);
			// Keep preferences for dictionaries that are temporarily unavailable.
			const available = new Set(dictionaryOrder);
			await saveLookupAssistant({
				dictionaryOrder: [
					...dictionaryOrder,
					...currentOrder.filter((id) => !available.has(id)),
				],
			});
		};

		group.row(
			"open-main-shortcut",
			{
				name: strings.openMainShortcut,
				description: strings.openMainShortcutDesc,
			},
			(row) => {
				row.keybinding("binding", {
					value: prefs.openMainShortcut,
					disabled,
					emptyLabel: DEFAULT_OPEN_MAIN_SHORTCUT,
					recordingLabel: strings.shortcutRecording,
					conflictMessage: strings.shortcutInvalid,
					unavailableValues: [],
					onChange: setOpenMainShortcut,
				});
				row.button("reset", {
					label: strings.shortcutReset,
					disabled: disabled || prefs.openMainShortcut === DEFAULT_OPEN_MAIN_SHORTCUT,
					onPress: () => setOpenMainShortcut(DEFAULT_OPEN_MAIN_SHORTCUT),
				});
			},
		);

		if (sources.length === 0) return;
		const selectedSet = new Set(
			prefs.selectionRequired || prefs.selectedDictionaries.length > 0
				? prefs.selectedDictionaries
				: sources.map((source) => source.id),
		);
		group.reorderable(
			"dictionary-selection",
			{
				name: strings.dictSelectionHeading,
				description: selectedSet.size
					? strings.dictSelectionDesc
					: strings.dictSelectionRequired,
			},
			{
				allowDrag: true,
				disabled,
				items: orderSelectionDictionaries(sources, prefs.dictionaryOrder).map(
					(dictionary) => ({
						id: dictionary.id,
						label: dictionary.label,
						kindLabel: "",
						enabled: selectedSet.has(dictionary.id),
						onToggle: (enabled) => toggleDictionary(dictionary.id, enabled),
					}),
				),
				onMove: moveDictionary,
				tooltips: {
					drag: strings.dictDrag,
					moveUp: strings.dictMoveUp,
					moveDown: strings.dictMoveDown,
				},
			},
		);
	};

	return {
		contribute,
		reset: () => {
			saving = false;
		},
	};
}
