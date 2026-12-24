import type { App } from "obsidian";
import type { AiService } from "../../../core/ai";
import type { OutboundPort } from "../../../core/net";
import type { Language } from "../../../core/shared/types";
import { AiDictionarySource } from "./ai";
import { CambridgeDictionarySource } from "./cambridge";
import { CompiledDictionarySource } from "./compiled-source";
import { SharedDictionaryQueryWorker } from "./sharedQueryWorker";
import { createDictionaryQuerySession, type DictionaryQuerySession } from "./querySession";
import { findLlmEngine } from "./favorite-ai";
import { FavoriteBatchController } from "./favorite-batch";
import { DictionaryFavoriteSession } from "./favoriteSession";
import { FavoriteCategoryManager } from "./favorite-categories";
import { createMemoryDictionaryFavoriteStore, type DictionaryFavoriteStore } from "./favorite-file";
import {
	compiledPackageIdentity,
	createCompiledPackageStorage,
	desktopPackageFiles,
} from "./compiled-package";
import { HujiangDictionarySource } from "./hujiang";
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
	isMobile?: boolean;
	language: () => Language;
	net: OutboundPort;
	notify: (message: string) => void;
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

	private readonly options: DictionaryRuntimeOptions;
	private readonly favoriteStore: DictionaryFavoriteStore;
	private readonly localSources = new Map<
		string,
		{ identity: string; source: CompiledDictionarySource }
	>();
	private readonly queryWorker = new SharedDictionaryQueryWorker();
	private disposed = false;

	constructor(options: DictionaryRuntimeOptions) {
		this.options = options;
		this.app = options.app;
		this.settings = options.settings;
		this.favoriteStore = options.favoriteStore ?? createMemoryDictionaryFavoriteStore();
		this.categories = new FavoriteCategoryManager(options.settings, this.favoriteStore, () =>
			this.applySettings(),
		);
		this.favorites = new DictionaryFavoriteSession(this.categories, this.favoriteStore, {
			ai: options.ai,
			configId: () => options.settings.getDictionarySettings().favoriteAiConfigId,
			language: options.language,
		});
		this.query = createDictionaryQuerySession({
			settings: options.settings,
			resolveSource: (source) => this.resolveSource(source),
			notify: options.notify,
			aiEngineInfo: () => this.aiEngineInfo(),
		});
		this.administration = new LocalDictionaryAdministrationModule(
			options.settings,
			createCompiledPackageStorage(),
			() => this.handleLocalDictionariesChanged(),
		);
		this.applySettings();
	}

	/** Creates a batch favorite controller sharing this runtime's store, AI service, and category lock. */
	createFavoriteBatch(): FavoriteBatchController {
		return new FavoriteBatchController({
			categories: this.categories,
			settings: this.settings,
			store: this.favoriteStore,
			ai: this.options.ai,
		});
	}

	/** Re-reads committed settings and re-applies them to both stateful modules. */
	applySettings(): void {
		if (this.disposed) return;
		void this.administration.refreshCatalog();
		this.reconcileLocalSources();
		void this.query.send({ type: "settings-changed" });
		this.favorites.refreshSettings();
	}

	/** Retires changed packages and refreshes lookups after a catalog change. */
	handleLocalDictionariesChanged(): void {
		if (this.disposed) return;
		this.reconcileLocalSources();
		void this.query.send({ type: "settings-changed" });
	}

	/** Creates an isolated, short-lived lookup session for the 工作台's 选区助手. */
	createSelectionLookupSession(
		query: string,
		sourceIds: readonly string[],
	): DictionaryQuerySession | null {
		if (this.disposed) return null;
		const currentDictionary = this.settings.getDictionarySettings();
		const availableSources = new Map(
			currentDictionary.sources
				.filter((source) => source.enabled)
				.map((source) => [source.id, source]),
		);
		const sources = [...new Set(sourceIds)].flatMap((id) => {
			const source = availableSources.get(id);
			return source ? [source] : [];
		});
		if (sources.length === 0) return null;
		// Snapshot the selected configuration while history stays live.
		const frozenDictionary = structuredClone({ ...currentDictionary, sources });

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
		for (const { source } of this.localSources.values()) source.close();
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
		this.favorites.dispose();
	}

	private aiEngineInfo(): { readonly configId: string | null; readonly name: string | null } {
		const configId = this.options.settings.getDictionarySettings().ai.configId;
		if (!configId) return { configId: null, name: null };
		return {
			configId,
			name: findLlmEngine(this.options.ai, configId)?.name ?? null,
		};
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
				return this.resolveLocalSource(settings.id);
		}
	}

	private resolveLocalSource(sourceId: string): DictionarySource {
		// Popup selection is frozen, but a package may move or disappear in another vault.
		const metadata = this.settings
			.getDictionarySettings()
			.localDictionaries.find((item) => item.id === sourceId);
		if (!metadata?.storagePath)
			throw new DictionaryError(
				"configuration",
				dictionaryText(this.options.language()).localSourceMissing,
			);
		const existing = this.localSources.get(metadata.id);
		const identity = compiledPackageIdentity(metadata);
		if (existing?.identity === identity) {
			existing.source.label = metadata.name;
			return existing.source;
		}
		existing?.source.close();
		const source = new CompiledDictionarySource(
			metadata,
			desktopPackageFiles(metadata.storagePath, metadata.id),
			metadata.id,
			this.options.net,
			this.queryWorker,
			{ isMobile: this.options.isMobile },
		);
		this.localSources.set(metadata.id, { identity, source });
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

	private reconcileLocalSources(): void {
		if (!this.localSources.size) return;
		const configured = new Map(
			this.settings.getDictionarySettings().localDictionaries.map((item) => [item.id, item]),
		);
		for (const [id, { source, identity }] of this.localSources) {
			const item = configured.get(id);
			if (item && compiledPackageIdentity(item) === identity) {
				source.label = item.name;
				continue;
			}
			source.close();
			this.localSources.delete(id);
		}
	}
}
