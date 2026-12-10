import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_SETTINGS } from "../../host/settingsSlices";
import { createFakeWorkbenchHost } from "../../host/__tests__/fakeWorkbenchHost";
import { createSelectionHelperModule } from "../module";

const platformState = vi.hoisted(() => ({ isDesktopApp: true }));

vi.mock("obsidian", () => ({
	Platform: platformState,
}));

describe("selection helper workbench module", () => {
	beforeEach(() => {
		platformState.isDesktopApp = true;
	});

	it("registers settings without contributing a feature catalog entry", () => {
		const module = createSelectionHelperModule({
			slots: { dictionary: { render: () => null } },
		});
		const fakeHost = createFakeWorkbenchHost("selectionHelper", DEFAULT_SETTINGS);

		module.render(fakeHost.host);

		const section = fakeHost.sections.get("selectionPopup");
		expect(section?.order).toBe(4);
		expect(section?.presentation("zh").snapshot.groups[0]?.heading).toBe("划词助手");
		expect(fakeHost.catalog.size).toBe(0);
		expect(() => module.stop()).not.toThrow();
	});

	it("persists enabled/modifier settings and reports platform web status", async () => {
		const module = createSelectionHelperModule({
			slots: { dictionary: { render: () => null } },
		});
		const fake = createFakeWorkbenchHost("selectionHelper", DEFAULT_SETTINGS);
		module.render(fake.host);

		const section = fake.sections.get("selectionPopup")!;
		const desktopPres = section.presentation("zh");
		const rows = desktopPres.snapshot.groups[0]!.rows;
		expect(rows.map((row) => row.key)).toEqual(["enabled", "modifier", "web-compatibility"]);
		expect(JSON.stringify(rows[2])).toContain("粘贴到翻译页面");

		const enabled = rows[0]!.controls[0]!;
		const modifier = rows[1]!.controls[0]!;
		if (enabled.kind !== "toggle" || modifier.kind !== "select") {
			throw new Error("Expected general selection controls");
		}
		await desktopPres.invoke({ action: enabled.action, value: false });
		await desktopPres.invoke({ action: modifier.action, value: "alt" });
		expect(fake.host.settings.read().selectionPopup).toEqual({
			enabled: false,
			modifier: "alt",
		});

		platformState.isDesktopApp = false;
		const mobileRows = section.presentation("zh").snapshot.groups[0]!.rows;
		expect(JSON.stringify(mobileRows[2])).toContain("粘贴到翻译页面");
		module.stop();
	});

	it("invokes slot settings contributors and forwards language, disabled lock, and refresh", async () => {
		const received: { language: string; disabled: boolean; triggerRefresh: () => void }[] = [];
		const module = createSelectionHelperModule({
			slots: {
				dictionary: {
					render: () => null,
					contributeSettings: (group, context) => {
						received.push({
							language: context.language,
							disabled: context.disabled,
							triggerRefresh: context.refresh,
						});
						group.row("slot-row", { name: "Slot Row" });
					},
				},
			},
		});
		const fake = createFakeWorkbenchHost("selectionHelper", DEFAULT_SETTINGS);
		const update = fake.updateSettings.getMockImplementation()! as (
			patch: Parameters<typeof fake.host.settings.update>[0],
		) => Promise<void>;
		let settle!: () => void;
		fake.updateSettings.mockImplementationOnce(async (patch) => {
			await new Promise<void>((resolve) => {
				settle = resolve;
			});
			await update(patch);
		});

		module.render(fake.host);
		const section = fake.sections.get("selectionPopup")!;
		const pres = section.presentation("en");
		expect(pres.snapshot.groups[0]!.rows.map((row) => row.key)).toEqual([
			"enabled",
			"modifier",
			"web-compatibility",
			"slot-row",
		]);
		expect(received[0]).toMatchObject({ language: "en", disabled: false });

		received[0]!.triggerRefresh();
		expect(fake.settingsTab.refresh).toHaveBeenCalledWith("selectionPopup");

		const enabledControl = pres.snapshot.groups[0]!.rows[0]!.controls[0]!;
		if (enabledControl.kind !== "toggle") throw new Error("Expected toggle");
		const pending = pres.invoke({ action: enabledControl.action, value: false });
		await Promise.resolve();
		section.presentation("en");
		expect(received[received.length - 1]?.disabled).toBe(true);

		settle();
		await pending;
		section.presentation("en");
		expect(received[received.length - 1]?.disabled).toBe(false);
		module.stop();
	});
});
