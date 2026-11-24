import { Notice, Platform } from "obsidian";
import { defineFeatureLifetime } from "../host/featureLifetime";
import type { WorkbenchHost, WorkbenchModule, WorkbenchSettingsSection } from "../host/workbench";
import { defineSettings } from "../settings/presentation";
import { SelectionHelper } from "./domain/selectionHelper";
import { orderSelectionDictionaries } from "./domain/dictionaryOrder";
import type {
	SelectionAction,
	SelectionDictionarySource,
	SelectionHelperModifier,
	SelectionHelperSettings,
	SelectionSlotDefinition,
} from "./domain/types";
import { SelectionListener } from "./obsidian/selectionListener";
import { WebviewSelectionAdapter, type WebviewSelectionStatus } from "./obsidian/webviewSelection";
import { DEFAULT_OPEN_MAIN_SHORTCUT, parseOpenMainShortcut } from "./settings/openMainShortcut";
import { selectionHelperStrings } from "./strings/selectionPopup";

const SELECTION_HELPER_SECTION_ID = "selectionPopup";

interface SelectionHelperModuleDeps {
	actions?: readonly SelectionAction[];
	slots?: Record<string, SelectionSlotDefinition>;
	defaultSlotId?: string;
	dictionarySources?: () => readonly SelectionDictionarySource[];
}

type SelectionHelperWorkbenchHost = WorkbenchHost<"selectionHelper">;

/** The 工作台-owned 选区助手 module and its settings section. */
export function createSelectionHelperModule(
	deps: SelectionHelperModuleDeps,
): WorkbenchModule<"selectionHelper"> {
	let saving = false;
	const save = async (
		host: SelectionHelperWorkbenchHost,
		patch: Partial<SelectionHelperSettings>,
	) => {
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
	const webStatuses = new Map<Document, WebviewSelectionStatus>();
	const webStatus = () =>
		!Platform.isDesktopApp
			? ("mobile" as const)
			: [...webStatuses.values()].includes("unavailable")
				? ("unavailable" as const)
				: [...webStatuses.values()].includes("available")
					? ("available" as const)
					: ("idle" as const);
	const section = (host: SelectionHelperWorkbenchHost): WorkbenchSettingsSection => ({
		id: SELECTION_HELPER_SECTION_ID,
		category: "language",
		order: 4,
		label: (language) => selectionHelperStrings(language).settingsHeading,
		presentation: (language) => {
			const settings = host.settings.read().selectionPopup;
			const sources = deps.dictionarySources?.() ?? [];
			const strings = selectionHelperStrings(language);
			const status = webStatus();

			const setOpenMainShortcut = async (value: string) => {
				const shortcut = parseOpenMainShortcut(value);
				if (!shortcut) {
					new Notice(strings.shortcutInvalid);
					host.settingsTab.refresh(SELECTION_HELPER_SECTION_ID);
					return;
				}
				await save(host, { openMainShortcut: shortcut });
			};

			const toggleDictionary = async (id: string, enabled: boolean) => {
				const base = resolveSelectedDictionaries(
					host.settings.read().selectionPopup.selectedDictionaries,
					sources,
				);
				const selectedDictionaries = enabled
					? Array.from(new Set([...base, id]))
					: base.filter((item) => item !== id);
				await save(host, { selectedDictionaries });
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
				await save(host, {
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
							onChange: (enabled) => save(host, { enabled }),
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
								save(host, { modifier: value as SelectionHelperModifier }),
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
	});

	const slotAcceptors = Object.fromEntries(
		Object.entries(deps.slots ?? {}).flatMap(([id, slot]) =>
			slot.acceptsText ? [[id, slot.acceptsText] as const] : [],
		),
	);
	const defaultSlotId = deps.defaultSlotId ?? Object.keys(deps.slots ?? {})[0];

	const module = defineFeatureLifetime({
		id: "selectionHelper",
		start: (host, lifetime) => {
			const helper = lifetime.own(
				new SelectionHelper({
					settings: () => host.settings.read().selectionPopup,
					actions: deps.actions,
					slotAcceptors,
				}),
			);
			const windows = new Map<
				Document,
				{ listener: SelectionListener; web: WebviewSelectionAdapter | null }
			>();
			const attach = (doc: Document) => {
				if (windows.has(doc)) return;
				const owner = {};
				const listener = new SelectionListener({
					owner,
					helper,
					document: doc,
					isEnabled: () => host.settings.read().selectionPopup.enabled,
					getLanguage: () => host.settings.read().language,
					getTheme: () => (host.app.isDarkMode() ? "dark" : "light"),
					slots: deps.slots,
				});
				const web = Platform.isDesktopApp
					? new WebviewSelectionAdapter({
							document: doc,
							isEnabled: () => host.settings.read().selectionPopup.enabled,
							getOpenShortcut: () => host.configuredOpenShortcut(),
							openSource: () => helper.openSource(owner),
							acceptsText: (text) =>
								defaultSlotId ? helper.acceptsSlotText(defaultSlotId, text) : false,
							openSlot: (source, candidate) => {
								if (!defaultSlotId) return;
								if (
									candidate &&
									helper.acceptsSlotText(defaultSlotId, candidate.text)
								)
									helper.openSlot(defaultSlotId, source, candidate);
								else listener.openBlankSlot(defaultSlotId);
							},
							interrupt: () => helper.interrupt(),
							isSlotPopup: () => {
								const snapshot = helper.getSnapshot();
								return Boolean(
									defaultSlotId &&
									snapshot.visible &&
									helper.ownsSource(owner, snapshot.target?.source) &&
									snapshot.mode === "slot" &&
									snapshot.activeSlotId === defaultSlotId,
								);
							},
							onStatus: (status) => {
								if (webStatuses.get(doc) === status) return;
								webStatuses.set(doc, status);
								host.settingsTab.refresh(SELECTION_HELPER_SECTION_ID);
							},
						})
					: null;
				windows.set(doc, { listener, web });
				listener.start();
				web?.start();
			};
			const detach = (doc: Document) => {
				const entry = windows.get(doc);
				if (!entry) return;
				entry.web?.stop();
				entry.listener.stop();
				windows.delete(doc);
				webStatuses.delete(doc);
			};
			const openDefaultSlot = (doc?: Document) => {
				if (!defaultSlotId) return;
				const active =
					doc ??
					[...windows.keys()].find((candidate) => candidate.hasFocus?.()) ??
					(typeof document === "undefined" ? undefined : document);
				if (!active) return;
				const entry = windows.get(active);
				helper.interrupt();
				if (!entry?.web?.openSlot()) entry?.listener.openSlot(defaultSlotId);
			};
			lifetime.defer(() => {
				for (const doc of windows.keys()) detach(doc);
			});
			if (typeof document !== "undefined") {
				attach(document);
				host.app.workspace.iterateAllLeaves((leaf) =>
					attach(leaf.view.containerEl.ownerDocument),
				);
				const opened = host.app.workspace.on("window-open", (_workspaceWindow, win) =>
					attach(win.document),
				);
				const closed = host.app.workspace.on("window-close", (_workspaceWindow, win) =>
					detach(win.document),
				);
				const themeEvent = host.app.workspace.on("css-change", () => {
					for (const entry of windows.values()) entry.listener.refresh();
				});
				lifetime.defer(() => {
					host.app.workspace.offref(opened);
					host.app.workspace.offref(closed);
					host.app.workspace.offref(themeEvent);
				});
			}
			host.settingsSection(section(host));

			return () => {
				host.chrome((chrome) =>
					chrome.command({
						id: "open-selection-dictionary-assistant",
						name: selectionHelperStrings(host.settings.read().language).openAssistant,
						shortcutKey: "selectionHelper",
						run: () => openDefaultSlot(),
					}),
				);
				helper.refresh();
				for (const entry of windows.values()) {
					entry.listener.refresh();
					entry.web?.refreshShortcut();
				}
			};
		},
	});
	return module;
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
