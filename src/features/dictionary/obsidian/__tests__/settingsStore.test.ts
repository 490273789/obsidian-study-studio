import type { LocalDictionaryAdministrationState } from "../../domain/types";
import { describe, expect, it, vi } from "vite-plus/test";
import { createFakeWorkbenchHost } from "../../../../core/host/__tests__/fakeWorkbenchHost";
import { DEFAULT_DICTIONARY_SETTINGS } from "../../domain/configuration";
import { LocalDictionaryAdministrationModule } from "../../domain/local-administration";
import { resolveSelectionSourceIds } from "../../domain/lookupAssistantSession";
import { createDictionarySettingsStore } from "../settingsStore";

vi.mock("obsidian", () => ({ normalizePath: (path: string) => path }));
vi.mock("../../domain/dictionary.worker?worker&inline", () => ({ default: class {} }));

describe("dictionary settings writes", () => {
	it("normalizes the updated slice before passing it back to the host", async () => {
		const { host } = createFakeWorkbenchHost("dictionary");
		const settings = createDictionarySettingsStore(host.settings);

		await expect(
			settings.updateDictionarySettings((draft) => {
				draft.history = [" pear ", "pear"];
			}),
		).resolves.toBe(true);

		expect(host.settings.read().dictionary.history).toEqual(["pear"]);
	});

	it("discards a failed mutation and allows a subsequent write", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
		try {
			const { host } = createFakeWorkbenchHost("dictionary");
			const settings = createDictionarySettingsStore(host.settings);

			await expect(
				settings.updateDictionarySettings((draft) => {
					draft.sources = [];
					throw new Error("Invalid catalog change");
				}),
			).resolves.toBe(false);
			await expect(
				settings.updateDictionarySettings((draft) => {
					draft.history.push("pear");
				}),
			).resolves.toBe(true);

			expect(settings.getDictionarySettings()).toMatchObject({
				history: ["pear"],
				sources: DEFAULT_DICTIONARY_SETTINGS.sources,
			});
		} finally {
			consoleError.mockRestore();
		}
	});
});

function sharedVaults() {
	const data = new Map<string, string>();
	const device = {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value);
		},
	};
	function vault() {
		const { host } = createFakeWorkbenchHost("dictionary");
		let preferences: unknown = null;
		const app = {
			loadLocalStorage: () => preferences,
			saveLocalStorage: (_key: string, value: unknown) => {
				preferences = value;
			},
		};
		const open = () => createDictionarySettingsStore(host.settings, { device, app });
		return { host, open };
	}
	return { a: vault(), b: vault(), device };
}

it("shares the device catalog but keeps enablement and mixed source order local to each vault", async () => {
	const { a, b, device } = sharedVaults();

	const first = a.open();
	const second = b.open();
	const id = "sample-12345678";
	await first.updateLocalCatalog(addSample(id));
	expect(second.getDictionarySettings().sources[4]).toMatchObject({ id, enabled: false });
	expect(a.open().getDictionarySettings().sources[0]).toMatchObject({ id, enabled: true });
	expect(JSON.stringify(a.host.settings.read())).not.toContain(id);
	expect(first.lastImportPath()).toBe("/tmp/library");
	await second.updateDictionarySettings((draft) => {
		draft.sources[4]!.enabled = true;
		draft.history = ["word"];
	});
	expect(b.open().getDictionarySettings().sources[4]).toMatchObject({ id, enabled: true });
	expect(second.getDictionarySettings().history).toEqual(["word"]);
	expect(a.open().getDictionarySettings().sources[0]?.id).toBe(id);
	expect(JSON.stringify(b.host.settings.read())).not.toContain("/tmp/library");
	await first.updateLocalCatalog((draft) => {
		draft.localDictionaries[0]!.name = "Renamed";
	});
	expect(second.getDictionarySettings().sources[4]).toMatchObject({
		label: "Renamed",
		enabled: true,
	});
	const addEdition = (draft: LocalDictionaryAdministrationState) => {
		const other = "sample-87654321";
		draft.localDictionaries.push({
			...draft.localDictionaries[0]!,
			id: other,
			directory: other,
			storagePath: "/external",
		});
		draft.sources.push({ kind: "local", id: other, label: "Other", enabled: true });
	};
	const fail = vi.spyOn(device, "setItem").mockImplementationOnce(() => {
		throw new Error("Quota exceeded");
	});
	await expect(first.updateLocalCatalog(addEdition)).rejects.toThrow("Quota exceeded");
	fail.mockRestore();
	expect(second.lastImportPath()).toBe("/tmp/library");
	expect(first.getDictionarySettings().localDictionaries).toHaveLength(1);
	await first.updateLocalCatalog(addEdition);
	expect(second.lastImportPath()).toBe("/external");
	expect(
		second.getDictionarySettings().localDictionaries.map((item) => item.storagePath),
	).toEqual(["/tmp/library", "/external"]);
	expect(second.getDictionarySettings().sources[5]?.enabled).toBe(false);
	await first.updateLocalCatalog((draft) => {
		draft.localDictionaries.shift();
		draft.sources = draft.sources.filter((item) => item.id !== id);
	});
	expect(second.getDictionarySettings().sources.some((item) => item.id === id)).toBe(false);
});

it("keeps online lookup usable without overwriting an unreadable device catalog", async () => {
	const { host } = createFakeWorkbenchHost("dictionary");
	const bad = { getItem: () => "{", setItem: vi.fn() };
	const store = createDictionarySettingsStore(host.settings, {
		device: bad,
		app: { loadLocalStorage: () => null, saveLocalStorage: vi.fn() },
	});
	expect(store.getDictionarySettings().sources).toEqual(DEFAULT_DICTIONARY_SETTINGS.sources);
	expect(await store.updateLocalCatalog(() => undefined)).toBe(false);
	expect(bad.setItem).not.toHaveBeenCalled();
});

it("rejects a failed vault preference save before publishing shared membership", async () => {
	const { host } = createFakeWorkbenchHost("dictionary");
	const device = { getItem: () => null, setItem: vi.fn() };
	const store = createDictionarySettingsStore(host.settings, {
		device,
		app: { loadLocalStorage: () => null, saveLocalStorage: () => undefined },
	});
	expect(
		await store.updateLocalCatalog((draft) => {
			draft.sources.push({
				id: "sample-12345678",
				kind: "local",
				label: "Sample",
				enabled: true,
			});
		}),
	).toBe(false);
	expect(device.setItem).not.toHaveBeenCalled();
});

function addSample(id: string, storagePath = "/tmp/library") {
	return (draft: LocalDictionaryAdministrationState) => {
		draft.localDictionaries.push({
			id,
			name: "Sample",
			directory: id,
			storagePath,
			files: [{ name: "sample.mdx", size: 100 }],
			compiled: {
				engineVersion: "2.0.6",
				entryCount: 1,
				fileCount: 2,
				formatVersion: 2,
				manifestPath: "compiled-v2/manifest.json",
				manifestSha256: "a".repeat(64),
				sourceFingerprint: "b".repeat(64),
				totalBytes: 100,
			},
		});
		draft.sources.unshift({ id, kind: "local", enabled: true, label: "Sample" });
	};
}

it("does not turn a local-only popup selection into online lookups after global removal", async () => {
	const { a, b } = sharedVaults();
	const id = "sample-12345678";
	await a.open().updateLocalCatalog(addSample(id));
	await b.open().updateDictionarySettings((draft) => {
		draft.sources.find((source) => source.id === id)!.enabled = true;
		draft.lookupAssistant.selectedDictionaries = [id];
	});
	expect(JSON.stringify(b.host.settings.read())).not.toContain(id);
	await a.open().updateLocalCatalog((draft) => {
		draft.localDictionaries = [];
		draft.sources = draft.sources.filter((source) => source.id !== id);
	});
	await b.open().updateDictionarySettings((draft) => {
		draft.history = ["word"];
	});
	const { sources, lookupAssistant: prefs } = b.open().getDictionarySettings();
	expect(
		resolveSelectionSourceIds(
			sources,
			prefs.selectedDictionaries,
			prefs.dictionaryOrder,
			prefs.selectionRequired,
		),
	).toEqual([]);
});

it("restores the popup and last successful destination when removal fails at commit", async () => {
	const { a } = sharedVaults();
	const store = a.open();
	const id = "sample-12345678";
	await store.updateLocalCatalog(addSample(id, "/first"));
	await store.updateLocalCatalog(addSample("other-12345678", "/latest"));
	await store.updateDictionarySettings((draft) => {
		draft.lookupAssistant.selectedDictionaries = [id];
		draft.lookupAssistant.dictionaryOrder = [id, "youdao"];
	});
	const before = store.getDictionarySettings();
	const rollback = vi.fn(async () => undefined);
	const admin = new LocalDictionaryAdministrationModule(
		{ ...store, withCatalogLock: async (run) => run() },
		{
			stageImport: vi.fn(),
			cancelActive: vi.fn(),
			stageRemoval: async () => ({
				commit: async () => {
					throw new Error("rename failed");
				},
				rollback,
			}),
		},
	);
	expect(await admin.remove(id)).toMatchObject({ ok: false, error: { code: "storage-failed" } });
	expect(rollback).toHaveBeenCalledOnce();
	expect(a.open().lastImportPath()).toBe("/latest");
	expect(a.open().getDictionarySettings()).toEqual(before);
});

it("keeps a new import enabled when an earlier settings write finishes late", async () => {
	const { a } = sharedVaults();
	const store = a.open();
	await store.updateLocalCatalog(addSample("sample-12345678"));
	let pause!: () => void;
	let resume!: () => void;
	const paused = new Promise<void>((resolve) => {
		pause = resolve;
	});
	const waiting = new Promise<void>((resolve) => {
		resume = resolve;
	});
	const update = a.host.settings.update;
	vi.spyOn(a.host.settings, "update").mockImplementationOnce(async (patch) => {
		await update(patch);
		pause();
		await waiting;
	});
	const saving = store.updateDictionarySettings((draft) => {
		draft.sources.reverse();
	});
	await paused;
	const importing = store.updateLocalCatalog(addSample("new-12345678"));
	resume();
	expect(await Promise.all([saving, importing])).toEqual([true, true]);
	const sources = a.open().getDictionarySettings().sources;
	expect(sources.find((item) => item.id === "new-12345678")?.enabled).toBe(true);
	expect(sources[sources.length - 1]?.id).toBe("sample-12345678");
});

it("preserves surviving order in both lists when another vault forgets a preceding dictionary", async () => {
	const { a, b } = sharedVaults();
	const x = "x-12345678",
		y = "y-12345678";
	await a.open().updateLocalCatalog(addSample(x));
	await a.open().updateLocalCatalog(addSample(y));
	await b.open().updateDictionarySettings((draft) => {
		draft.sources.unshift(...draft.sources.splice(4));
		draft.lookupAssistant.dictionaryOrder = [x, y, "youdao"];
	});
	await a.open().updateLocalCatalog((draft) => {
		draft.localDictionaries = draft.localDictionaries.filter((item) => item.id !== x);
		draft.sources = draft.sources.filter((item) => item.id !== x);
	});
	const { sources, lookupAssistant } = b.open().getDictionarySettings();
	expect(sources.slice(0, 2).map((item) => item.id)).toEqual([y, "youdao"]);
	expect(lookupAssistant.dictionaryOrder).toEqual([y, "youdao"]);
});
