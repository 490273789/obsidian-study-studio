import { Platform } from "obsidian";
import { MODE_CHANGE_EVENT, resolveAppearanceMode } from "../host/appearance";
import { defineFeatureLifetime } from "../host/featureLifetime";
import type { WorkbenchModule } from "../host/workbench";
import { SelectionHelper } from "./domain/selectionHelper";
import type { SelectionAction, SelectionSlotDefinition } from "./domain/types";
import { SelectionListener } from "./obsidian/selectionListener";
import {
	SELECTION_HELPER_SECTION_ID,
	createSelectionHelperSettingsSection,
} from "./obsidian/settingsSection";
import { WebviewSelectionAdapter, type WebviewSelectionStatus } from "./obsidian/webviewSelection";
import { selectionHelperStrings } from "./strings/selectionPopup";

interface SelectionHelperModuleDeps {
	actions?: readonly SelectionAction[];
	slots?: Record<string, SelectionSlotDefinition>;
	defaultSlotId?: string;
}

/** The 工作台-owned 选区助手 module and its settings section. */
export function createSelectionHelperModule(
	deps: SelectionHelperModuleDeps,
): WorkbenchModule<"selectionHelper"> {
	const webStatuses = new Map<Document, WebviewSelectionStatus>();
	const webStatus = () =>
		!Platform.isDesktopApp
			? ("mobile" as const)
			: [...webStatuses.values()].includes("unavailable")
				? ("unavailable" as const)
				: [...webStatuses.values()].includes("available")
					? ("available" as const)
					: ("idle" as const);

	const slotAcceptors = Object.fromEntries(
		Object.entries(deps.slots ?? {}).flatMap(([id, slot]) =>
			slot.acceptsText ? [[id, slot.acceptsText] as const] : [],
		),
	);
	const defaultSlotId = deps.defaultSlotId ?? Object.keys(deps.slots ?? {})[0];

	return defineFeatureLifetime({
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
				{
					listener: SelectionListener;
					web: WebviewSelectionAdapter | null;
					refreshTheme: () => void;
				}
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
					getTheme: () => resolveAppearanceMode(host.app, doc),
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
				const refreshTheme = () => listener.refresh();
				doc.addEventListener(MODE_CHANGE_EVENT, refreshTheme);
				windows.set(doc, { listener, web, refreshTheme });
				listener.start();
				web?.start();
			};
			const detach = (doc: Document) => {
				const entry = windows.get(doc);
				if (!entry) return;
				doc.removeEventListener(MODE_CHANGE_EVENT, entry.refreshTheme);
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
			host.settingsSection(
				createSelectionHelperSettingsSection({
					host,
					slots: deps.slots,
					getWebStatus: webStatus,
				}),
			);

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
}
