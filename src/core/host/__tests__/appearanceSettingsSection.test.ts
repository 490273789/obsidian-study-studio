import { describe, expect, it, vi } from "vite-plus/test";
import { appearanceSettingsSlice, type AppearanceSettings } from "../../settings/hostSlice";
import { createAppearanceSettingsSection } from "../appearanceSettingsSection";
import { cloneSettingsDocument, normalizeSettingsDocument } from "../settingsSlices";

describe("appearance settings", () => {
	it("defaults existing installations and replaces invalid stored values independently", () => {
		expect(appearanceSettingsSlice.normalize({ language: "zh" })).toEqual({
			themePalette: "iris",
			themeMode: "auto",
		});
		expect(
			appearanceSettingsSlice.normalize({ themePalette: "soda", themeMode: "night" }),
		).toEqual({
			themePalette: "soda",
			themeMode: "auto",
		});
		expect(
			cloneSettingsDocument(
				normalizeSettingsDocument({ themePalette: "peach", themeMode: "dark" }),
			),
		).toMatchObject({
			themePalette: "peach",
			themeMode: "dark",
		});
	});

	it("presents six palettes and patches the selected palette and mode independently", async () => {
		let settings = appearanceSettingsSlice.defaults();
		const update = vi.fn(async (patch: Partial<AppearanceSettings>) => {
			settings = { ...settings, ...patch };
		});
		const section = createAppearanceSettingsSection({
			read: () => settings,
			update,
			refresh: vi.fn(),
		});

		expect(section.label("zh")).toBe("外观");
		const initial = section.presentation("zh");
		const swatches = initial.snapshot.groups[0]!.rows[0]!.controls[0]!;
		if (swatches.kind !== "choiceButtons") throw new Error("Expected theme swatches");
		expect(swatches.style).toBe("swatches");
		expect(swatches.choices.map((choice) => choice.id)).toEqual([
			"mint",
			"soda",
			"iris",
			"lime",
			"peach",
			"lilac",
		]);
		expect(swatches.value).toBe("iris");
		await initial.invoke({ action: swatches.action, value: "peach" });
		expect(update).toHaveBeenCalledWith({ themePalette: "peach" });
		expect(settings.themeMode).toBe("auto");

		const next = section.presentation("en");
		const mode = next.snapshot.groups[0]!.rows[1]!.controls[0]!;
		if (mode.kind !== "select") throw new Error("Expected light/dark selection");
		expect(mode.options.map((option) => option.value)).toEqual(["auto", "light", "dark"]);
		await next.invoke({ action: mode.action, value: "dark" });
		expect(update).toHaveBeenLastCalledWith({ themeMode: "dark" });
		expect(settings).toEqual({ themePalette: "peach", themeMode: "dark" });
	});

	it("retains the committed theme and presents a retry after a failed write", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
		try {
			const update = vi.fn().mockRejectedValue(new Error("disk unavailable"));
			const section = createAppearanceSettingsSection({
				read: appearanceSettingsSlice.defaults,
				update,
				refresh: vi.fn(),
			});
			const initial = section.presentation("zh");
			const swatches = initial.snapshot.groups[0]!.rows[0]!.controls[0]!;
			if (swatches.kind !== "choiceButtons") throw new Error("Expected theme swatches");
			await initial.invoke({ action: swatches.action, value: "peach" });

			const failed = section.presentation("zh").snapshot.groups[0]!.rows;
			expect(failed.find((row) => row.key === "save-error")?.tone).toBe("danger");
			expect(failed[0]!.controls[0]).toMatchObject({ value: "iris", disabled: false });
		} finally {
			log.mockRestore();
		}
	});
});
