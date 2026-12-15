import type { DataAdapter } from "obsidian";
import type {
	CompiledDictionarySettings,
	DictionarySettingsStore,
	LocalDictionaryAdministrationState,
	LocalDictionarySettings,
} from "./types";
import {
	areCompiledSourceFileSizesValid,
	compiledPackageIdentity,
	desktopPackageFiles,
	verifyDesktopPackage,
	CompiledPackageError,
	inspectCompiledPackage,
	isCompiledPackageCompatible,
	type CompiledPackageProgressPhase,
	type CompiledPackageSourceFormat,
	type CompiledPackageStatus,
	type CompiledPackageStorage,
	type LocalDictionaryImportPlan,
	type LocalDictionaryImportTransaction,
	type LocalDictionaryRemoval,
	type LocalDictionaryStagedPackage,
} from "./compiled-package";

export type LocalDictionaryStager = CompiledPackageStorage;

interface LocalDictionaryListFile {
	readonly name: string;
	readonly size: number;
}

export interface LocalDictionaryListItem {
	readonly storagePath?: string;
	readonly files: readonly LocalDictionaryListFile[];
	readonly id: string;
	readonly name: string;
	readonly compiled?: Readonly<CompiledDictionarySettings> & {
		readonly status: "ready";
	};
	readonly requiresReimport: boolean;
	/** Present while settings are checking package availability. */
	readonly compiledSyncStatus?: CompiledPackageStatus | "checking";
}

export type LocalDictionarySnapshot = readonly LocalDictionaryListItem[];

interface LocalDictionaryPackageInspection {
	readonly adapter: Pick<DataAdapter, "stat" | "readBinary">;
	readonly dictionaryRoot: string;
}

interface PackageInspectionEntry {
	readonly identity: string;
	readonly status: CompiledPackageStatus | "checking";
}

interface PackageInspectionListener {
	readonly notify: () => void;
}

export type LocalDictionaryAdministrationFailureCode =
	| "unsupported"
	| "invalid-selection"
	| "not-found"
	| "storage-failed"
	| "persistence-failed"
	| "recovery-incomplete"
	| "cancelled"
	| "unsupported-format"
	| "encrypted"
	| "corrupt"
	| "limit-exceeded";

interface LocalDictionaryAdministrationFailure {
	readonly code: LocalDictionaryAdministrationFailureCode;
	readonly recovery: "complete" | "incomplete";
}

export interface LocalDictionaryImportProgress {
	readonly completedBytes: number;
	readonly fileName: string;
	readonly phase: CompiledPackageProgressPhase;
	readonly totalBytes: number;
}

export type LocalDictionaryImportProgressListener = (
	progress: LocalDictionaryImportProgress,
) => void;

interface LocalDictionaryAdministrationFailureResult {
	readonly error: LocalDictionaryAdministrationFailure;
	readonly ok: false;
	readonly snapshot: LocalDictionarySnapshot;
}

type LocalDictionaryImportResult =
	| {
			readonly imported: LocalDictionarySnapshot;
			readonly reused: LocalDictionarySnapshot;
			readonly ok: true;
			readonly snapshot: LocalDictionarySnapshot;
	  }
	| LocalDictionaryAdministrationFailureResult;

type LocalDictionaryRemoveResult =
	| {
			readonly ok: true;
			readonly removed: LocalDictionaryListItem;
			readonly snapshot: LocalDictionarySnapshot;
	  }
	| LocalDictionaryAdministrationFailureResult;

type LocalDictionaryRenameResult =
	| {
			readonly ok: true;
			readonly snapshot: LocalDictionarySnapshot;
	  }
	| LocalDictionaryAdministrationFailureResult;

interface LocalDictionaryAdministration {
	importFiles(
		files: readonly File[],
		onProgress?: LocalDictionaryImportProgressListener,
		signal?: AbortSignal,
		storagePath?: string,
	): Promise<LocalDictionaryImportResult>;
	list(): LocalDictionarySnapshot;
	remove(dictionaryId: string, mode?: "forget" | "delete"): Promise<LocalDictionaryRemoveResult>;
	rename(dictionaryId: string, name: string): Promise<LocalDictionaryRenameResult>;
}

interface LocalDictionaryCandidate {
	readonly files: readonly File[];
	readonly format: CompiledPackageSourceFormat;
	readonly name: string;
}

interface LocalDictionarySourceFile {
	readonly directory: string;
	readonly file: File;
	readonly lowerName: string;
	readonly name: string;
}

interface LocalDictionaryDirectoryIndex {
	mdxCount: number;
	readonly resourcesByBase: Map<string, LocalDictionarySourceFile[]>;
	readonly scripts: LocalDictionarySourceFile[];
	readonly scriptsByBase: Map<string, LocalDictionarySourceFile[]>;
	readonly stylesheets: LocalDictionarySourceFile[];
	readonly stylesheetsByBase: Map<string, LocalDictionarySourceFile[]>;
}

const MAX_ID_ATTEMPTS = 8;

function safeFileName(value: string): boolean {
	return /^[^/\\]+\.(?:eudic|mdx|(?:\d+\.)?mdd|css|js)$/i.test(value);
}

function dictionaryBase(name: string): string {
	return name.replace(/\.(?:eudic|mdx)$/i, "");
}

function compareFileNames(left: string, right: string): number {
	const leftName = left.normalize("NFKC");
	const rightName = right.normalize("NFKC");
	return leftName < rightName ? -1 : Number(leftName > rightName);
}

function normalizedDictionaryBase(name: string): string {
	return dictionaryBase(name).normalize("NFKC").toLowerCase();
}

function insensitiveFileBase(value: string): string {
	return value.toUpperCase().toLowerCase();
}

function addIndexedFile(
	index: Map<string, LocalDictionarySourceFile[]>,
	base: string,
	file: LocalDictionarySourceFile,
): void {
	const key = insensitiveFileBase(base);
	const indexed = index.get(key) ?? [];
	indexed.push(file);
	index.set(key, indexed);
}

function createDirectoryIndex(): LocalDictionaryDirectoryIndex {
	return {
		mdxCount: 0,
		resourcesByBase: new Map(),
		scripts: [],
		scriptsByBase: new Map(),
		stylesheets: [],
		stylesheetsByBase: new Map(),
	};
}

function isNestedAlternative(
	source: LocalDictionarySourceFile,
	mdxDirectoriesByBase: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
	const directories = mdxDirectoriesByBase.get(normalizedDictionaryBase(source.name));
	if (!directories || source.directory === "") return false;
	let parentEnd = source.directory.lastIndexOf("/");
	while (parentEnd >= 0) {
		const parent = source.directory.slice(0, parentEnd);
		if (directories.has(parent)) return true;
		parentEnd = parent.lastIndexOf("/");
	}
	return directories.has("");
}

function resourceVolume(name: string, pattern: RegExp): number {
	const suffix = pattern.exec(name)?.[1];
	return suffix === undefined ? 0 : Number.parseInt(suffix, 10) + 1;
}

function matchingCompanionFiles(
	companions: readonly LocalDictionarySourceFile[],
	exactCandidates: readonly LocalDictionarySourceFile[],
	mdxCount: number,
	pattern: RegExp,
): File[] {
	const exact = exactCandidates.filter((candidate) => pattern.test(candidate.name));
	const selected =
		exact.length > 0 ? exact : companions.length === 1 && mdxCount === 1 ? companions : [];
	return selected.map((candidate) => candidate.file);
}

export function groupDictionaryFiles(files: readonly File[]): LocalDictionaryCandidate[] {
	const usable = files.flatMap((file): LocalDictionarySourceFile[] => {
		const name = file.name;
		if (!safeFileName(name)) return [];
		const relativePath = (file.webkitRelativePath ?? "").replaceAll("\\", "/");
		const parts = relativePath ? relativePath.split("/").filter(Boolean) : [];
		if (parts.some((part) => part === "." || part === "..")) return [];
		return [
			{
				directory: parts.slice(0, -1).join("/"),
				file,
				lowerName: name.toLowerCase(),
				name,
			},
		];
	});
	const indexesByDirectory = new Map<string, LocalDictionaryDirectoryIndex>();
	const mdxFiles: LocalDictionarySourceFile[] = [];
	const mdxDirectoriesByBase = new Map<string, Set<string>>();
	for (const source of usable) {
		const directoryIndex = indexesByDirectory.get(source.directory) ?? createDirectoryIndex();
		indexesByDirectory.set(source.directory, directoryIndex);
		if (source.lowerName.endsWith(".mdx")) {
			mdxFiles.push(source);
			directoryIndex.mdxCount += 1;
			const base = normalizedDictionaryBase(source.name);
			const directories = mdxDirectoriesByBase.get(base) ?? new Set<string>();
			directories.add(source.directory);
			mdxDirectoriesByBase.set(base, directories);
			continue;
		}
		if (source.lowerName.endsWith(".mdd")) {
			const resourceBase = source.name.slice(0, -4);
			addIndexedFile(directoryIndex.resourcesByBase, resourceBase, source);
			const numberedVolume = /^(.*)\.(\d+)$/.exec(resourceBase);
			if (numberedVolume?.[1] !== undefined) {
				addIndexedFile(directoryIndex.resourcesByBase, numberedVolume[1], source);
			}
			continue;
		}
		if (source.lowerName.endsWith(".css")) {
			directoryIndex.stylesheets.push(source);
			addIndexedFile(directoryIndex.stylesheetsByBase, source.name.slice(0, -4), source);
			continue;
		}
		if (source.lowerName.endsWith(".js")) {
			directoryIndex.scripts.push(source);
			addIndexedFile(directoryIndex.scriptsByBase, source.name.slice(0, -3), source);
		}
	}
	const groups = mdxFiles
		.filter((source) => !isNestedAlternative(source, mdxDirectoriesByBase))
		.map(({ directory, file: mdx, name: sourceName }): LocalDictionaryCandidate => {
			const name = dictionaryBase(sourceName);
			const directoryIndex = indexesByDirectory.get(directory) ?? createDirectoryIndex();
			const fileBase = insensitiveFileBase(name);
			const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			const resourcePattern = new RegExp(`^${escaped}(?:\\.(\\d+))?\\.mdd$`, "i");
			const stylesheetPattern = new RegExp(`^${escaped}\\.css$`, "i");
			const javascriptPattern = new RegExp(`^${escaped}\\.js$`, "i");
			const resources = (directoryIndex.resourcesByBase.get(fileBase) ?? []).filter(
				(candidate) => resourcePattern.test(candidate.name),
			);
			// oxlint-disable-next-line unicorn/no-array-sort -- resources is a new ES2022-compatible array.
			resources.sort(
				(left, right) =>
					resourceVolume(left.name, resourcePattern) -
						resourceVolume(right.name, resourcePattern) ||
					compareFileNames(left.name, right.name),
			);
			return {
				files: [
					mdx,
					...resources.map((candidate) => candidate.file),
					...matchingCompanionFiles(
						directoryIndex.stylesheets,
						directoryIndex.stylesheetsByBase.get(fileBase) ?? [],
						directoryIndex.mdxCount,
						stylesheetPattern,
					),
					...matchingCompanionFiles(
						directoryIndex.scripts,
						directoryIndex.scriptsByBase.get(fileBase) ?? [],
						directoryIndex.mdxCount,
						javascriptPattern,
					),
				],
				format: "mdict",
				name,
			};
		});
	groups.push(
		...usable
			.filter(({ lowerName }) => lowerName.endsWith(".eudic"))
			.map(({ file, name }): LocalDictionaryCandidate => ({
				files: [file],
				format: "eudic",
				name: dictionaryBase(name),
			})),
	);
	return groups;
}

function validCandidates(candidates: readonly LocalDictionaryCandidate[]): boolean {
	return (
		candidates.length > 0 &&
		candidates.every((candidate) =>
			areCompiledSourceFileSizesValid(candidate.files, candidate.format),
		)
	);
}

function dictionarySlug(name: string): string {
	return (
		name
			.normalize("NFKD")
			.replace(/[^a-z\d]+/gi, "-")
			.replace(/^-+|-+$/g, "")
			.toLowerCase()
			.slice(0, 48) || "dictionary"
	);
}

function allocateDictionaryId(name: string, reserved: Set<string>): string | null {
	const slug = dictionarySlug(name);
	for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
		const id = `${slug}-${crypto.randomUUID().slice(0, 8)}`;
		if (reserved.has(id)) continue;
		reserved.add(id);
		return id;
	}
	return null;
}

function createImportPlans(
	candidates: readonly LocalDictionaryCandidate[],
	existingIds: readonly string[],
): LocalDictionaryImportPlan[] | null {
	const reserved = new Set(existingIds);
	const imports: LocalDictionaryImportPlan[] = [];
	for (const candidate of candidates) {
		const id = allocateDictionaryId(candidate.name, reserved);
		if (!id) return null;
		imports.push({ files: candidate.files, format: candidate.format, id });
	}
	return imports;
}

function toListItem(dictionary: Readonly<LocalDictionarySettings>): LocalDictionaryListItem {
	const requiresReimport = !isCompiledPackageCompatible(dictionary.compiled);
	const item: LocalDictionaryListItem = {
		...(dictionary.storagePath ? { storagePath: dictionary.storagePath } : {}),
		files: dictionary.files.map((file) => ({ name: file.name, size: file.size })),
		id: dictionary.id,
		name: dictionary.name,
		requiresReimport,
	};
	return dictionary.compiled
		? {
				...item,
				compiled: {
					...dictionary.compiled,
					status: "ready",
				},
			}
		: item;
}

function toSnapshot(
	dictionaries: readonly Readonly<LocalDictionarySettings>[],
): LocalDictionarySnapshot {
	return dictionaries.map(toListItem);
}

function copySnapshot(snapshot: LocalDictionarySnapshot): LocalDictionarySnapshot {
	return snapshot.map((dictionary) => ({
		...dictionary,
		...(dictionary.compiled ? { compiled: { ...dictionary.compiled } } : {}),
		files: dictionary.files.map((file) => ({ ...file })),
	}));
}

function failure(
	code: LocalDictionaryAdministrationFailureCode,
	recovery: "complete" | "incomplete" = "complete",
): LocalDictionaryAdministrationFailure {
	return { code, recovery };
}

function storageFailure(error: unknown): LocalDictionaryAdministrationFailure {
	if (!(error instanceof CompiledPackageError)) return failure("storage-failed");
	if (error.code === "recovery-incomplete") return failure("recovery-incomplete", "incomplete");
	if (error.code === "collision") return failure("storage-failed");
	if (error.code === "incompatible") return failure("corrupt");
	return failure(error.code);
}

interface CatalogStage {
	commit(): Promise<void>;
	rollback(): Promise<void>;
}

type CatalogMutation = (catalog: LocalDictionaryAdministrationState) => void;
type CatalogChange =
	| {
			readonly type: "import";
			readonly dictionaries: readonly LocalDictionarySettings[];
			readonly reusedIds: ReadonlySet<string>;
	  }
	| { readonly type: "remove"; readonly dictionaryId: string };

async function persistCatalog(
	settings: DictionarySettingsStore,
	mutate: CatalogMutation,
	restoreLastPath?: string,
): Promise<boolean> {
	try {
		return await (settings.updateLocalCatalog?.(mutate, restoreLastPath) ??
			settings.updateDictionarySettings(mutate));
	} catch {
		return false;
	}
}

function removeCatalogMember<Item extends { id: string } | string>(items: Item[], id: string) {
	const key = (item: Item | undefined) => (typeof item === "string" ? item : item?.id);
	const index = items.findIndex((item) => key(item) === id);
	if (index === -1) return (_current: Item[]) => undefined;
	const previousId = key(items[index - 1]);
	const nextId = key(items[index + 1]);
	const [removed] = items.splice(index, 1);
	return (current: Item[]): void => {
		if (!removed || current.some((item) => key(item) === id)) return;
		const next = current.findIndex((item) => key(item) === nextId);
		const previous = current.findIndex((item) => key(item) === previousId);
		const insertionIndex = next >= 0 ? next : previous >= 0 ? previous + 1 : current.length;
		current.splice(insertionIndex, 0, removed);
	};
}

function applyCatalogChange(
	catalog: LocalDictionaryAdministrationState,
	change: CatalogChange,
): CatalogMutation {
	if (change.type === "import") {
		const ids = new Set(change.dictionaries.map(({ id }) => id));
		if (
			catalog.localDictionaries.some(({ id }) => ids.has(id)) ||
			catalog.sources.some(({ id }) => ids.has(id))
		) {
			throw new Error("Dictionary membership changed while staging an import.");
		}
		const enabled = catalog.sources.filter(
			(source) => change.reusedIds.has(source.id) && !source.enabled,
		);
		for (const source of enabled) source.enabled = true;
		for (const dictionary of change.dictionaries) {
			catalog.localDictionaries.push(structuredClone(dictionary));
			catalog.sources.push({
				enabled: true,
				id: dictionary.id,
				kind: "local",
				label: dictionary.name,
			});
		}
		return (current) => {
			for (const source of current.sources)
				if (enabled.some((item) => item.id === source.id)) source.enabled = false;
			current.localDictionaries = current.localDictionaries.filter(({ id }) => !ids.has(id));
			current.sources = current.sources.filter(({ id }) => !ids.has(id));
		};
	}

	const { dictionaryId } = change;
	if (!catalog.localDictionaries.some(({ id }) => id === dictionaryId)) {
		throw new Error("Dictionary membership changed while staging a removal.");
	}
	const restoreDictionary = removeCatalogMember(catalog.localDictionaries, dictionaryId);
	const restoreSource = removeCatalogMember(catalog.sources, dictionaryId);
	const restoreSelection = removeCatalogMember(
		catalog.lookupAssistant?.selectedDictionaries ?? [],
		dictionaryId,
	);
	const restoreOrder = removeCatalogMember(
		catalog.lookupAssistant?.dictionaryOrder ?? [],
		dictionaryId,
	);
	return (current) => {
		if (current.lookupAssistant) {
			restoreSelection(current.lookupAssistant.selectedDictionaries);
			restoreOrder(current.lookupAssistant.dictionaryOrder);
		}
		restoreDictionary(current.localDictionaries);
		restoreSource(current.sources);
	};
}

/**
 * Persists the membership change before finalizing staged files.
 * Compensation applies only its inverse to the latest settings, preserving other source edits.
 */
async function commitCatalogTransaction(
	settings: DictionarySettingsStore,
	change: CatalogChange,
	stage: CatalogStage,
): Promise<LocalDictionaryAdministrationFailure | null> {
	const previousPath = settings.lastImportPath?.();
	let restore: CatalogMutation = () => undefined;
	if (
		!(await persistCatalog(settings, (catalog) => {
			restore = applyCatalogChange(catalog, change);
		}))
	) {
		try {
			await stage.rollback();
		} catch {
			return failure("recovery-incomplete", "incomplete");
		}
		return failure("persistence-failed");
	}

	try {
		await stage.commit();
	} catch {
		try {
			await stage.rollback();
		} catch {
			return failure("recovery-incomplete", "incomplete");
		}
		return (await persistCatalog(settings, restore, previousPath))
			? failure("storage-failed")
			: failure("recovery-incomplete", "incomplete");
	}

	return null;
}

function importedMembers(
	candidates: readonly LocalDictionaryCandidate[],
	imports: readonly LocalDictionaryImportPlan[],
	packages: readonly LocalDictionaryStagedPackage[],
	storagePath?: string,
): LocalDictionarySettings[] | null {
	if (imports.length !== candidates.length || packages.length !== imports.length) return null;
	const packagesById = new Map(packages.map((item) => [item.id, item]));
	if (packagesById.size !== packages.length) return null;
	return imports.flatMap((item, index): LocalDictionarySettings[] => {
		const candidate = candidates[index];
		const packageItem = packagesById.get(item.id);
		if (!candidate || !packageItem || packageItem.reusedId) return [];
		return [
			{
				compiled: structuredClone(packageItem.compiled),
				...(packageItem.contentFingerprint
					? { contentFingerprint: packageItem.contentFingerprint }
					: {}),
				...(storagePath ? { storagePath } : {}),
				directory: item.id,
				files: candidate.files.map((file) => ({ name: file.name, size: file.size })),
				id: item.id,
				name: candidate.name,
			},
		];
	});
}

export class LocalDictionaryAdministrationModule implements LocalDictionaryAdministration {
	private degraded = false;
	private readonly lifetime = new AbortController();
	private queue: Promise<void> = Promise.resolve();
	private snapshot: LocalDictionarySnapshot;
	private readonly packageListeners = new Set<PackageInspectionListener>();
	private readonly packageStatus = new Map<string, PackageInspectionEntry>();

	constructor(
		private readonly settings: DictionarySettingsStore,
		private readonly storage: LocalDictionaryStager,
		private readonly invalidateRuntimeCache: () => void = () => undefined,
		private readonly packageInspection?: LocalDictionaryPackageInspection,
	) {
		this.snapshot = toSnapshot(
			settings.getLocalDictionaryAdministrationState().localDictionaries,
		);
	}

	list(): LocalDictionarySnapshot {
		return copySnapshot(
			this.snapshot.map((dictionary) => {
				const status = this.packageListeners.size
					? this.packageStatus.get(dictionary.id)?.status
					: undefined;
				return status ? { ...dictionary, compiledSyncStatus: status } : dictionary;
			}),
		);
	}

	/** A settings-surface lease; each fresh opening rechecks disk availability. */
	watchCompiledPackages(listener: () => void): () => void {
		const first = this.packageListeners.size === 0;
		const lease: PackageInspectionListener = { notify: listener };
		this.packageListeners.add(lease);
		if (first) {
			this.reconcilePackageInspections(true);
			void this.refreshCatalog();
		}
		return () => {
			if (!this.packageListeners.delete(lease)) return;
			if (this.packageListeners.size === 0) {
				// A pending adapter read may settle after the settings surface closes.
				this.packageStatus.clear();
			}
		};
	}

	/** Apply externally committed catalog changes after any in-flight catalog transaction. */
	refreshCatalog(): Promise<void> {
		return this.enqueue(async () => {
			this.replaceSnapshot(
				toSnapshot(this.settings.getLocalDictionaryAdministrationState().localDictionaries),
			);
		});
	}

	importFiles(
		files: readonly File[],
		onProgress?: LocalDictionaryImportProgressListener,
		signal?: AbortSignal,
		storagePath?: string,
	): Promise<LocalDictionaryImportResult> {
		return this.write(async () =>
			this.importNow(
				files,
				onProgress,
				signal ? AbortSignal.any([this.lifetime.signal, signal]) : this.lifetime.signal,
				storagePath,
			),
		);
	}

	remove(
		dictionaryId: string,
		mode: "forget" | "delete" = "delete",
	): Promise<LocalDictionaryRemoveResult> {
		return this.write(async () => this.removeNow(dictionaryId, mode));
	}

	rename(dictionaryId: string, name: string): Promise<LocalDictionaryRenameResult> {
		return this.write(async () => this.renameNow(dictionaryId, name));
	}

	relink(id: string, storagePath: string): Promise<boolean> {
		return this.write(async () => {
			const item = this.settings
				.getLocalDictionaryAdministrationState()
				.localDictionaries.find((entry) => entry.id === id);
			if (!item?.storagePath || this.degraded) return false;
			await verifyDesktopPackage(item, storagePath);
			const saved = await persistCatalog(this.settings, (draft) => {
				const found = draft.localDictionaries.find((entry) => entry.id === id);
				if (!found) throw new Error("Missing dictionary");
				found.storagePath = storagePath;
			});
			if (saved) {
				this.packageStatus.delete(id);
				this.commitSnapshot();
				this.reconcilePackageInspections();
			}
			return saved;
		});
	}

	private write<T>(operation: () => Promise<T>): Promise<T> {
		return this.enqueue(() => {
			const run = async () => {
				this.lifetime.signal.throwIfAborted();
				return operation();
			};
			return this.settings.withCatalogLock?.(run) ?? run();
		});
	}

	cancelActiveOperations(): void {
		this.lifetime.abort();
		this.storage.cancelActive();
		this.packageStatus.clear();
		this.packageListeners.clear();
	}

	private notifyPackageListeners(): void {
		for (const listener of this.packageListeners) {
			try {
				listener.notify();
			} catch {
				// A settings refresh cannot undo an already committed catalog transaction.
			}
		}
	}

	private reconcilePackageInspections(force = false, notify = true): void {
		if (this.packageListeners.size === 0) return;
		const eligible = new Set<string>();
		let changed = false;
		for (const dictionary of this.snapshot) {
			if (!dictionary.compiled || dictionary.requiresReimport) continue;
			eligible.add(dictionary.id);
			const location = dictionary.storagePath
				? {
						adapter: desktopPackageFiles(dictionary.storagePath, dictionary.id),
						dictionaryRoot: dictionary.id,
					}
				: this.packageInspection
					? {
							adapter: this.packageInspection.adapter,
							dictionaryRoot: `${this.packageInspection.dictionaryRoot}/${dictionary.id}`,
						}
					: null;
			if (!location) continue;
			const identity = compiledPackageIdentity(dictionary);
			if (!force && this.packageStatus.get(dictionary.id)?.identity === identity) continue;
			const entry: PackageInspectionEntry = { identity, status: "checking" };
			this.packageStatus.set(dictionary.id, entry);
			changed = true;
			void inspectCompiledPackage({
				...location,
				expected: dictionary.compiled,
			})
				.then((status) => this.completePackageInspection(dictionary.id, entry, status))
				.catch(() => this.completePackageInspection(dictionary.id, entry, "corrupt"));
		}
		for (const id of this.packageStatus.keys()) {
			if (eligible.has(id)) continue;
			this.packageStatus.delete(id);
			changed = true;
		}
		if (changed && notify) this.notifyPackageListeners();
	}

	private completePackageInspection(
		id: string,
		entry: PackageInspectionEntry,
		status: CompiledPackageStatus,
	): void {
		if (this.packageListeners.size === 0 || this.packageStatus.get(id) !== entry) return;
		this.packageStatus.set(id, { ...entry, status });
		this.notifyPackageListeners();
	}

	private replaceSnapshot(next: LocalDictionarySnapshot): void {
		if (JSON.stringify(this.snapshot) === JSON.stringify(next)) return;
		this.snapshot = next;
		this.reconcilePackageInspections(false, false);
		this.notifyPackageListeners();
	}

	private enqueue<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.queue.then(operation, operation);
		this.queue = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	private failure(
		code: LocalDictionaryAdministrationFailureCode,
		recovery: "complete" | "incomplete" = "complete",
	): LocalDictionaryAdministrationFailureResult {
		return { error: failure(code, recovery), ok: false, snapshot: this.list() };
	}

	private storageFailureResult(error: unknown): LocalDictionaryAdministrationFailureResult {
		const result = storageFailure(error);
		if (result.recovery === "incomplete") this.enterDegraded();
		return { error: result, ok: false, snapshot: this.list() };
	}

	private enterDegraded(): void {
		this.degraded = true;
	}

	private invalidateCache(): void {
		try {
			this.invalidateRuntimeCache();
		} catch {
			// Cache invalidation is an idempotent, non-throwing internal adapter by contract.
		}
	}

	private commitSnapshot(): LocalDictionarySnapshot {
		this.replaceSnapshot(
			toSnapshot(this.settings.getLocalDictionaryAdministrationState().localDictionaries),
		);
		this.invalidateCache();
		return this.list();
	}

	private async importNow(
		files: readonly File[],
		onProgress?: LocalDictionaryImportProgressListener,
		signal?: AbortSignal,
		storagePath?: string,
	): Promise<LocalDictionaryImportResult> {
		if (this.degraded) return this.failure("recovery-incomplete", "incomplete");
		if (files.length === 0) return this.failure("invalid-selection");
		const candidates = groupDictionaryFiles(files);
		if (!validCandidates(candidates)) return this.failure("invalid-selection");
		const before = this.settings.getLocalDictionaryAdministrationState();

		let imports: LocalDictionaryImportPlan[] | null = null;
		let transaction: LocalDictionaryImportTransaction | null = null;
		for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
			imports = createImportPlans(
				candidates,
				before.localDictionaries.map((dictionary) => dictionary.id),
			);
			if (!imports) return this.failure("storage-failed");
			try {
				// oxlint-disable-next-line no-await-in-loop -- a collision requires fresh stable IDs.
				transaction = await this.storage.stageImport(
					imports,
					onProgress,
					signal,
					storagePath ? { storagePath, installed: before.localDictionaries } : undefined,
				);
				break;
			} catch (error) {
				if (error instanceof CompiledPackageError && error.code === "collision") continue;
				return this.storageFailureResult(error);
			}
		}
		if (!imports || !transaction) return this.failure("storage-failed");

		const imported = importedMembers(candidates, imports, transaction.packages, storagePath);
		const reused = transaction.packages.flatMap((item) =>
			item.reusedId ? [item.reusedId] : [],
		);
		const reusedIds = new Set(reused);
		const known = new Set(
			[...before.localDictionaries, ...(imported ?? [])].map((item) => item.id),
		);
		if (
			!imported ||
			imported.length + reused.length !== candidates.length ||
			reused.some((id) => !known.has(id))
		) {
			try {
				await transaction.rollback();
			} catch {
				this.enterDegraded();
				return this.failure("recovery-incomplete", "incomplete");
			}
			return this.failure("storage-failed");
		}

		const transactionError = await commitCatalogTransaction(
			this.settings,
			{ type: "import", dictionaries: imported, reusedIds },
			transaction,
		);
		if (transactionError) {
			if (transactionError.recovery === "incomplete") this.enterDegraded();
			return { error: transactionError, ok: false, snapshot: this.list() };
		}

		const snapshot = this.commitSnapshot();
		const importedIds = new Set(imported.map((dictionary) => dictionary.id));
		return {
			imported: snapshot.filter((dictionary) => importedIds.has(dictionary.id)),
			reused: snapshot.filter((item) => reusedIds.has(item.id)),
			ok: true,
			snapshot,
		};
	}

	private async removeNow(
		dictionaryId: string,
		mode: "forget" | "delete",
	): Promise<LocalDictionaryRemoveResult> {
		if (this.degraded) return this.failure("recovery-incomplete", "incomplete");
		const before = this.settings.getLocalDictionaryAdministrationState();
		const dictionary = before.localDictionaries.find(
			(candidate) => candidate.id === dictionaryId,
		);
		if (!dictionary) return this.failure("not-found");

		let removal: LocalDictionaryRemoval;
		try {
			removal =
				mode === "forget"
					? { commit: async () => undefined, rollback: async () => undefined }
					: await this.storage.stageRemoval(dictionaryId, dictionary);
		} catch (error) {
			return this.storageFailureResult(error);
		}

		const transactionError = await commitCatalogTransaction(
			this.settings,
			{ type: "remove", dictionaryId },
			removal,
		);
		if (transactionError) {
			if (transactionError.recovery === "incomplete") this.enterDegraded();
			return { error: transactionError, ok: false, snapshot: this.list() };
		}

		const snapshot = this.commitSnapshot();
		return { ok: true, removed: toListItem(dictionary), snapshot };
	}

	private async renameNow(
		dictionaryId: string,
		name: string,
	): Promise<LocalDictionaryRenameResult> {
		if (this.degraded) return this.failure("recovery-incomplete", "incomplete");
		const nextName = name.trim().slice(0, 120);
		if (!nextName) return this.failure("invalid-selection");
		const current = this.settings
			.getLocalDictionaryAdministrationState()
			.localDictionaries.find((dictionary) => dictionary.id === dictionaryId);
		if (!current) return this.failure("not-found");
		if (current.name === nextName) return { ok: true, snapshot: this.list() };

		const saved = await persistCatalog(this.settings, (draft) => {
			const dictionary = draft.localDictionaries.find((item) => item.id === dictionaryId);
			if (dictionary) dictionary.name = nextName;
			const source = draft.sources.find(
				(item) => item.id === dictionaryId && item.kind === "local",
			);
			if (source) source.label = nextName;
		});
		if (!saved) return this.failure("persistence-failed");
		return { ok: true, snapshot: this.commitSnapshot() };
	}
}
