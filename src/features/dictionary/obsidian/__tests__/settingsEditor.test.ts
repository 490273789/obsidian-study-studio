import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { AiEngineConfig, AiService, AiSnapshot } from "../../../../core/ai";
import type { SettingsPresentation } from "../../../../core/settings/presentation";
import type { Language } from "../../../../core/shared/types";
import { DEFAULT_DICTIONARY_SETTINGS } from "../../domain/configuration";
import type { DictionaryRuntime } from "../../domain/dictionaryRuntime";
import type { LocalDictionaryListItem } from "../../domain/local-administration";
import type { DictionarySettings } from "../../domain/types";
import { dictionaryStrings } from "../../strings/dictionary";
import { DictionarySettingsEditor } from "../settingsEditor";

const spies = vi.hoisted(() => ({
	platform: { isDesktopApp: true },
	categoryModalOpens: [] as unknown[],
	promptRename: vi.fn<(...args: unknown[]) => Promise<string | null>>(),
}));

vi.mock("obsidian", () => ({
	Platform: spies.platform,
	Notice: vi.fn(),
	Modal: class {},
	AbstractInputSuggest: class {},
}));

vi.mock("../favoriteCategoryModal", () => ({
	FavoriteCategoryModal: class {
		constructor(
			public app: unknown,
			public categories: unknown,
			public strings: unknown,
			public mode: unknown,
			public refresh: unknown,
		) {}
		open = () => {
			spies.categoryModalOpens.push(this.mode);
		};
	},
	confirmFavoriteCategoryDelete: vi.fn(),
}));

vi.mock("../modals", () => ({
	confirmLocalDictionaryDeletion: vi.fn(async () => false),
	promptLocalDictionaryName: (...args: unknown[]) => spies.promptRename(...args),
}));

beforeEach(() => {
	spies.platform.isDesktopApp = true;
	spies.categoryModalOpens = [];
	spies.promptRename.mockReset().mockResolvedValue(null);
});

const defaultEngines: AiEngineConfig[] = [
	{
		id: "engine",
		kind: "llm",
		name: "Favorite engine",
		provider: "deepseek",
		baseUrl: "https://api.deepseek.com",
		secretId: "key",
		model: "deepseek-chat",
	},
	{
		id: "speech",
		kind: "asr",
		name: "Speech engine",
		provider: "bailian",
		baseUrl: "",
		workspaceId: "workspace",
		workspaceSecretId: "",
		secretId: "key",
		model: "fun-asr-flash-2026-06-15",
	},
];

function createEditorSetup(
	options: {
		language?: Language;
		settings?: DictionarySettings;
		engines?: AiEngineConfig[];
		localDictionaries?: LocalDictionaryListItem[];
		updateSettingsImpl?: (mutate: (draft: DictionarySettings) => void) => Promise<boolean>;
	} = {},
) {
	let language: Language = options.language ?? "en";
	const settings = options.settings ?? structuredClone(DEFAULT_DICTIONARY_SETTINGS);
	let localDictionaries = options.localDictionaries ?? [];
	const engines = options.engines ?? defaultEngines;
	const rename = vi.fn(async (id: string, name: string) => {
		localDictionaries = localDictionaries.map((item) =>
			item.id === id ? { ...item, name } : item,
		);
		return { ok: true as const };
	});
	const updateSettings = vi.fn(
		options.updateSettingsImpl ??
			(async (mutate: (draft: DictionarySettings) => void) => {
				mutate(settings);
				return true;
			}),
	);
	const refresh = vi.fn();
	const runtime = {
		app: {},
		categories: { categories: settings.favoriteCategories },
		settings: { getDictionarySettings: () => settings },
		administration: {
			list: () => localDictionaries,
			rename,
			remove: vi.fn(),
			importFiles: vi.fn(),
			watchCompiledPackages: vi.fn(() => () => {}),
		},
		updateSettings,
		testYoudao: vi.fn(),
	} as unknown as DictionaryRuntime;
	const ai = {
		getSnapshot: (): AiSnapshot => ({
			settings: { engines, defaults: { llm: "engine", asr: "speech" } },
			models: {},
			loadingModels: [],
			testing: [],
		}),
		subscribe: vi.fn(() => () => {}),
	} as unknown as AiService;
	const editor = new DictionarySettingsEditor(runtime, ai, () => language, refresh);
	return {
		editor,
		settings,
		updateSettings,
		rename,
		refresh,
		setLanguage: (next: Language) => {
			language = next;
		},
		setLocalDictionaries: (next: LocalDictionaryListItem[]) => {
			localDictionaries = next;
		},
	};
}

function findRowSelect(presentation: SettingsPresentation, rowName: string) {
	const row = presentation.snapshot.groups
		.flatMap((group) => group.rows)
		.find((item) => item.name === rowName);
	const select = row?.controls[0];
	if (select?.kind !== "select") throw new Error(`Expected select for ${rowName}`);
	return select;
}

it.each([
	{ removed: "youdao", expected: ["hujiang", "cambridge", "ai"] },
	{ removed: "hujiang", expected: ["youdao", "cambridge", "ai"] },
])("applies a displayed move after the queue removes $removed", async ({ removed, expected }) => {
	const displayed = structuredClone(DEFAULT_DICTIONARY_SETTINGS);
	const current = structuredClone(displayed);
	const { editor } = createEditorSetup({
		settings: displayed,
		updateSettingsImpl: async (mutate) => {
			current.sources = current.sources.filter((source) => source.id !== removed);
			mutate(current);
			return true;
		},
	});
	const presentation = editor.presentation();
	const control = presentation.snapshot.groups
		.flatMap((group) => group.rows)
		.flatMap((row) => row.controls)
		.find((item) => item.kind === "reorderable");
	if (control?.kind !== "reorderable") throw new Error("Expected reorderable source list");

	await presentation.invoke({ action: control.moveAction, value: { fromIndex: 1, toIndex: 2 } });
	expect(current.sources.map((source) => source.id)).toEqual(expected);
});

describe("DictionarySettingsEditor layout and progressive disclosure", () => {
	it("partitions settings into four structured groups and deduplicates test connection", () => {
		const { editor } = createEditorSetup({ language: "zh" });
		const presentation = editor.presentation();
		expect(presentation.snapshot.groups.map((group) => group.key)).toEqual([
			"general",
			"favorites",
			"sources",
			"local",
		]);
		const testRow = presentation.snapshot.groups
			.flatMap((group) => group.rows)
			.find((row) => row.name === dictionaryStrings("zh").testConnection);
		expect(testRow?.description).toBe(dictionaryStrings("zh").testConnectionDescription);
		expect(testRow?.description).not.toBe(dictionaryStrings("zh").freeModeDescription);
	});
});

describe("favorite open mode and category controls", () => {
	it.each(["zh", "en"] as const)(
		"presents localized modal and sidebar options in %s",
		(language) => {
			const { editor } = createEditorSetup({ language });
			const t = dictionaryStrings(language);
			const select = findRowSelect(editor.presentation(), t.favoriteOpenMode);
			expect(select.value).toBe("modal");
			expect(select.options).toEqual([
				{ value: "modal", label: t.favoriteOpenModeModal },
				{ value: "sidebar", label: t.favoriteOpenModeSidebar },
			]);
		},
	);

	it("persists open mode selection and disables controls during an in-flight save", async () => {
		let resolveSave!: (ok: boolean) => void;
		const { editor, settings } = createEditorSetup({
			settings: {
				...structuredClone(DEFAULT_DICTIONARY_SETTINGS),
				favoriteOpenMode: "sidebar",
			},
			updateSettingsImpl: (mutate) =>
				new Promise<boolean>((resolve) => {
					resolveSave = (ok) => {
						mutate(settings);
						resolve(ok);
					};
				}),
		});
		const presentation = editor.presentation();
		const select = findRowSelect(presentation, dictionaryStrings("en").favoriteOpenMode);
		expect(select.value).toBe("sidebar");

		const pending = presentation.invoke({ action: select.action, value: "modal" });
		expect(
			findRowSelect(editor.presentation(), dictionaryStrings("en").favoriteOpenMode).disabled,
		).toBe(true);

		resolveSave(true);
		await pending;
		expect(settings.favoriteOpenMode).toBe("modal");
		expect(
			findRowSelect(editor.presentation(), dictionaryStrings("en").favoriteOpenMode).disabled,
		).toBe(false);
	});

	it("exposes category create, edit, quiet delete, and collapse toggling", async () => {
		const settings = structuredClone(DEFAULT_DICTIONARY_SETTINGS);
		settings.favoriteCategories = [
			{ id: "c1", name: "Cat 1", path: "cat1.md" },
			{ id: "c2", name: "Cat 2", path: "cat2.md" },
			{ id: "c3", name: "Cat 3", path: "cat3.md" },
			{ id: "c4", name: "Cat 4", path: "cat4.md" },
		];
		const { editor } = createEditorSetup({ language: "zh", settings });

		// Default for > 3 categories is collapsed
		const collapsedPres = editor.presentation();
		const collapsedRows = collapsedPres.snapshot.groups.flatMap((group) => group.rows);
		expect(collapsedRows.some((row) => row.name === "Cat 1")).toBe(false);

		const headerRow = collapsedRows.find(
			(row) => row.name === dictionaryStrings("zh").favoriteCategory,
		);
		const [createBtn, toggleBtn] = headerRow?.controls ?? [];
		if (createBtn?.kind !== "button" || toggleBtn?.kind !== "button")
			throw new Error("Expected create and toggle buttons");
		expect(toggleBtn.label).toBe(dictionaryStrings("zh").expandCategories(4));

		await collapsedPres.invoke({ action: toggleBtn.action, value: undefined });
		const expandedRows = editor.presentation().snapshot.groups.flatMap((group) => group.rows);
		expect(expandedRows.some((row) => row.name === "Cat 1")).toBe(true);
		expect(expandedRows.some((row) => row.name === "Cat 4")).toBe(true);

		const catRow = expandedRows.find((row) => row.name === "Cat 1");
		const deleteBtn = catRow?.controls[1];
		if (deleteBtn?.kind !== "button") throw new Error("Expected delete button");
		expect(deleteBtn.tone).toBe("neutral");

		await collapsedPres.invoke({ action: createBtn.action, value: undefined });
		expect(spies.categoryModalOpens).toEqual([{ kind: "create", select: false }]);
	});
});

describe("favorite words AI settings", () => {
	it("keeps an unset favorite engine independent of dictionary and default engines", () => {
		const settings = structuredClone(DEFAULT_DICTIONARY_SETTINGS);
		settings.ai.configId = "engine";
		settings.favoriteAiConfigId = null;
		const { editor } = createEditorSetup({ settings });
		const select = findRowSelect(
			editor.presentation(),
			dictionaryStrings("en").favoriteAiEngine,
		);
		expect(select.value).toBe("");
		expect(select.options).toEqual([
			{ value: "", label: "Not configured" },
			{ value: "engine", label: "Favorite engine" },
		]);
	});

	it("retains a missing configuration and clears only favoriteAiConfigId", async () => {
		const settings = structuredClone(DEFAULT_DICTIONARY_SETTINGS);
		settings.ai.configId = "engine";
		settings.favoriteAiConfigId = "deleted";
		const { editor } = createEditorSetup({ settings, engines: [] });
		const presentation = editor.presentation();
		const select = findRowSelect(presentation, dictionaryStrings("en").favoriteAiEngine);
		expect(select.value).toBe("deleted");
		expect(select.options).toContainEqual({
			value: "deleted",
			label: "Missing configuration (deleted)",
		});
		expect(select.disabled).toBe(false);
		await presentation.invoke({ action: select.action, value: "" });
		expect(settings.favoriteAiConfigId).toBeNull();
		expect(settings.ai.configId).toBe("engine");
	});
});

describe("local dictionary settings", () => {
	it("shows the desktop location, offline state and relink action in both languages", () => {
		spies.platform.isDesktopApp = true;
		const sample: LocalDictionaryListItem = {
			compiled: {
				engineVersion: "2.0.6",
				entryCount: 1,
				fileCount: 2,
				formatVersion: 2,
				manifestPath: "compiled-v2/manifest.json",
				manifestSha256: "a".repeat(64),
				sourceFingerprint: "b".repeat(64),
				status: "ready",
				totalBytes: 1024,
			},
			compiledSyncStatus: "checking",
			storagePath: "/external/books",
			files: [],
			id: "sample",
			name: "Sample",
			requiresReimport: false,
		};
		const { editor, setLanguage, setLocalDictionaries } = createEditorSetup({
			localDictionaries: [sample],
		});
		const description = (language: Language) => {
			setLanguage(language);
			return editor
				.presentation()
				.snapshot.groups.flatMap((group) => group.rows)
				.find((row) => row.name === "Sample")?.description;
		};
		expect(description("zh")).toContain("/external/books");
		expect(description("zh")).toContain(dictionaryStrings("zh").compiledChecking);
		expect(description("en")).toContain(dictionaryStrings("en").compiledChecking);
		setLocalDictionaries([{ ...sample, compiledSyncStatus: "incomplete" }]);
		expect(description("zh")).toContain(dictionaryStrings("zh").compiledIncomplete);
		expect(description("en")).toContain(dictionaryStrings("en").compiledIncomplete);
		const row = editor
			.presentation()
			.snapshot.groups.flatMap((group) => group.rows)
			.find((item) => item.name === "Sample");
		expect(row?.controls).toContainEqual(expect.objectContaining({ label: "Relink" }));
		expect(row?.controls).toContainEqual(
			expect.objectContaining({ label: dictionaryStrings("en").forget }),
		);
	});

	it("offers rename and delete actions and collapses more than three local dictionaries", async () => {
		const locals: LocalDictionaryListItem[] = [
			{
				files: [{ name: "sample.eudic", size: 1024 }],
				id: "sample",
				name: "Sample dictionary",
				requiresReimport: true,
			},
			{ files: [], id: "d2", name: "Dict 2", requiresReimport: false },
			{ files: [], id: "d3", name: "Dict 3", requiresReimport: false },
			{ files: [], id: "d4", name: "Dict 4", requiresReimport: false },
		];
		const { editor, rename } = createEditorSetup({
			language: "zh",
			localDictionaries: locals,
		});

		const collapsedPres = editor.presentation();
		const collapsedRows = collapsedPres.snapshot.groups.flatMap((group) => group.rows);
		expect(collapsedRows.some((row) => row.name === "Sample dictionary")).toBe(false);
		const headerRow = collapsedRows.find((row) => row.name === dictionaryStrings("zh").local);
		const toggleBtn = headerRow?.controls[0];
		if (toggleBtn?.kind !== "button") throw new Error("Expected toggle button");
		expect(toggleBtn.label).toBe(dictionaryStrings("zh").expandLocalDictionaries(4));

		await collapsedPres.invoke({ action: toggleBtn.action, value: undefined });
		const expandedPres = editor.presentation();
		const row = expandedPres.snapshot.groups
			.flatMap((group) => group.rows)
			.find((item) => item.name === "Sample dictionary");
		expect(row?.description).toContain("sample.eudic");
		const [renameBtn, removeBtn] = row?.controls ?? [];
		if (renameBtn?.kind !== "button" || removeBtn?.kind !== "button")
			throw new Error("Expected rename and delete buttons");
		expect(renameBtn.label).toBe(dictionaryStrings("zh").localRename);
		expect(removeBtn.label).toBe(dictionaryStrings("zh").forget);
		const readyRow = expandedPres.snapshot.groups
			.flatMap((group) => group.rows)
			.find((item) => item.name === "Dict 2");
		expect(readyRow?.controls).toContainEqual(
			expect.objectContaining({ label: dictionaryStrings("zh").localDelete }),
		);

		spies.promptRename.mockResolvedValueOnce("Renamed dictionary");
		await expandedPres.invoke({ action: renameBtn.action, value: undefined });
		expect(rename).toHaveBeenCalledWith("sample", "Renamed dictionary");
	});
});
