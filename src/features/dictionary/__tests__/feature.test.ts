import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { BookOpen } from "lucide-react";
import { defineSettings } from "../../../core/settings/presentation";
import { DEFAULT_SETTINGS } from "../../../core/host/settingsSlices";
import { dictionaryStrings } from "../strings/dictionary";
import { createDictionaryFeature, VIEW_TYPE_DICTIONARY_FAVORITE } from "../feature";
import { createFakeWorkbenchHost } from "../../../core/host/__tests__/fakeWorkbenchHost";
import type { ReactViewOptions } from "../../../core/host/reactItemView";
import type { DictionaryViewProps } from "../ui/DictionaryView";
import type React from "react";

const noticeSpy = vi.hoisted(() => vi.fn());
vi.mock("obsidian", () => ({
	FileSystemAdapter: class {},
	ItemView: class {},
	Notice: class {
		constructor(message: string) {
			noticeSpy(message);
		}
	},
	Platform: { isDesktopApp: false },
	requestUrl: vi.fn(),
}));

const runtimeSpies = vi.hoisted(() => ({ instances: [] as unknown[] }));
const editorSpies = vi.hoisted(() => ({ instances: [] as unknown[] }));
const favoriteModalSpies = vi.hoisted(() => ({
	instances: [] as {
		open: ReturnType<typeof vi.fn>;
		close: ReturnType<typeof vi.fn<() => void>>;
		updateSettings: ReturnType<typeof vi.fn>;
	}[],
}));
const batchModalSpies = vi.hoisted(() => ({
	instances: [] as { open: ReturnType<typeof vi.fn>; forceClose: ReturnType<typeof vi.fn> }[],
}));
const viewSpies = vi.hoisted(() => ({
	definitions: new Map<string, ReactViewOptions<{ language: "zh" | "en" }>>(),
}));

vi.mock("../../../core/host/reactItemView", () => ({
	createReactItemView: (options: ReactViewOptions<{ language: "zh" | "en" }>) => {
		viewSpies.definitions.set(options.type, options);
		return vi.fn();
	},
}));

vi.mock("../obsidian/favoriteModal", () => ({
	DictionaryFavoriteModal: class {
		readonly open = vi.fn();
		readonly close = vi.fn(() => this.onClosed());
		readonly updateSettings = vi.fn();
		constructor(
			_app: unknown,
			_controller: unknown,
			_language: unknown,
			private onClosed: () => void,
		) {
			favoriteModalSpies.instances.push(this);
		}
	},
}));

vi.mock("../obsidian/favoriteBatchModal", () => ({
	DictionaryFavoriteBatchModal: class {
		readonly open = vi.fn();
		readonly forceClose = vi.fn();
		constructor() {
			batchModalSpies.instances.push(this);
		}
	},
}));

vi.mock("../obsidian/favoriteCategoryModal", () => ({
	FavoriteCategoryModal: class {
		open() {}
	},
}));

vi.mock("../domain/dictionaryRuntime", () => ({
	DictionaryRuntime: class {
		readonly query = {
			getSnapshot: vi.fn(),
			subscribe: vi.fn(() => () => {}),
			send: vi.fn().mockResolvedValue(undefined),
			dispose: vi.fn(),
		};
		readonly categories = {
			runExclusive: vi.fn((action: () => unknown) => action()),
			categories: [],
		};
		readonly favorites = {
			prefill: vi.fn(),
			resetSession: vi.fn(),
			getSnapshot: () => ({ status: "idle" }),
			subscribe: vi.fn(() => vi.fn()),
			categories: [],
			selectCategory: vi.fn(),
			editCategory: vi.fn(),
			createCategory: vi.fn(),
			deleteCategory: vi.fn(),
		};
		readonly dispose = vi.fn();
		readonly applySettings = vi.fn();
		readonly createFavoriteBatch = vi.fn(() => ({ dispose: vi.fn() }));
		readonly settings = {
			getDictionarySettings: vi.fn(() => ({
				sources: [
					{ id: "dict-1", label: "Dict 1", kind: "dictionary", enabled: true },
					{ id: "dict-2", label: "Dict 2", kind: "ai", enabled: false },
				],
			})),
		};
		constructor(readonly options?: { net: unknown }) {
			runtimeSpies.instances.push(this);
		}
	},
}));

vi.mock("../obsidian/settingsEditor", () => ({
	DictionarySettingsEditor: class {
		readonly activate = vi.fn();
		readonly hide = vi.fn();
		readonly presentation = vi.fn(() => ({ generation: 1, groups: [] }));
		constructor() {
			editorSpies.instances.push(this);
		}
	},
}));

const enabledSettings = {
	...DEFAULT_SETTINGS,
	dictionary: { ...DEFAULT_SETTINGS.dictionary, enabled: true },
};

describe("dictionary feature", () => {
	beforeEach(() => {
		runtimeSpies.instances.length = 0;
		editorSpies.instances.length = 0;
		favoriteModalSpies.instances.length = 0;
		batchModalSpies.instances.length = 0;
		viewSpies.definitions.clear();
		noticeSpy.mockClear();
	});

	afterEach(() => vi.restoreAllMocks());

	it("opens the main page without changing the query and focuses an existing search input", async () => {
		const root = {} as HTMLElement;
		const rootSplit = {};
		const focus = vi.fn();
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});
		const fake = createFakeWorkbenchHost("dictionary", enabledSettings, {
			workspace: {
				rootSplit,
				getLeavesOfType: () => [
					{
						getRoot: () => rootSplit,
						view: {
							containerEl: { contains: (element: HTMLElement) => element === root },
						},
					},
				],
			},
		});
		feature.render(fake.host);
		const definition = viewSpies.definitions.get("flashcard-dictionary-view")!;
		const acquired = definition.acquire!({ rootEl: root } as never);
		const attachInput = acquired.resource as unknown as (
			input: HTMLInputElement | null,
		) => void;
		const view = definition.render({
			language: "zh",
			theme: "dark",
			resource: attachInput,
		} as never) as React.ReactElement<DictionaryViewProps>;
		expect(view.props.searchInputRef).toBe(attachInput);
		attachInput({ focus } as unknown as HTMLInputElement);
		const runtime = runtimeSpies.instances[0] as { query: { send: ReturnType<typeof vi.fn> } };

		await Promise.resolve(fake.catalog.get("dictionary")!.open());
		expect(fake.activateView).toHaveBeenCalledWith("flashcard-dictionary-view", {
			mainTab: true,
		});
		expect(runtime.query.send).not.toHaveBeenCalled();
		expect(focus).toHaveBeenCalledOnce();

		// React may commit a newly opened view after activation has completed.
		attachInput(null);
		await Promise.resolve(fake.catalog.get("dictionary")!.open());
		expect(focus).toHaveBeenCalledOnce();
		attachInput({ focus } as unknown as HTMLInputElement);
		expect(focus).toHaveBeenCalledTimes(2);
		acquired.dispose();
		await Promise.resolve(fake.catalog.get("dictionary")!.open());
		expect(focus).toHaveBeenCalledTimes(2);
		feature.stop();
	});

	it("wires one batch modal to the dictionary search action and closes it on stop", () => {
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});
		const fake = createFakeWorkbenchHost("dictionary", enabledSettings);
		feature.render(fake.host);
		const runtime = runtimeSpies.instances[0] as {
			createFavoriteBatch: ReturnType<typeof vi.fn>;
		};
		const view = viewSpies.definitions.get("flashcard-dictionary-view")!.render({
			language: "zh",
			theme: "dark",
		} as never) as React.ReactElement<DictionaryViewProps>;
		view.props.onOpenBatchFavorite();
		view.props.onOpenBatchFavorite();
		expect(runtime.createFavoriteBatch).toHaveBeenCalledOnce();
		expect(batchModalSpies.instances).toHaveLength(1);
		expect(batchModalSpies.instances[0]!.open).toHaveBeenCalledOnce();
		feature.stop();
		expect(batchModalSpies.instances[0]!.forceClose).toHaveBeenCalledOnce();
	});

	it("opens favorites in one modal without activating a sidebar and closes it on stop", async () => {
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});
		const fake = createFakeWorkbenchHost("dictionary", enabledSettings);
		feature.render(fake.host);
		const definition = viewSpies.definitions.get("flashcard-dictionary-view")!;
		const view = definition.render({
			language: "zh",
			theme: "dark",
		} as never) as React.ReactElement<DictionaryViewProps>;
		const runtime = runtimeSpies.instances[0] as {
			favorites: {
				prefill: ReturnType<typeof vi.fn>;
				resetSession: ReturnType<typeof vi.fn>;
			};
		};

		await view.props.onOpenFavorite("overlap");
		await view.props.onOpenFavorite("word");
		expect(runtime.favorites.prefill.mock.calls).toEqual([["overlap"], ["word"]]);
		expect(fake.activateView).not.toHaveBeenCalled();
		expect(favoriteModalSpies.instances).toHaveLength(1);
		expect(favoriteModalSpies.instances[0]!.open).toHaveBeenCalledOnce();
		feature.render(fake.host);
		expect(favoriteModalSpies.instances[0]!.updateSettings).toHaveBeenCalledOnce();

		favoriteModalSpies.instances[0]!.close();
		expect(runtime.favorites.resetSession).toHaveBeenCalledOnce();
		const slot = feature.lookupSlot.render({
			text: "again",
			language: "zh",
			theme: "dark",
			onClose: () => {},
		}) as React.ReactElement<{ openFavorite?: (word: string) => Promise<void> }>;
		await slot.props.openFavorite?.("again");
		expect(favoriteModalSpies.instances).toHaveLength(2);
		feature.stop();
		expect(favoriteModalSpies.instances[1]!.close).toHaveBeenCalledOnce();
	});

	it("connects favorite sidebar activation and close notifications", async () => {
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});
		const leaves: unknown[] = [{}];
		const fake = createFakeWorkbenchHost(
			"dictionary",
			{
				...enabledSettings,
				dictionary: { ...enabledSettings.dictionary, favoriteOpenMode: "sidebar" },
			},
			{ workspace: { getLeavesOfType: () => leaves } },
		);
		feature.render(fake.host);
		const view = viewSpies.definitions.get("flashcard-dictionary-view")!.render({
			language: "zh",
			theme: "dark",
		} as never) as React.ReactElement<DictionaryViewProps>;
		const favorites = (
			runtimeSpies.instances[0] as {
				favorites: {
					prefill: ReturnType<typeof vi.fn>;
					resetSession: ReturnType<typeof vi.fn>;
				};
			}
		).favorites;

		const sidebar = viewSpies.definitions.get(VIEW_TYPE_DICTIONARY_FAVORITE)!;
		const first = sidebar.acquire!({} as never);
		const second = sidebar.acquire!({} as never);
		await view.props.onOpenFavorite("sidebar word");
		await view.props.onOpenFavorite("another word");
		expect(fake.activateView.mock.calls).toEqual([
			[VIEW_TYPE_DICTIONARY_FAVORITE, { rightSidebar: true }],
			[VIEW_TYPE_DICTIONARY_FAVORITE, { rightSidebar: true }],
		]);
		expect(favorites.prefill.mock.calls).toEqual([["sidebar word"], ["another word"]]);
		expect(favoriteModalSpies.instances).toHaveLength(0);

		first.dispose();
		expect(favorites.resetSession).not.toHaveBeenCalled();
		second.dispose();
		// The workspace may still list a leaf while its old view is closing.
		expect(leaves).toHaveLength(1);
		expect(favorites.resetSession).toHaveBeenCalledOnce();
		feature.stop();
	});

	it("enforces lookup preferences from dictionary settings on its selection action, slot, and settings contribution", async () => {
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});

		expect(typeof feature.lookupSlot.render).toBe("function");
		expect(feature.lookupSlot.acceptsText?.("hello")).toBe(true);
		expect(feature.lookupSlot.acceptsText?.("不是英文句子。")).toBe(false);
		expect(feature.selectionAction.isEligible({ text: "hello", x: 0, y: 0 })).toBe(false);

		const fake = createFakeWorkbenchHost("dictionary", {
			...enabledSettings,
			dictionary: {
				...enabledSettings.dictionary,
				lookupAssistant: {
					openMainShortcut: "Alt+Enter",
					selectedDictionaries: [],
					dictionaryOrder: [],
				},
			},
		});
		feature.render(fake.host);

		expect(feature.selectionAction.isEligible({ text: "hello", x: 0, y: 0 })).toBe(true);
		await fake.host.settings.update({
			dictionary: {
				...fake.host.settings.read().dictionary,
				lookupAssistant: {
					...fake.host.settings.read().dictionary.lookupAssistant,
					selectedDictionaries: ["dict-1"],
				},
			},
		});
		expect(feature.selectionAction.isEligible({ text: "hello", x: 0, y: 0 })).toBe(true);
		await fake.host.settings.update({
			dictionary: {
				...fake.host.settings.read().dictionary,
				lookupAssistant: {
					...fake.host.settings.read().dictionary.lookupAssistant,
					selectedDictionaries: ["missing"],
				},
			},
		});
		expect(feature.selectionAction.isEligible({ text: "hello", x: 0, y: 0 })).toBe(false);
		expect(feature.selectionAction.isEligible({ text: "不是英文句子。", x: 0, y: 0 })).toBe(
			false,
		);

		const renderedSlot = feature.lookupSlot.render({
			text: "hello",
			language: "en",
			theme: "light",
			onClose: () => {},
		}) as React.ReactElement<{ openMainShortcut?: string; language?: string; theme?: string }>;
		expect(renderedSlot.props).toMatchObject({
			openMainShortcut: "Alt+Enter",
			language: "en",
			theme: "light",
		});

		feature.stop();
		expect(feature.selectionAction.isEligible({ text: "hello", x: 0, y: 0 })).toBe(false);
	});

	it("saves, resets, and validates the main-tab shortcut via lookupSlot settings", async () => {
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});
		const fake = createFakeWorkbenchHost("dictionary", enabledSettings);
		const refresh = vi.fn();
		const present = () =>
			defineSettings("selection-helper", (page) => {
				page.group("general", "划词助手", (group) => {
					feature.lookupSlot.contributeSettings?.(group, {
						language: "zh",
						disabled: false,
						refresh,
					});
				});
			});

		feature.render(fake.host);
		const initial = present();
		const binding = initial.snapshot.groups[0]!.rows[0]!.controls[0];
		if (binding?.kind !== "keybinding") throw new Error("Expected keybinding");
		await initial.invoke({ action: binding.action, value: "Alt+K" });
		expect(fake.host.settings.read().dictionary.lookupAssistant.openMainShortcut).toBe("Alt+K");

		const refreshed = present();
		const reset = refreshed.snapshot.groups[0]!.rows[0]!.controls[1];
		if (reset?.kind !== "button") throw new Error("Expected reset button");
		await refreshed.invoke({ action: reset.action, value: undefined });
		expect(fake.host.settings.read().dictionary.lookupAssistant.openMainShortcut).toBe(
			"Ctrl+Enter",
		);

		refresh.mockClear();
		noticeSpy.mockClear();
		const invalidTarget = present();
		const invalidBinding = invalidTarget.snapshot.groups[0]!.rows[0]!.controls[0];
		if (invalidBinding?.kind !== "keybinding") throw new Error("Expected keybinding");
		await invalidTarget.invoke({ action: invalidBinding.action, value: "InvalidKey" });
		expect(noticeSpy).toHaveBeenCalledOnce();
		expect(refresh).toHaveBeenCalledOnce();
		expect(fake.host.settings.read().dictionary.lookupAssistant.openMainShortcut).toBe(
			"Ctrl+Enter",
		);

		feature.stop();
	});

	it("preserves saved dictionary order, appends new sources, and updates selection independently", async () => {
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});
		const fake = createFakeWorkbenchHost("dictionary", {
			...enabledSettings,
			dictionary: {
				...enabledSettings.dictionary,
				lookupAssistant: {
					openMainShortcut: "Ctrl+Enter",
					selectedDictionaries: ["a"],
					dictionaryOrder: ["b", "missing", "a", "b"],
				},
			},
		});
		feature.render(fake.host);
		const runtime = runtimeSpies.instances[0] as {
			settings: { getDictionarySettings: ReturnType<typeof vi.fn> };
		};
		runtime.settings.getDictionarySettings.mockReturnValue({
			sources: ["a", "b", "new"].map((id) => ({
				id,
				label: id,
				kind: "dictionary",
				enabled: true,
			})),
		});

		const refresh = vi.fn();
		const present = () =>
			defineSettings("selection-helper", (page) => {
				page.group("general", "划词助手", (group) => {
					feature.lookupSlot.contributeSettings?.(group, {
						language: "zh",
						disabled: false,
						refresh,
					});
				});
			});

		const initial = present();
		const list = initial.snapshot.groups[0]!.rows[1]!.controls[0];
		if (list?.kind !== "reorderable") throw new Error("Expected reorderable list");
		expect(list.allowDrag).toBe(true);
		expect(list.items.map(({ id, enabled }) => ({ id, enabled }))).toEqual([
			{ id: "b", enabled: false },
			{ id: "a", enabled: true },
			{ id: "new", enabled: false },
		]);

		await initial.invoke({ action: list.moveAction, value: { fromIndex: 2, toIndex: 0 } });
		expect(fake.host.settings.read().dictionary.lookupAssistant).toEqual({
			openMainShortcut: "Ctrl+Enter",
			selectedDictionaries: ["a"],
			dictionaryOrder: ["new", "b", "a", "missing"],
		});

		const updated = present();
		const reordered = updated.snapshot.groups[0]!.rows[1]!.controls[0];
		if (reordered?.kind !== "reorderable") throw new Error("Expected reorderable list");
		await updated.invoke({
			action: reordered.items[0]!.toggleAction,
			value: true,
		});
		expect(fake.host.settings.read().dictionary.lookupAssistant).toEqual({
			openMainShortcut: "Ctrl+Enter",
			selectedDictionaries: ["a", "new"],
			dictionaryOrder: ["new", "b", "a", "missing"],
		});
		expect(refresh).toHaveBeenCalled();

		feature.stop();
	});

	it.each([false, true])(
		"locks lookup-assistant edits while sorting persists and unlocks after settlement (failure: %s)",
		async (failure) => {
			const feature = createDictionaryFeature({
				ai: {} as never,
				net: {} as never,
				plugin: {} as never,
			});
			const fake = createFakeWorkbenchHost("dictionary", enabledSettings);
			const update = fake.updateSettings.getMockImplementation()! as (
				patch: Parameters<typeof fake.host.settings.update>[0],
			) => Promise<void>;
			let settle!: () => void;
			fake.updateSettings.mockImplementationOnce(async (patch) => {
				await new Promise<void>((resolve, reject) => {
					settle = () => (failure ? reject(new Error("save failed")) : resolve());
				});
				await update(patch);
			});

			feature.render(fake.host);
			const runtime = runtimeSpies.instances[0] as {
				settings: { getDictionarySettings: ReturnType<typeof vi.fn> };
			};
			runtime.settings.getDictionarySettings.mockReturnValue({
				sources: ["a", "b"].map((id) => ({
					id,
					label: id,
					kind: "dictionary",
					enabled: true,
				})),
			});

			const present = () =>
				defineSettings("selection-helper", (page) => {
					page.group("general", "划词助手", (group) => {
						feature.lookupSlot.contributeSettings?.(group, {
							language: "zh",
							disabled: false,
							refresh: vi.fn(),
						});
					});
				});

			const presentation = present();
			const list = presentation.snapshot.groups[0]!.rows[1]!.controls[0];
			if (list?.kind !== "reorderable") throw new Error("Expected reorderable list");

			const pending = presentation.invoke({
				action: list.moveAction,
				value: { fromIndex: 0, toIndex: 1 },
			});
			await Promise.resolve();
			const busy = present().snapshot.groups[0]!.rows[1]!.controls[0];
			expect(busy?.disabled).toBe(true);
			await presentation.invoke({ action: list.items[0]!.toggleAction, value: false });
			expect(fake.updateSettings).toHaveBeenCalledOnce();

			settle();
			expect((await pending).status).toBe(failure ? "failed" : "applied");
			expect(present().snapshot.groups[0]!.rows[1]!.controls[0]?.disabled).toBe(false);
			expect(fake.host.settings.read().dictionary.lookupAssistant).toEqual({
				openMainShortcut: "Ctrl+Enter",
				selectedDictionaries: [],
				dictionaryOrder: failure ? [] : ["b", "a"],
			});

			feature.stop();
		},
	);

	it("preserves concurrent dictionary updates when saving lookupAssistant preferences", async () => {
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});
		const fake = createFakeWorkbenchHost("dictionary", enabledSettings);
		const update = fake.updateSettings.getMockImplementation()! as (
			patch: Parameters<typeof fake.host.settings.update>[0],
		) => Promise<void>;
		fake.updateSettings.mockImplementationOnce(async (patch) => {
			await update(({ dictionary }) => ({
				dictionary: { ...dictionary, history: ["concurrent"] },
			}));
			await update(patch);
		});

		feature.render(fake.host);
		const presentation = defineSettings("selection-helper", (page) => {
			page.group("general", "划词助手", (group) => {
				feature.lookupSlot.contributeSettings?.(group, {
					language: "zh",
					disabled: false,
					refresh: vi.fn(),
				});
			});
		});
		const binding = presentation.snapshot.groups[0]!.rows[0]!.controls[0];
		if (binding?.kind !== "keybinding") throw new Error("Expected keybinding");

		await presentation.invoke({ action: binding.action, value: "Alt+K" });
		expect(fake.host.settings.read().dictionary.history).toEqual(["concurrent"]);
		expect(fake.host.settings.read().dictionary.lookupAssistant.openMainShortcut).toBe("Alt+K");

		feature.stop();
	});

	it("registers its two views, its chrome, and its settings section", () => {
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});
		const fake = createFakeWorkbenchHost("dictionary", enabledSettings);

		feature.render(fake.host);

		expect([...fake.views.keys()]).toEqual([
			"flashcard-dictionary-view",
			"flashcard-dictionary-favorite-view",
		]);
		const entry = fake.catalog.get("dictionary")!;
		expect(entry.icon).toBe(BookOpen);
		expect(entry.title("zh")).toBe(dictionaryStrings("zh").displayName);
		expect(entry.openCommandId).toBe("open-dictionary");
		expect(entry.shortcutKey).toBeUndefined();
		expect(entry.settingsSectionId).toBe("dictionary");
		expect(entry.available()).toBe(true);
		expect(fake.commands.map((command) => command.id)).toEqual(["dictionary-lookup-selection"]);
		expect(fake.ribbons).toEqual([]);
		expect([...fake.sections.keys()]).toEqual(["dictionary"]);
		// The section keeps the historical position after the AI 翻译 section.
		expect(fake.sections.get("dictionary")!.order).toBe(3);
		expect(fake.sections.get("dictionary")!.label("zh")).toBe(
			dictionaryStrings("zh").settingsHeading,
		);

		feature.stop();
	});

	it("keeps its views and settings section but adds no chrome while disabled", () => {
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});
		const fake = createFakeWorkbenchHost("dictionary", {
			...DEFAULT_SETTINGS,
			dictionary: { ...DEFAULT_SETTINGS.dictionary, enabled: false },
		});

		feature.render(fake.host);

		expect(fake.ribbons).toEqual([]);
		expect(fake.commands).toEqual([]);
		expect(fake.catalog.get("dictionary")!.available()).toBe(false);
		expect([...fake.views.keys()]).toHaveLength(2);
		expect([...fake.sections.keys()]).toEqual(["dictionary"]);

		feature.stop();
	});

	it("builds one runtime, applies settings on every render, and releases nested state on stop", () => {
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: {} as never,
			plugin: {} as never,
		});
		const fake = createFakeWorkbenchHost("dictionary", enabledSettings);

		feature.render(fake.host);
		feature.render(fake.host);

		expect(runtimeSpies.instances).toHaveLength(1);
		const runtime = runtimeSpies.instances[0] as {
			applySettings: { mock: { calls: unknown[] } };
			dispose: { mock: { calls: unknown[] } };
		};
		// Committed settings must reach the runtime on every render, the way the
		// composition root used to call applySettings() after publishing settings.
		expect(runtime.applySettings.mock.calls).toHaveLength(2);

		feature.stop();
		expect(runtime.dispose.mock.calls).toHaveLength(1);
		const editor = editorSpies.instances[0] as { hide: { mock: { calls: unknown[] } } };
		expect(editor.hide.mock.calls).toHaveLength(1);
	});

	it("passes the outbound port directly to the runtime", () => {
		const netRequest = vi.fn(async () => ({
			status: 200,
			text: JSON.stringify({ simple: { word: "test" } }),
			headers: { "content-type": "application/json" },
		}));
		const feature = createDictionaryFeature({
			ai: {} as never,
			net: { request: netRequest } as never,
			plugin: {} as never,
		});
		const fake = createFakeWorkbenchHost("dictionary", enabledSettings);
		feature.render(fake.host);

		const runtime = runtimeSpies.instances[0] as { options?: { net: unknown } };
		expect(runtime.options?.net).toEqual(expect.objectContaining({ request: netRequest }));

		feature.stop();
	});
});
