import { TFile, type App, type TAbstractFile } from "obsidian";
import { extractCardIdentityMarker, type DiscoverySyntax } from "../domain/cards/cardFormat";
import type {
	ContinuitySourceDocument,
	ContinuitySourceEntry,
	ContinuitySourceStore,
} from "../domain/identity/cardIdentityContinuity";

const LIST_CONCURRENCY = 16;
const DISCOVERY_CACHE_MAX_TAG_LENGTH = 128;

type SummarizeDiscovery = (content: string) => DiscoverySyntax;
type SourceReadFailure = (path: string) => void;

function normalizeTag(tag: string): string {
	return tag.startsWith("#") ? tag : `#${tag}`;
}

function extractCacheTags(cache: {
	tags?: Array<{ tag: string }>;
	frontmatter?: Record<string, unknown>;
}): string[] {
	const tags: string[] = [];
	if (Array.isArray(cache.tags)) {
		for (const entry of cache.tags) {
			if (entry?.tag) tags.push(entry.tag);
		}
	}
	const fm = cache.frontmatter;
	if (fm) {
		if (Array.isArray(fm.tags)) {
			for (const tag of fm.tags) {
				if (typeof tag === "string") tags.push(tag);
			}
		} else if (typeof fm.tags === "string") {
			tags.push(fm.tags);
		}
		if (typeof fm.tag === "string") {
			tags.push(fm.tag);
		}
	}
	return tags;
}

export function createObsidianContinuitySourceStore(
	app: App,
	defer?: (cleanup: () => void) => void,
): ContinuitySourceStore {
	const store = new ObsidianContinuitySourceStore(app);
	if (defer) defer(store.trackDiscoveryChanges());
	return store;
}

interface DiscoveryCacheEntry {
	path: string;
	mtime: number;
	size: number;
	syntax?: DiscoverySyntax;
}

interface IdentityEntry {
	path: string;
	size: number;
	mtime: number;
	identities: string[];
}

class ObsidianContinuitySourceStore implements ContinuitySourceStore {
	// Keep one lightweight summary per live vault file without retaining removed files.
	private discoveryCache?: WeakMap<TFile, DiscoveryCacheEntry>;
	private discoveryCacheTags = "";
	private identities?: WeakMap<TFile, IdentityEntry>;
	private generation = 0;

	private invalidate(file: TAbstractFile): void {
		this.generation++;
		if (file instanceof TFile) {
			this.discoveryCache?.delete(file);
			this.identities?.delete(file);
		} else {
			// Folder renames and deletions affect every descendant.
			if (this.discoveryCache) this.discoveryCache = new WeakMap();
			if (this.identities) this.identities = new WeakMap();
		}
	}

	constructor(private readonly app: App) {}

	trackDiscoveryChanges(): () => void {
		const vault = this.app.vault;
		this.discoveryCache = new WeakMap();
		this.identities = new WeakMap();
		const invalidate = (file: TAbstractFile) => this.invalidate(file);
		const refs = [
			vault.on("create", invalidate),
			vault.on("modify", invalidate),
			vault.on("rename", invalidate),
			vault.on("delete", invalidate),
		];
		return () => {
			for (const ref of refs) vault.offref(ref);
			this.generation++;
			this.identities = undefined;
			this.discoveryCache = undefined;
		};
	}

	/**
	 * Only cache marker IDs, never the target text or a decision about an edit.
	 * Enumerate current files on every check, even when metadata says they lack tags.
	 * Without vault event tracking or reliable file stats, read the source afresh.
	 */
	async checkOtherIdentities(
		path: string,
		ids: ReadonlySet<string>,
	): Promise<"clear" | "duplicate" | "changed"> {
		const generation = this.generation;
		const cache = this.identities;
		const files = this.app.vault.getMarkdownFiles();
		let cursor = 0;
		let duplicate = false;
		const worker = async () => {
			while (!duplicate && cursor < files.length && generation === this.generation) {
				const file = files[cursor++]!;
				const name = file.path;
				if (name === path) continue;
				const { mtime, size } = file.stat ?? {};
				const entry = cache?.get(file);
				let markers: string[];
				if (entry && entry.path === name && entry.mtime === mtime && entry.size === size) {
					markers = entry.identities;
				} else {
					const text = await this.app.vault.read(file);
					if (generation !== this.generation) return;
					if (
						file.path !== name ||
						file.stat?.mtime !== mtime ||
						file.stat?.size !== size
					) {
						this.invalidate(file);
						return;
					}
					markers = [];
					for (const line of text.split(/\r?\n/)) {
						const id = extractCardIdentityMarker(line);
						if (id) markers.push(id);
					}
					if (Number.isFinite(mtime) && Number.isFinite(size)) {
						cache?.set(file, { path: name, mtime, size, identities: markers });
					}
				}
				if (markers.some((id) => ids.has(id))) duplicate = true;
			}
		};
		await Promise.all(Array.from({ length: Math.min(LIST_CONCURRENCY, files.length) }, worker));
		if (generation !== this.generation) return "changed";
		return duplicate ? "duplicate" : "clear";
	}

	private async discover(
		file: TFile,
		summarize: SummarizeDiscovery,
		scanCache: WeakMap<TFile, DiscoveryCacheEntry> | undefined,
	): Promise<DiscoverySyntax> {
		const cache = scanCache === this.discoveryCache ? scanCache : undefined;
		const { path, stat } = file;
		const { mtime, size } = stat ?? {};
		const cached = cache?.get(file);
		if (
			cached?.path === path &&
			cached.mtime === mtime &&
			cached.size === size &&
			cached.syntax
		)
			return cached.syntax;

		cache?.delete(file);
		if (!cache || mtime === undefined || size === undefined)
			return summarize(await this.app.vault.cachedRead(file));

		const entry: DiscoveryCacheEntry = { path, mtime, size };
		cache.set(file, entry);
		try {
			const syntax = summarize(await this.app.vault.cachedRead(file));
			// An edit during the read removes the pending entry before it can be reused.
			if (cache.get(file) === entry) {
				if (syntax.tag === null) entry.syntax = syntax;
				else if (syntax.tag.length <= DISCOVERY_CACHE_MAX_TAG_LENGTH) {
					// Copy the match so a cached substring cannot retain the entire Markdown text.
					entry.syntax = { ...syntax, tag: Array.from(syntax.tag).join("") };
				}
			}
			return syntax;
		} finally {
			if (!entry.syntax && cache.get(file) === entry) cache.delete(file);
		}
	}

	async read(path: string): Promise<ContinuitySourceDocument | null> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return null;
		return {
			path: file.path,
			basename: file.basename,
			content: await this.app.vault.read(file),
		};
	}

	list(
		configuredTags?: string[],
		onReadFailure?: SourceReadFailure,
	): Promise<ContinuitySourceDocument[]> {
		return this.scan(configuredTags, onReadFailure);
	}

	listForSynchronization(
		configuredTags: string[],
		onReadFailure: SourceReadFailure,
		summarize: SummarizeDiscovery,
	): Promise<ContinuitySourceEntry[]> {
		return this.scan(configuredTags, onReadFailure, summarize);
	}

	private scan(
		configuredTags?: string[],
		onReadFailure?: SourceReadFailure,
	): Promise<ContinuitySourceDocument[]>;
	private scan(
		configuredTags: string[],
		onReadFailure: SourceReadFailure,
		summarize: SummarizeDiscovery,
	): Promise<ContinuitySourceEntry[]>;
	private async scan(
		configuredTags?: string[],
		onReadFailure?: SourceReadFailure,
		summarize?: SummarizeDiscovery,
	): Promise<ContinuitySourceEntry[]> {
		const configuredLower = new Set(
			(configuredTags ?? []).map((tag) => normalizeTag(tag).toLowerCase()),
		);
		const cacheTags = JSON.stringify([...configuredLower].sort());
		if (this.discoveryCache && cacheTags !== this.discoveryCacheTags) {
			this.discoveryCacheTags = cacheTags;
			this.discoveryCache = new WeakMap();
		}
		const scanCache = this.discoveryCache;
		const files = this.app.vault.getMarkdownFiles();
		if (files.length === 0) return [];

		const metadataCache = this.app.metadataCache;
		// When no tags are configured (or metadata cache is unavailable) we must
		// keep reading everything so the sync can still discover available tags.
		const canPreFilter = configuredLower.size > 0 && Boolean(metadataCache);

		const candidates: Array<{ file: TFile; discoveryOnly: boolean }> = [];
		for (const file of files) {
			if (!canPreFilter) {
				candidates.push({ file, discoveryOnly: false });
				continue;
			}
			const cache = metadataCache!.getFileCache(file);
			// Missing metadata keeps the file on the authoritative read path.
			// Files indexed with no tags are skipped: they cannot match configured tags
			// nor contribute unconfigured tags for discovery.
			if (!cache) {
				candidates.push({ file, discoveryOnly: false });
				continue;
			}
			const tags = extractCacheTags(cache);
			if (tags.length === 0) {
				continue;
			}
			const hasConfiguredTag = tags.some((tag) =>
				configuredLower.has(normalizeTag(tag).toLowerCase()),
			);
			candidates.push({ file, discoveryOnly: !hasConfiguredTag });
		}

		const documents: ContinuitySourceEntry[] = [];
		documents.length = candidates.length;
		let nextIndex = 0;
		const worker = async (): Promise<void> => {
			while (nextIndex < candidates.length) {
				const index = nextIndex++;
				const { file, discoveryOnly } = candidates[index]!;
				const { path, basename } = file;
				// Deliberately uncached read: migration previews must match the
				// content that replaceIfUnchanged() will compare against, which is
				// the live file content read by vault.process(). Unrelated tagged
				// files use cachedRead only for flashcard-tag discovery.
				try {
					if (discoveryOnly && summarize) {
						documents[index] = {
							kind: "discovery-summary",
							path,
							syntax: await this.discover(file, summarize, scanCache),
						};
						continue;
					}
					documents[index] = {
						path,
						basename,
						content: discoveryOnly
							? await this.app.vault.cachedRead(file)
							: await this.app.vault.read(file),
						...(discoveryOnly ? { discoveryOnly: true } : {}),
					};
				} catch (error) {
					if (!onReadFailure) throw error;
					onReadFailure(path);
				}
			}
		};
		const workers = Array.from({ length: Math.min(LIST_CONCURRENCY, candidates.length) }, () =>
			worker(),
		);
		await Promise.all(workers);
		return onReadFailure ? documents.filter(Boolean) : documents;
	}

	async replaceIfUnchanged(
		path: string,
		expectedContent: string,
		nextContent: string,
	): Promise<"written" | "stale"> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return "stale";
		let written = false;
		await this.app.vault.process(file, (currentContent) => {
			if (currentContent !== expectedContent) return currentContent;
			written = true;
			return nextContent;
		});
		if (written) this.invalidate(file);
		return written ? "written" : "stale";
	}

	async createSourceFile(baseName: string, content: string): Promise<ContinuitySourceDocument> {
		const cleanName =
			baseName
				.replace(/[/\\:*?"<>|]/g, "")
				.trim()
				.replace(/\.md$/i, "")
				.trim() || "Flashcards";
		let candidate = `${cleanName}.md`;
		let suffix = 2;
		while (this.app.vault.getAbstractFileByPath(candidate)) {
			candidate = `${cleanName} ${suffix}.md`;
			suffix += 1;
		}
		const file = await this.app.vault.create(candidate, content);
		this.invalidate(file);
		return {
			path: file.path,
			basename: file.basename,
			content,
		};
	}
}
