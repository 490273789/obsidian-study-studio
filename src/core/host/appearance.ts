import type { App, Workspace } from "obsidian";
import type { AppearanceSettings } from "../settings/hostSlice";

export const MODE_CHANGE_EVENT = "study-studio:mode-change";

/** Embedded documents cannot inherit color-scheme from their plugin surface. */
export function resolveAppearanceMode(app: App, doc: Document): "light" | "dark" {
	const mode = doc?.body?.dataset.ssMode;
	if (mode === "light" || mode === "dark") return mode;
	return app.isDarkMode() ? "dark" : "light";
}

/** Only data attributes are global. The stylesheet defines colors on plugin roots. */
export function bindAppearance(workspace: Workspace, main: Document, initial: AppearanceSettings) {
	const documents = new Set<Document>();
	let current = initial;

	function apply(doc: Document) {
		const { dataset } = doc.body;
		dataset.ssPalette = current.themePalette;
		dataset.ssGlass = current.frostedGlass ? "on" : "off";
		if (dataset.ssMode === current.themeMode) return;
		dataset.ssMode = current.themeMode;
		doc.dispatchEvent(new Event(MODE_CHANGE_EVENT));
	}

	function attach(doc: Document) {
		if (documents.has(doc)) return;
		documents.add(doc);
		doc.defaultView?.addEventListener("pagehide", onPageHide);
		apply(doc);
	}

	function onPageHide(event: PageTransitionEvent) {
		const win = event.currentTarget as Window;
		detach(win.document);
	}

	function detach(doc: Document) {
		if (!documents.delete(doc)) return;
		doc.defaultView?.removeEventListener("pagehide", onPageHide);
		delete doc.body.dataset.ssMode;
		delete doc.body.dataset.ssPalette;
		delete doc.body.dataset.ssGlass;
	}

	attach(main);
	workspace.iterateAllLeaves((leaf) => attach(leaf.view.containerEl.ownerDocument));
	const opened = workspace.on("window-open", (_, win) => attach(win.document));
	const closed = workspace.on("window-close", (_, win) => detach(win.document));

	return {
		// Settings may live in a modal window with no workspace leaves or window-open event.
		attach,
		update(next: AppearanceSettings) {
			if (
				current.themeMode === next.themeMode &&
				current.themePalette === next.themePalette &&
				current.frostedGlass === next.frostedGlass
			)
				return;
			current = next;
			documents.forEach(apply);
		},
		dispose() {
			workspace.offref(opened);
			workspace.offref(closed);
			documents.forEach(detach);
		},
	};
}
