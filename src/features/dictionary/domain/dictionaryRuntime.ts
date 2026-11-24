import type { App, Plugin } from "obsidian";
import type { AiService } from "../../../core/ai";
import type { OutboundPort } from "../../../core/net";
import type { Language } from "../../../core/shared/types";
import { AiDictionarySource } from "./ai";
import { CambridgeDictionarySource } from "./cambridge";
import { CompiledDictionarySource } from "./compiled-source";
import { SharedDictionaryQueryWorker } from "./sharedQueryWorker";
import { createDictionaryQuerySession, type DictionaryQuerySession } from "./querySession";
import { createFavoriteDraftGenerator, type FavoriteDraftGenerator } from "./favorite-ai";
import { FavoriteBatchController } from "./favorite-batch";
import { DictionaryFavoriteSession } from "./favoriteSession";
import { FavoriteCategoryManager } from "./favorite-categories";
import { createMemoryDictionaryFavoriteStore, type DictionaryFavoriteStore } from "./favorite-file";
import { HujiangDictionarySource } from "./hujiang";
import { LocalDictionaryImporter } from "./importer";
import { LocalDictionaryAdministrationModule } from "./local-administration";
import { dictionaryText } from "./messages";
import {
	DictionaryError,
	type DictionarySettings,
	type DictionarySettingsStore,
	type DictionarySource,
	type DictionarySourceSettings,
	type PersistedYoudaoDictionarySettings,
	type YoudaoDictionarySettings,
} from "./types";
import { YoudaoDictionarySource } from "./youdao";

interface DictionaryRuntimeOptions {
	ai: AiService;
	app: App;
	favoriteStore?: DictionaryFavoriteStore;
	language: () => Language;
	net: OutboundPort;
	notify: (message: string) => void;
	plugin: Plugin;
	settings: DictionarySettingsStore;
}

/**
 * Dictionary feature runtime for the whole plugin. Owns source construction,
 * local-dictionary storage, and the settings-driven lifecycle; the Obsidian
 * boundary owns views, commands, and persistence ordering.
 */
export class DictionaryRuntime {
	readonly app: App;
	readonly settings: DictionarySettingsStore;
	readonly query: DictionaryQuerySession;
	readonly categories: FavoriteCategoryManager;
	readonly favorites: DictionaryFavoriteSession;
	readonly administration: LocalDictionaryAdministrationModule;
	/** Plugin-relative root that holds every compiled dictionary package. */
	readonly dictionaryRoot: string;

	private readonly options: DictionaryRuntimeOptions;
	private readonly favoriteStore: DictionaryFavoriteStore;
	private readonly favoriteGenerator: FavoriteDraftGenerator;
	private readonly localSources = new Map<string, CompiledDictionarySource>();
	private readonly queryWorker = new SharedDictionaryQueryWorker();
	private disposed = false;
	private readonly unsubscribeFavoriteAi: () => void;

	constructor(options: DictionaryRuntimeOptions) {
		this.options = options;
		this.app = options.app;
		this.settings = options.settings;
		this.dictionaryRoot = `${options.app.vault.configDir}/plugins/${options.plugin.manifest.id}/dictionaries`;
		this.favoriteStore = options.favoriteStore ?? createMemoryDictionaryFavoriteStore();
		this.favoriteGenerator = createFavoriteDraftGenerator(options.ai);
		this.categories = new FavoriteCategoryManager(options.settings, this.favoriteStore, () =>
			this.applySettings(),
		);
		this.favorites = new DictionaryFavoriteSession(this.categories, this.favoriteStore, {
			generator: this.favoriteGenerator,
			language: options.language,
			configId: () => options.settings.getDictionarySettings().favoriteAiConfigId,
			engineKey: () => {
				const id = options.settings.getDictionarySettings().favoriteAiConfigId;
				const engine = this.findLlmEngine(id);
				return engine ? JSON.stringify(engine) : null;
			},
		});
		this.unsubscribeFavoriteAi = options.ai.subscribe(() => this.favorites.refreshSettings());
		this.query = createDictionaryQuerySession({
			settings: options.settings,
			resolveSource: (source) => this.resolveSource(source),
			notify: options.notify,
			aiEngineInfo: () => this.aiEngineInfo(),
		});
		this.administration = new LocalDictionaryAdministrationModule(
			options.settings,
			new LocalDictionaryImporter(options.app, options.plugin),
			() => this.handleLocalDictionariesChanged(),
			{
				adapter: options.app.vault.adapter,
				dictionaryRoot: this.dictionaryRoot,
			},
		);
		this.applySettings();
	}

	/** Creates a batch favorite controller sharing this runtime's store, generator, and category lock. */
	createFavoriteBatch(): FavoriteBatchController {
		return new FavoriteBatchController({
			categories: this.categories,
			settings: this.settings,
			store: this.favoriteStore,
			generator: this.favoriteGenerator,
			hasAiConfig: (id) => this.findLlmEngine(id) !== null,
		});
	}

	/** Re-reads committed settings and re-applies them to both stateful modules. */
	applySettings(): void {
		if (this.disposed) return;
		void this.administration.refreshCatalog();
		this.dropRemovedLocalSources();
		void this.query.send({ type: "settings-changed" });
		this.favorites.refreshSettings();
	}

	/** Drops cached compiled sources and refreshes lookups after a catalog change. */
	handleLocalDictionariesChanged(): void {
		if (this.disposed) return;
		this.closeLocalSources();
		void this.query.send({ type: "settings-changed" });
	}

	/** Creates an isolated, short-lived lookup session for the 工作台's 选区助手. */
	createSelectionLookupSession(
		query: string,
		sourceIds: readonly string[],
	): DictionaryQuerySession | null {
		if (this.disposed) return null;
		const selected = new Set(sourceIds);
		const currentDictionary = this.settings.getDictionarySettings();
		const frozenSources = currentDictionary.sources.filter(
			(source) => source.enabled && selected.has(source.id),
		);
		if (frozenSources.length === 0) return null;
		// Snapshot configuration once for the accepted selection. Query sessions read
		// this configuration; their only mutation (history) goes through the live store.
		const copiedDictionary = structuredClone(currentDictionary);
		const availableSources = new Map(
			copiedDictionary.sources
				.filter((source) => source.enabled)
				.map((source) => [source.id, source]),
		);
		const frozenDictionary: DictionarySettings = {
			...copiedDictionary,
			sources: [...selected].flatMap((id) => {
				const source = availableSources.get(id);
				return source ? [source] : [];
			}),
		};

		const scopedSettings: DictionarySettingsStore = {
			getDictionarySettings: () => ({
				...frozenDictionary,
				history: [...this.settings.getDictionarySettings().history],
			}),
			updateDictionarySettings: (mutate) => this.settings.updateDictionarySettings(mutate),
			getLocalDictionaryAdministrationState: () =>
				this.settings.getLocalDictionaryAdministrationState(),
		};
		const session = createDictionaryQuerySession({
			settings: scopedSettings,
			resolveSource: (source) => this.resolveSource(source, frozenDictionary),
			notify: this.options.notify,
			aiEngineInfo: () => this.aiEngineInfo(),
		});
		void session.send({ type: "lookup", query });
		return session;
	}

	closeLocalSources(): void {
		for (const source of this.localSources.values()) source.close();
		this.localSources.clear();
	}

	/** Persists a settings mutation through the injected store and re-applies it. */
	async updateSettings(mutate: (draft: DictionarySettings) => void): Promise<boolean> {
		if (this.disposed) return false;
		let saved = false;
		try {
			saved = await this.options.settings.updateDictionarySettings(mutate);
		} catch {
			saved = false;
		}
		if (!saved) {
			this.options.notify(dictionaryText(this.options.language()).saveFailed);
			return false;
		}
		this.applySettings();
		return true;
	}

	/** Exercises the committed Youdao connection through the shared outbound port. */
	async testYoudao(): Promise<void> {
		const dictionary = this.options.settings.getDictionarySettings();
		await new YoudaoDictionarySource(
			this.resolveYoudao(dictionary.youdao),
			this.options.net,
		).lookup({
			text: "test",
		});
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.closeLocalSources();
		this.queryWorker.dispose();
		this.administration.cancelActiveOperations();
		this.query.dispose();
		this.unsubscribeFavoriteAi();
		this.favorites.dispose();
	}

	private findLlmEngine(configId: string | null) {
		if (!configId) return null;
		return (
			this.options.ai
				.getSnapshot()
				.settings.engines.find(
					(candidate) => candidate.id === configId && candidate.kind === "llm",
				) ?? null
		);
	}

	private aiEngineInfo(): { readonly configId: string | null; readonly name: string | null } {
		const configId = this.options.settings.getDictionarySettings().ai.configId;
		if (!configId) return { configId: null, name: null };
		return { configId, name: this.findLlmEngine(configId)?.name ?? null };
	}

	private resolveSource(
		settings: Readonly<DictionarySourceSettings>,
		dictionary: Readonly<DictionarySettings> = this.options.settings.getDictionarySettings(),
	): DictionarySource {
		switch (settings.kind) {
			case "youdao":
				return new YoudaoDictionarySource(
					this.resolveYoudao(dictionary.youdao),
					this.options.net,
				);
			case "cambridge":
				return new CambridgeDictionarySource(this.options.net);
			case "hujiang":
				return new HujiangDictionarySource(this.options.net);
			case "ai": {
				const info = this.aiEngineInfo();
				return new AiDictionarySource(info.configId, info.name, this.options.ai);
			}
			case "local":
				return this.resolveLocalSource(settings.id, dictionary);
		}
	}

	private resolveLocalSource(
		sourceId: string,
		dictionary: Readonly<DictionarySettings>,
	): DictionarySource {
		const metadata = dictionary.localDictionaries.find((item) => item.id === sourceId);
		if (!metadata)
			throw new DictionaryError(
				"configuration",
				dictionaryText(this.options.language()).importFailed,
			);
		const existing = this.localSources.get(metadata.id);
		if (existing) return existing;
		const source = new CompiledDictionarySource(
			metadata,
			this.options.app.vault.adapter,
			`${this.dictionaryRoot}/${metadata.id}`,
			this.options.net,
			this.queryWorker,
		);
		this.localSources.set(metadata.id, source);
		return source;
	}

	private resolveYoudao(
		persisted: Readonly<PersistedYoudaoDictionarySettings>,
	): YoudaoDictionarySettings {
		return {
			accessMode: persisted.accessMode,
			appKey: this.readSecret(persisted.appKeySecretId),
			appSecret: this.readSecret(persisted.appSecretSecretId),
			dictionaries: [...persisted.dictionaries],
		};
	}

	private readSecret(secretId: string): string {
		if (!secretId.trim()) return "";
		try {
			return this.options.net.readSecret(secretId)?.trim() ?? "";
		} catch {
			return "";
		}
	}

	private dropRemovedLocalSources(): void {
		const configured = new Set(
			this.options.settings
				.getDictionarySettings()
				.localDictionaries.map((dictionary) => dictionary.id),
		);
		for (const [id, source] of this.localSources) {
			if (configured.has(id)) continue;
			source.close();
			this.localSources.delete(id);
		}
	}
}
