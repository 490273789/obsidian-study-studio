import { describe, expect, it } from "vite-plus/test";
import { computeFloatingMenuPosition, findTypeaheadMatchIndex } from "../menuPosition";

describe("computeFloatingMenuPosition", () => {
	const viewport = { width: 800, height: 600 };

	it("places the menu below the trigger when there is enough room", () => {
		const pos = computeFloatingMenuPosition({
			anchor: { top: 40, bottom: 76, left: 600, right: 636, width: 36, height: 36 },
			menu: { width: 200, height: 140 },
			viewport,
			align: "end",
		});
		expect(pos.side).toBe("bottom");
		expect(pos.top).toBe(82);
		expect(pos.left).toBe(436);
		expect(pos.maxHeight).toBe(512);
	});

	it("flips above the trigger when bottom space overflows and top has room", () => {
		const pos = computeFloatingMenuPosition({
			anchor: { top: 500, bottom: 536, left: 40, right: 76, width: 36, height: 36 },
			menu: { width: 200, height: 180 },
			viewport,
			align: "start",
		});
		expect(pos.side).toBe("top");
		expect(pos.top).toBe(314);
		expect(pos.left).toBe(40);
		expect(pos.maxHeight).toBe(488);
	});

	it("chooses the larger side with maxHeight instead of overlapping the trigger when neither side fully fits", () => {
		const pos = computeFloatingMenuPosition({
			anchor: { top: 140, bottom: 176, left: 100, right: 136, width: 36, height: 36 },
			menu: { width: 220, height: 500 },
			viewport: { width: 400, height: 420 },
			align: "start",
		});
		expect(pos.side).toBe("bottom");
		expect(pos.top).toBe(182);
		expect(pos.maxHeight).toBe(232);
		expect(pos.top).toBeGreaterThanOrEqual(176);

		const topHeavy = computeFloatingMenuPosition({
			anchor: { top: 280, bottom: 316, left: 100, right: 136, width: 36, height: 36 },
			menu: { width: 220, height: 500 },
			viewport: { width: 400, height: 420 },
			align: "start",
		});
		expect(topHeavy.side).toBe("top");
		expect(topHeavy.maxHeight).toBe(268);
		expect(topHeavy.top).toBe(6);
		expect(topHeavy.top + topHeavy.maxHeight).toBeLessThanOrEqual(280);
	});

	it("clamps horizontally within viewport and flips logical align in RTL", () => {
		const clampedLeft = computeFloatingMenuPosition({
			anchor: { top: 20, bottom: 56, left: 4, right: 40, width: 36, height: 36 },
			menu: { width: 200, height: 100 },
			viewport,
			align: "end",
		});
		expect(clampedLeft.left).toBe(6);

		const rtlEnd = computeFloatingMenuPosition({
			anchor: { top: 20, bottom: 56, left: 300, right: 336, width: 36, height: 36 },
			menu: { width: 200, height: 100 },
			viewport,
			align: "end",
			dir: "rtl",
		});
		expect(rtlEnd.left).toBe(300);
	});
});

describe("findTypeaheadMatchIndex", () => {
	const labels = ["Export PDF", "List", "Source file", "Settings"];

	it("matches next item case-insensitively and wraps around", () => {
		expect(findTypeaheadMatchIndex(labels, -1, "s")).toBe(2);
		expect(findTypeaheadMatchIndex(labels, 2, "s")).toBe(3);
		expect(findTypeaheadMatchIndex(labels, 3, "e")).toBe(0);
	});

	it("ignores non-printable or whitespace keys and unmatched letters", () => {
		expect(findTypeaheadMatchIndex(labels, 0, " ")).toBe(-1);
		expect(findTypeaheadMatchIndex(labels, 0, "ArrowDown")).toBe(-1);
		expect(findTypeaheadMatchIndex(labels, 0, "z")).toBe(-1);
	});
});
