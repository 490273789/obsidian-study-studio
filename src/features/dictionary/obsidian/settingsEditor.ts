import { Notice, Platform } from "obsidian";
import type { AiEngineConfig, AiService } from "../../../core/ai";
import type { DictionaryRuntime } from "../domain/dictionaryRuntime";
import type {
	LocalDictionaryAdministrationFailureCode,
	LocalDictionaryListItem,
} from "../domain/local-administration";
import type {
	DictionaryFavoriteOpenMode,
	DictionarySettings,
	DictionarySourceKind,
	YoudaoAccessMode,
} from "../domain/types";
import { dictionaryStrings, type DictionaryStrings } from "../strings/dictionary";
import type { Language } from "../../../core/shared/types";
import {
	defineSettings,
	settingsKey,
	type SettingsGroupBuilder,
	type SettingsPresentation,
} from "../../../core/settings/presentation";
import { groupDictionaryFiles } from "../domain/local-administration";
import { pickLocalDictionaryFiles, pickDictionaryDestination } from "./localDictionaryFilePicker";
import {
	confirmLocalDictionaryDeletion,
	promptLocalDictionaryName,
	promptDictionaryDestination,
} from "./modals";
import { FavoriteCategoryModal, confirmFavoriteCategoryDelete } from "./favoriteCategoryModal";

function dictionaryImportErrorMessage(
	code: LocalDictionaryAdministrationFailureCode,
	strings: DictionaryStrings,
): string {
	switch (code) {
		case "encrypted":
			return strings.compiledErrorEncrypted;
		case "unsupported-format":
		case "unsupported":
			return strings.compiledErrorUnsupported;
		case "corrupt":
			return strings.compiledErrorCorrupt;
		case "limit-exceeded":
			return strings.compiledErrorLimit;
		case "storage-failed":
			return strings.compiledErrorStorage;
		case "cancelled":
			return strings.portableCancelled;
		default:
			return strings.importFailed;
	}
}

/** Compiled-v2 byte sizes, matching the source tool's KiB/MiB reporting. */
function formatDictionaryBytes(bytes: number): string {
	if (bytes < 1_048_576) return `${Math.max(1, Math.round(bytes / 1_024))} KiB`;
	return `${(bytes / 1_048_576).toFixed(bytes < 10 * 1_048_576 ? 1 : 0)} MiB`;
}

function sourceKindLabel(kind: DictionarySourceKind, t: DictionaryStrings): string {
	if (kind === "local") return t.local;
	if (kind === "ai") return t.ai;
	return t.sourceOnline;
}

/** Compiled status line for one catalog entry, preferring a probe result. */
function localDictionaryStatusText(local: LocalDictionaryListItem, t: DictionaryStrings): string {
	const status = local.compiledSyncStatus;
	if (status === "checking") return t.compiledChecking;
	if (status === "incomplete" || status === "missing") return t.compiledIncomplete;
	if (status === "incompatible") return t.compiledReimportRequired;
	if (status === "corrupt") return t.compiledCorrupt;
	const compiled = local.compiled;
	if (compiled && !local.requiresReimport) {
		return t.compiledReady(
			compiled.entryCount,
			formatDictionaryBytes(compiled.totalBytes),
			compiled.engineVersion,
		);
	}
	return t.compiledReimportRequired;
}

/**
 * Obsidian adapter for the dictionary settings page.
 *
 * It holds no settings draft: the committed `DictionarySettingsStore` stays the
 * authority and every control commits through `DictionaryRuntime.updateSettings`.
 * The editor only tracks in-flight settings activity and section collapse state;
 * the local catalog owns desktop package availability.
 */
export class DictionarySettingsEditor {
	private deleting = false;
	private importing = false;
	private saving = false;
	private testing = false;
	private favoriteCategoriesCollapsed: boolean | null = null;
	private localDictionariesCollapsed: boolean | null = null;
	private unsubscribeRuntime: (() => void) | null = null;
	private unsubscribeAi: (() => void) | null = null;
	private unsubscribePackages: (() => void) | null = null;

	constructor(
		private readonly runtime: DictionaryRuntime,
		private readonly ai: AiService,
		private readonly language: () => Language,
		private readonly refresh: () => void,
	) {}

	activate(): void {
		this.unsubscribeRuntime ??= this.runtime.query.subscribe(this.refresh);
		this.unsubscribeAi ??= this.ai.subscribe(this.refresh);
		if (Platform.isDesktopApp) {
			this.unsubscribePackages ??= this.runtime.administration.watchCompiledPackages(
				this.refresh,
			);
		}
	}

	hide(): void {
		this.unsubscribeRuntime?.();
		this.unsubscribeRuntime = null;
		this.unsubscribeAi?.();
		this.unsubscribeAi = null;
		this.unsubscribePackages?.();
		this.unsubscribePackages = null;
	}

	presentation(): SettingsPresentation {
		const t = dictionaryStrings(this.language());
		const settings = this.runtime.settings.getDictionarySettings();
		const localDictionaries = this.runtime.administration.list();
		const saving = this.saving || this.deleting;
		const busy = saving || this.testing || this.importing;
		const aiConfigs = this.ai
			.getSnapshot()
			.settings.engines.filter((engine) => engine.kind === "llm");

		return defineSettings("dictionary", (page) => {
			page.group("general", t.settingsHeading, (group) =>
				this.buildGeneralGroup(group, settings, saving, t),
			);
			page.group("favorites", t.favoritesHeading, (group) =>
				this.buildFavoritesGroup(group, settings, aiConfigs, saving, busy, t),
			);
			page.group("sources", t.sourcesHeading, (group) =>
				this.buildSourcesGroup(group, settings, aiConfigs, saving, busy, t),
			);
			if (Platform.isDesktopApp)
				page.group("local", t.localHeading, (group) =>
					this.buildLocalGroup(group, localDictionaries, busy, t),
				);
		});
	}

	private buildGeneralGroup(
		group: SettingsGroupBuilder,
		settings: DictionarySettings,
		saving: boolean,
		t: DictionaryStrings,
	): void {
		group.toggle(
			"enabled",
			{ name: t.settingName, description: t.description },
			{
				value: settings.enabled,
				disabled: saving,
				onChange: (enabled) =>
					this.patch((draft) => {
						draft.enabled = enabled;
					}),
			},
		);
		group.select(
			"favorite-open-mode",
			{ name: t.favoriteOpenMode, description: t.favoriteOpenModeDescription },
			{
				value: settings.favoriteOpenMode,
				disabled: saving,
				options: [
					{ value: "modal", label: t.favoriteOpenModeModal },
					{ value: "sidebar", label: t.favoriteOpenModeSidebar },
				],
				onChange: (mode) =>
					this.patch((draft) => {
						draft.favoriteOpenMode = mode as DictionaryFavoriteOpenMode;
					}),
			},
		);
	}

	private buildFavoritesGroup(
		group: SettingsGroupBuilder,
		settings: DictionarySettings,
		aiConfigs: readonly AiEngineConfig[],
		saving: boolean,
		busy: boolean,
		t: DictionaryStrings,
	): void {
		const favoriteAiConfigId = settings.favoriteAiConfigId ?? "";
		group.select(
			"favorite-ai-engine",
			{ name: t.favoriteAiEngine, description: t.favoriteAiEngineDescription },
			{
				value: favoriteAiConfigId,
				disabled: saving,
				options: [
					{ value: "", label: t.favoriteAiNotConfigured },
					...(favoriteAiConfigId &&
					!aiConfigs.some((config) => config.id === favoriteAiConfigId)
						? [
								{
									value: favoriteAiConfigId,
									label: t.favoriteAiConfigMissing(favoriteAiConfigId),
								},
							]
						: []),
					...aiConfigs.map((config) => ({ value: config.id, label: config.name })),
				],
				onChange: (value) =>
					this.patch((draft) => {
						draft.favoriteAiConfigId = value || null;
					}),
			},
		);

		const isCategoriesCollapsed = this.isFavoriteCategoriesCollapsed(
			settings.favoriteCategories.length,
		);
		const categoryDescription = isCategoriesCollapsed
			? t.favoriteCategoriesCollapsedDesc(
					settings.favoriteCategories.length,
					settings.favoriteCategories[0]?.name ?? "",
				)
			: t.favoriteCategoryDescription;

		group.row(
			"favorite-category-create",
			{ name: t.favoriteCategory, description: categoryDescription },
			(row) => {
				row.button("create", {
					label: t.favoriteCategoryCreate,
					disabled: busy,
					onPress: () => this.createFavoriteCategory(),
				});
				if (settings.favoriteCategories.length > 1) {
					row.button("toggle-collapse", {
						label: isCategoriesCollapsed
							? t.expandCategories(settings.favoriteCategories.length)
							: t.collapseCategories,
						disabled: busy,
						onPress: () => this.toggleFavoriteCategoriesCollapsed(),
					});
				}
			},
		);

		if (!isCategoriesCollapsed) {
			for (const category of settings.favoriteCategories) {
				group.row(
					`favorite-category-${settingsKey(category.id)}`,
					{
						name: category.name,
						description: category.path,
					},
					(row) => {
						row.button("edit", {
							label: t.favoriteCategoryEdit,
							disabled: busy,
							onPress: () => this.editFavoriteCategory(category.id),
						});
						row.button("delete", {
							label: t.favoriteCategoryDelete,
							disabled: busy || settings.favoriteCategories.length === 1,
							tone: "neutral",
							onPress: () => this.deleteFavoriteCategory(category.id),
						});
					},
				);
			}
		}
	}

	private buildSourcesGroup(
		group: SettingsGroupBuilder,
		settings: DictionarySettings,
		aiConfigs: readonly AiEngineConfig[],
		saving: boolean,
		busy: boolean,
		t: DictionaryStrings,
	): void {
		const accessModeDescription =
			settings.youdao.accessMode === "free"
				? t.freeModeDescription
				: t.officialCredentialsDescription;

		group.reorderable(
			"source-order",
			{ name: t.orderHeading },
			{
				allowDrag: true,
				items: settings.sources.map((source) => ({
					id: source.id,
					label: source.label,
					enabled: source.enabled,
					kindLabel: sourceKindLabel(source.kind, t),
					onToggle: (enabled) =>
						this.patch((draft) => {
							const item = draft.sources.find(
								(candidate) => candidate.id === source.id,
							);
							if (item) item.enabled = enabled;
						}),
				})),
				onMove: (fromIndex, toIndex) => {
					const source = settings.sources[fromIndex];
					const target = settings.sources[toIndex];
					if (!source || !target || source.id === target.id) return undefined;
					return this.moveSource(source.id, target.id, fromIndex < toIndex);
				},
				tooltips: {
					drag: t.orderDescription,
					moveUp: t.sourceMoveUp,
					moveDown: t.sourceMoveDown,
					remove: t.localDelete,
				},
			},
		);

		const aiConfigId = settings.ai.configId ?? "";
		group.select(
			"ai-engine",
			{ name: t.aiEngine, description: t.aiEngineDescription },
			{
				value: aiConfigId,
				disabled: saving || aiConfigs.length === 0,
				options: [
					{ value: "", label: t.sourceDisabled },
					...(aiConfigId && !aiConfigs.some((config) => config.id === aiConfigId)
						? [{ value: aiConfigId, label: aiConfigId }]
						: []),
					...aiConfigs.map((config) => ({ value: config.id, label: config.name })),
				],
				onChange: (value) =>
					this.patch((draft) => {
						draft.ai.configId = value || null;
					}),
			},
		);

		group.select(
			"youdao-mode",
			{ name: t.youdaoAccessMode, description: accessModeDescription },
			{
				value: settings.youdao.accessMode,
				disabled: saving,
				options: [
					{ value: "official", label: t.officialMode },
					{ value: "free", label: t.freeMode },
				],
				onChange: (accessMode) =>
					this.patch((draft) => {
						draft.youdao.accessMode = accessMode as YoudaoAccessMode;
					}),
			},
		);

		if (settings.youdao.accessMode === "official") {
			group.secret(
				"youdao-app-key",
				{ name: t.officialAppKey, description: t.officialCredentialsDescription },
				{
					value: settings.youdao.appKeySecretId,
					disabled: saving,
					onChange: (secretId) =>
						this.patch((draft) => {
							draft.youdao.appKeySecretId = secretId;
						}),
				},
			);
			group.secret(
				"youdao-app-secret",
				{ name: t.officialAppSecret, description: t.officialCredentialsDescription },
				{
					value: settings.youdao.appSecretSecretId,
					disabled: saving,
					onChange: (secretId) =>
						this.patch((draft) => {
							draft.youdao.appSecretSecretId = secretId;
						}),
				},
			);
			group.select(
				"youdao-dictionary",
				{ name: t.youdaoDictionary, description: t.youdaoDictionaryDescription },
				{
					value: settings.youdao.dictionaries.includes("ee") ? "ee" : "ec",
					disabled: saving,
					options: [
						{ value: "ec", label: t.youdaoEc },
						{ value: "ee", label: t.youdaoEe },
					],
					onChange: (dictionary) =>
						this.patch((draft) => {
							draft.youdao.dictionaries = [dictionary as "ec" | "ee", "ce"];
						}),
				},
			);
		}

		group.button(
			"test-connection",
			{ name: t.testConnection, description: t.testConnectionDescription },
			{
				label: this.testing ? t.testing : t.testConnection,
				disabled: busy,
				onPress: () => this.testYoudao(),
			},
		);
	}

	private buildLocalGroup(
		group: SettingsGroupBuilder,
		localDictionaries: readonly LocalDictionaryListItem[],
		busy: boolean,
		t: DictionaryStrings,
	): void {
		group.button(
			"import-files",
			{ name: t.import, description: t.importDescription },
			{
				label: t.import,
				disabled: busy,
				onPress: () => this.importLocalDictionaries("files"),
			},
		);
		group.button(
			"import-folder",
			{ name: t.folderImport, description: t.folderImportDescription },
			{
				label: t.folderImport,
				disabled: busy,
				onPress: () => this.importLocalDictionaries("folder"),
			},
		);
		if (localDictionaries.length === 0) {
			group.status("local-empty", { name: t.local }, t.localEmpty);
			return;
		}

		const isLocalCollapsed = this.isLocalDictionariesCollapsed(localDictionaries.length);

		if (localDictionaries.length > 2) {
			group.row(
				"local-dictionaries-header",
				{
					name: t.local,
					description: isLocalCollapsed
						? t.localDictionariesCollapsedDesc(localDictionaries.length)
						: t.localDictionariesExpandedDesc,
				},
				(row) => {
					row.button("toggle-collapse", {
						label: isLocalCollapsed
							? t.expandLocalDictionaries(localDictionaries.length)
							: t.collapseLocalDictionaries,
						disabled: busy,
						onPress: () => this.toggleLocalDictionariesCollapsed(),
					});
				},
			);
		}

		if (!isLocalCollapsed) {
			for (const local of localDictionaries) {
				const description = [
					...local.files.map((file) => file.name),
					...(local.storagePath ? [local.storagePath] : []),
					localDictionaryStatusText(local, t),
				].join(" · ");

				group.row(
					`local-${settingsKey(local.id)}`,
					{ name: local.name, description },
					(row) => {
						row.button("rename", {
							label: t.localRename,
							disabled: busy,
							onPress: () => this.renameLocalDictionary(local.id),
						});
						if (
							local.storagePath &&
							local.compiledSyncStatus &&
							!["checking", "ready"].includes(local.compiledSyncStatus)
						) {
							row.button("relink", {
								label: t.relink,
								disabled: busy,
								onPress: () => this.relink(local),
							});
						}
						const forget =
							local.requiresReimport ||
							local.compiledSyncStatus === "missing" ||
							local.compiledSyncStatus === "incomplete" ||
							local.compiledSyncStatus === "incompatible" ||
							local.compiledSyncStatus === "corrupt";
						row.button("delete", {
							label: forget ? t.forget : t.localDelete,
							disabled: busy,
							tone: "neutral",
							onPress: () => this.deleteLocalDictionary(local.id, forget),
						});
					},
				);
			}
		}
	}

	private isFavoriteCategoriesCollapsed(count: number): boolean {
		return this.favoriteCategoriesCollapsed ?? count > 3;
	}

	private isLocalDictionariesCollapsed(count: number): boolean {
		return this.localDictionariesCollapsed ?? count > 3;
	}

	private createFavoriteCategory(): void {
		this.favoriteCategoriesCollapsed = false;
		new FavoriteCategoryModal(
			this.runtime.app,
			this.runtime.categories,
			dictionaryStrings(this.language()),
			{ kind: "create", select: false },
			this.refresh,
		).open();
	}

	private editFavoriteCategory(id: string): void {
		const category = this.runtime.categories.categories.find((item) => item.id === id);
		if (category)
			new FavoriteCategoryModal(
				this.runtime.app,
				this.runtime.categories,
				dictionaryStrings(this.language()),
				{ kind: "edit", category },
				this.refresh,
			).open();
	}

	private deleteFavoriteCategory(id: string): void {
		const category = this.runtime.categories.categories.find((item) => item.id === id);
		if (category)
			confirmFavoriteCategoryDelete(
				this.runtime.app,
				category,
				this.runtime.categories,
				dictionaryStrings(this.language()),
				this.refresh,
			);
	}

	private toggleFavoriteCategoriesCollapsed(): void {
		const count = this.runtime.settings.getDictionarySettings().favoriteCategories.length;
		this.favoriteCategoriesCollapsed = !this.isFavoriteCategoriesCollapsed(count);
		this.refresh();
	}

	private toggleLocalDictionariesCollapsed(): void {
		const count = this.runtime.administration.list().length;
		this.localDictionariesCollapsed = !this.isLocalDictionariesCollapsed(count);
		this.refresh();
	}

	private moveSource(sourceId: string, targetId: string, after: boolean): Promise<void> {
		return this.patch((draft) => {
			const from = draft.sources.findIndex((source) => source.id === sourceId);
			const target = draft.sources.findIndex((source) => source.id === targetId);
			if (from < 0 || target < 0 || from === target) return;
			const [source] = draft.sources.splice(from, 1);
			const anchor = from < target ? target - 1 : target;
			draft.sources.splice(after ? anchor + 1 : anchor, 0, source!);
		});
	}

	private async patch(mutate: (draft: DictionarySettings) => void): Promise<void> {
		if (this.saving) return;
		this.saving = true;
		this.refresh();
		try {
			// A failed write already surfaces through the runtime's own Notice.
			await this.runtime.updateSettings(mutate);
		} finally {
			this.saving = false;
			this.refresh();
		}
	}

	private async testYoudao(): Promise<void> {
		if (this.testing) return;
		const strings = dictionaryStrings(this.language());
		this.testing = true;
		this.refresh();
		try {
			await this.runtime.testYoudao();
			new Notice(strings.testSuccess);
		} catch (error) {
			const detail = error instanceof Error && error.message ? ` ${error.message}` : "";
			new Notice(`${strings.testFailed}${detail}`);
		} finally {
			this.testing = false;
			this.refresh();
		}
	}

	private async relink(item: LocalDictionaryListItem): Promise<void> {
		const t = dictionaryStrings(this.language());
		try {
			const path = await pickDictionaryDestination(t.relinkHint, item.storagePath ?? "");
			if (!path) return;
			if (!(await this.runtime.administration.relink(item.id, path)))
				new Notice(t.relinkFailed);
		} catch {
			new Notice(t.relinkFailed);
		} finally {
			this.refresh();
		}
	}

	private async importLocalDictionaries(kind: "files" | "folder"): Promise<void> {
		if (this.importing) return;
		const strings = dictionaryStrings(this.language());
		const files = await pickLocalDictionaryFiles(
			kind,
			kind === "folder" ? strings.folderImport : strings.import,
		);
		if (files.length === 0) return;
		const names = groupDictionaryFiles(files).map((item) => item.name);
		if (!names.length) {
			new Notice(strings.importFailed);
			return;
		}
		const path = await promptDictionaryDestination(
			this.runtime.app,
			strings,
			names,
			this.runtime.settings.lastImportPath?.() ?? "",
		);
		if (!path) return;
		this.importing = true;
		this.refresh();
		const progress = new Notice(strings.compiledProgress("validate", 0), 0);
		try {
			const result = await this.runtime.administration.importFiles(
				files,
				(update) => {
					const percent =
						update.totalBytes > 0
							? Math.min(
									100,
									Math.floor((update.completedBytes / update.totalBytes) * 100),
								)
							: 0;
					progress.setMessage(strings.compiledProgress(update.phase, percent));
				},
				undefined,
				path,
			);
			if (result.ok) {
				if (result.imported.length)
					new Notice(strings.importSuccess(result.imported.length));
				if (result.reused.length)
					new Notice(
						strings.reused(
							result.reused
								.map((item) => item.name + " · " + item.storagePath)
								.join("\n"),
						),
					);
			} else {
				new Notice(
					result.error.recovery === "incomplete"
						? strings.localRecoveryRequired
						: dictionaryImportErrorMessage(result.error.code, strings),
				);
			}
		} catch {
			new Notice(strings.importFailed);
		} finally {
			progress.hide();
			this.importing = false;
			this.refresh();
		}
	}

	private async deleteLocalDictionary(id: string, forget: boolean): Promise<void> {
		if (this.deleting) return;
		const strings = dictionaryStrings(this.language());
		const item = this.runtime.administration.list().find((candidate) => candidate.id === id);
		if (!item) {
			new Notice(strings.localSourceMissing);
			return;
		}
		if (!(await confirmLocalDictionaryDeletion(this.runtime.app, strings, item.name, forget)))
			return;
		this.deleting = true;
		this.refresh();
		try {
			const result = await this.runtime.administration.remove(
				id,
				forget ? "forget" : "delete",
			);
			if (!result.ok && result.error.code !== "not-found") {
				new Notice(
					result.error.recovery === "incomplete"
						? strings.localRecoveryRequired
						: strings.localDeleteFailed,
				);
			}
		} catch {
			new Notice(strings.localDeleteFailed);
		} finally {
			this.deleting = false;
			this.refresh();
		}
	}

	private async renameLocalDictionary(id: string): Promise<void> {
		if (this.saving || this.deleting || this.importing) return;
		const strings = dictionaryStrings(this.language());
		const item = this.runtime.administration.list().find((candidate) => candidate.id === id);
		if (!item) {
			new Notice(strings.localSourceMissing);
			return;
		}
		const name = await promptLocalDictionaryName(this.runtime.app, strings, item.name);
		if (name === null || name === item.name) return;
		this.saving = true;
		this.refresh();
		try {
			const result = await this.runtime.administration.rename(id, name);
			if (!result.ok) {
				new Notice(
					result.error.code === "not-found"
						? strings.localSourceMissing
						: result.error.recovery === "incomplete"
							? strings.localRecoveryRequired
							: strings.localRenameFailed,
				);
			}
		} catch {
			new Notice(strings.localRenameFailed);
		} finally {
			this.saving = false;
			this.refresh();
		}
	}
}
