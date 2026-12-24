import { describe, expect, it, vi } from "vite-plus/test";
import { attachPluginModalChrome } from "../pluginModal";

describe("attachPluginModalChrome", () => {
	it("applies mod-flashcard, opaque modifier, and extra classes via Obsidian addClass when present", () => {
		const addClass = vi.fn();
		const add = vi.fn();
		attachPluginModalChrome(
			{ addClass, classList: { add } as unknown as DOMTokenList },
			{ opaque: true, classes: ["custom-modal", ""] },
		);
		expect(addClass).toHaveBeenCalledWith(
			"mod-flashcard",
			"mod-flashcard--opaque",
			"custom-modal",
		);
		expect(add).not.toHaveBeenCalled();
	});

	it("falls back to classList.add when addClass is unavailable", () => {
		const add = vi.fn();
		attachPluginModalChrome(
			{ classList: { add } as unknown as DOMTokenList },
			{ classes: ["mod-warning"] },
		);
		expect(add).toHaveBeenCalledWith("mod-flashcard", "mod-warning");
	});
});
