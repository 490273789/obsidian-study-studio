import type { App } from "obsidian";
import type { WorkbenchHost } from "../../../core/host/workbench";
import {
	normalizeDictionarySettings,
	normalizeLocalDictionaries,
	removeLocalLookupIds,
} from "../domain/configuration";
import type {
	DictionarySettings,
	DictionarySettingsStore,
	LocalDictionaryAdministrationState,
	LocalDictionarySettings,
} from "../domain/types";

// Obsidian desktop windows share an origin. App storage adds a vault-specific prefix.
export const DEVICE_CATALOG_KEY = "study-studio.dictionary.catalog.v1";
const PREFERENCES_KEY = "study-studio.dictionary.preferences.v1";

interface LocalStorageScope {
	device: Pick<Storage, "getItem" | "setItem">;
	app: Pick<App, "loadLocalStorage" | "saveLocalStorage">;
}

interface Catalog {
	lastPath: string;
	entries: LocalDictionarySettings[];
}

interface Position {
	id: string;
	index: number;
	enabled?: boolean;
}

interface Preferences {
	sources: Position[];
	selectedDictionaries: Position[];
	dictionaryOrder: Position[];
}

function parseCatalog(raw: string | null): Catalog {
	if (!raw) return { lastPath: "", entries: [] };
	const value = JSON.parse(raw) as Catalog;
	const entries = normalizeLocalDictionaries(value.entries);
	if (
		!Array.isArray(value.entries) ||
		entries.length !== value.entries.length ||
		typeof value.lastPath !== "string"
	)
		throw new Error("Invalid device dictionary catalog");
	for (const [index, entry] of entries.entries()) {
		const saved = value.entries[index]!;
		if (
			!entry.compiled ||
			!saved.storagePath ||
			typeof saved.storagePath !== "string" ||
			entry.id !== saved.id ||
			!/^[a-z\d-]+-[a-f\d]{8}$/.test(entry.id)
		)
			throw new Error("Invalid device dictionary entry");
		entry.storagePath = saved.storagePath;
		if (saved.contentFingerprint && /^[a-f\d]{64}$/.test(saved.contentFingerprint))
			entry.contentFingerprint = saved.contentFingerprint;
	}
	return { lastPath: value.lastPath, entries };
}

function readCatalog(scope?: LocalStorageScope): Catalog | null {
	try {
		return parseCatalog(scope?.device.getItem(DEVICE_CATALOG_KEY) ?? null);
	} catch {
		// Keep the rest of the plugin usable. Never replace a broken catalog with an empty one.
		return null;
	}
}

function savePreferences(app: LocalStorageScope["app"], next: Preferences): boolean {
	app.saveLocalStorage(PREFERENCES_KEY, next);
	// Obsidian swallows localStorage quota errors.
	return JSON.stringify(app.loadLocalStorage(PREFERENCES_KEY)) === JSON.stringify(next);
}

function positions(ids: readonly string[], local: Set<string>): Position[] {
	return ids.flatMap((id, index) => (local.has(id) ? [{ id, index }] : []));
}

function preferences(draft: DictionarySettings): Preferences {
	const local = new Set(draft.localDictionaries.map((item) => item.id));
	return {
		sources: draft.sources.flatMap(({ id, kind, enabled }, index) =>
			kind === "local" ? [{ id, index, enabled }] : [],
		),
		selectedDictionaries: positions(draft.lookupAssistant.selectedDictionaries, local),
		dictionaryOrder: positions(draft.lookupAssistant.dictionaryOrder, local),
	};
}

function compose(
	base: DictionarySettings,
	entries: LocalDictionarySettings[],
	scope?: LocalStorageScope,
): DictionarySettings {
	const saved = scope?.app.loadLocalStorage(PREFERENCES_KEY) as Preferences | null;
	const ids = new Set(entries.map((item) => item.id));
	const list = (key: keyof Preferences) =>
		Array.isArray(saved?.[key])
			? saved[key].filter(
					(item) =>
						item &&
						typeof item.id === "string" &&
						Number.isSafeInteger(item.index) &&
						item.index >= 0,
				)
			: [];
	// Positions count local entries too. A removed predecessor no longer occupies a slot.
	function surviving(key: keyof Preferences) {
		let removed = 0;
		const result: Position[] = [];
		for (const item of list(key)) {
			if (!ids.has(item.id)) {
				removed++;
				continue;
			}
			result.push({ ...item, index: Math.max(0, item.index - removed) });
		}
		return result;
	}
	const sources = base.sources.filter((item) => item.kind !== "local");
	const remaining = new Map(entries.map((item) => [item.id, item]));
	for (const { id, index, enabled } of surviving("sources")) {
		const item = remaining.get(id);
		if (!item) continue;
		sources.splice(index, 0, {
			id,
			enabled: enabled === true,
			kind: "local",
			label: item.name,
		});
		remaining.delete(id);
	}
	for (const { id, name } of remaining.values())
		sources.push({ id, enabled: false, kind: "local", label: name });
	const lookupAssistant = structuredClone(base.lookupAssistant);
	for (const key of ["selectedDictionaries", "dictionaryOrder"] as const) {
		for (const { id, index } of surviving(key)) lookupAssistant[key].splice(index, 0, id);
	}
	if (!lookupAssistant.selectedDictionaries.length && list("selectedDictionaries").length)
		lookupAssistant.selectionRequired = true;
	return { ...base, localDictionaries: entries, sources, lookupAssistant };
}

export function createDictionarySettingsStore(
	settings: WorkbenchHost<"dictionary">["settings"],
	scope?: LocalStorageScope,
) {
	// Both the host settings update and catalog publication write this vault's preferences.
	// Queue only persistence here, never compilation or other vaults' lookups.
	let pending = Promise.resolve();
	function serialize(write: () => boolean | Promise<boolean>): Promise<boolean> {
		const result = pending.then(write);
		pending = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}
	const current = () =>
		compose(settings.read().dictionary, readCatalog(scope)?.entries ?? [], scope);
	return {
		getDictionarySettings: current,
		lastImportPath: () => readCatalog(scope)?.lastPath ?? "",
		withCatalogLock: <T>(operation: () => Promise<T>) =>
			scope ? navigator.locks.request(DEVICE_CATALOG_KEY, operation) : operation(),
		getLocalDictionaryAdministrationState: current,

		// Called under the cross-window lock for the whole stage/publish/rollback transaction.
		updateLocalCatalog(
			mutate: (draft: LocalDictionaryAdministrationState) => void,
			restoreLastPath?: string,
		): Promise<boolean> {
			return serialize(() => {
				if (!scope) return false;
				const catalog = readCatalog(scope);
				if (!catalog) return false;
				const draft = compose(
					structuredClone(settings.read().dictionary),
					structuredClone(catalog.entries),
					scope,
				);
				const previous: unknown = scope.app.loadLocalStorage(PREFERENCES_KEY);
				mutate(draft);
				const added = draft.localDictionaries.find(
					(item) => !catalog.entries.some((old) => old.id === item.id),
				);
				const next: Catalog = {
					lastPath: restoreLastPath ?? added?.storagePath ?? catalog.lastPath,
					entries: draft.localDictionaries,
				};
				const serialized = JSON.stringify(next);
				parseCatalog(serialized);
				if (!savePreferences(scope.app, preferences(draft))) return false;
				try {
					if (JSON.stringify(catalog) !== serialized)
						scope.device.setItem(DEVICE_CATALOG_KEY, serialized);
				} catch (error) {
					scope.app.saveLocalStorage(PREFERENCES_KEY, previous);
					throw error;
				}
				return true;
			});
		},

		updateDictionarySettings(mutate: (draft: DictionarySettings) => void): Promise<boolean> {
			return serialize(async () => {
				try {
					let next: Preferences | undefined;
					await settings.update(({ dictionary }) => {
						const draft = compose(dictionary, readCatalog(scope)?.entries ?? [], scope);
						const before = preferences(draft);
						mutate(draft);
						const after = preferences(draft);
						if (JSON.stringify(before) !== JSON.stringify(after)) next = after;
						const ids = new Set(draft.localDictionaries.map((item) => item.id));
						removeLocalLookupIds(draft.lookupAssistant, ids);
						return {
							dictionary: normalizeDictionarySettings({
								...draft,
								localDictionaries: [],
							}),
						};
					});
					if (next && scope) return savePreferences(scope.app, next);
					return true;
				} catch (error) {
					console.error("Failed to save dictionary settings:", error);
					return false;
				}
			});
		},
	} satisfies DictionarySettingsStore;
}
