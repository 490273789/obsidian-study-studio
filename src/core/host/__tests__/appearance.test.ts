import type { App, Workspace } from "obsidian";
import { describe, expect, it, vi } from "vite-plus/test";
import { bindAppearance, MODE_CHANGE_EVENT, resolveAppearanceMode } from "../appearance";

function fakeDocument() {
	const doc = Object.assign(new EventTarget(), {
		body: { dataset: { other: "preserved" } },
	});
	const win = Object.assign(new EventTarget(), { document: doc });
	return Object.assign(doc, { defaultView: win }) as unknown as Document;
}

describe("Study Studio window appearance", () => {
	it("keeps existing, new and settings-only windows in sync and cleans up on close", () => {
		const main = fakeDocument();
		const existing = fakeDocument();
		const later = fakeDocument();
		const settings = fakeDocument();
		const listeners = new Map<string, (leaf: unknown, win: Window) => void>();
		const workspace = {
			iterateAllLeaves(visit: (leaf: unknown) => void) {
				for (const ownerDocument of [main, existing, existing])
					visit({ view: { containerEl: { ownerDocument } } });
			},
			on(name: string, fn: (leaf: unknown, win: Window) => void) {
				listeners.set(name, fn);
				return name;
			},
			offref: (name: string) => listeners.delete(name),
		};
		const binding = bindAppearance(workspace as unknown as Workspace, main, {
			themeMode: "auto",
			themePalette: "iris",
			frostedGlass: false,
		});
		expect(existing.body.dataset).toMatchObject({
			ssMode: "auto",
			ssPalette: "iris",
			ssGlass: "off",
		});
		const onChange = vi.fn();
		main.addEventListener(MODE_CHANGE_EVENT, onChange);
		binding.update({ themeMode: "auto", themePalette: "soda", frostedGlass: true });
		expect(onChange).not.toHaveBeenCalled();
		listeners.get("window-open")!({}, later.defaultView!);
		binding.attach(settings);
		expect(later.body.dataset.ssPalette).toBe("soda");
		expect(later.body.dataset.ssGlass).toBe("on");
		binding.update({ themeMode: "dark", themePalette: "peach", frostedGlass: false });
		for (const doc of [main, existing, later, settings]) {
			expect(doc.body.dataset).toMatchObject({
				ssMode: "dark",
				ssPalette: "peach",
				ssGlass: "off",
			});
		}
		expect(onChange).toHaveBeenCalledOnce();
		listeners.get("window-close")!({}, later.defaultView!);
		settings.defaultView!.dispatchEvent(new Event("pagehide"));
		binding.update({ themeMode: "light", themePalette: "mint", frostedGlass: true });
		expect(later.body.dataset).toEqual({ other: "preserved" });
		expect(settings.body.dataset).toEqual({ other: "preserved" });
		binding.dispose();
		expect(listeners.size).toBe(0);
		expect(main.body.dataset).toEqual({ other: "preserved" });
		expect(existing.body.dataset).toEqual({ other: "preserved" });
	});

	it("follows the host only in automatic mode for embedded content", () => {
		const doc = fakeDocument();
		const app = { isDarkMode: vi.fn(() => true) } as unknown as App;
		doc.body.dataset.ssMode = "light";
		expect(resolveAppearanceMode(app, doc)).toBe("light");
		doc.body.dataset.ssMode = "auto";
		expect(resolveAppearanceMode(app, doc)).toBe("dark");
		expect(app.isDarkMode).toHaveBeenCalledOnce();
	});
});
