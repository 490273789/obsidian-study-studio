import type { DictionaryQuerySession } from "./querySession";
import type { DictionarySourceState, DictionaryViewState } from "./types";

/** Keep saved sources first; append newly available sources in catalog order. */
export function orderSelectionDictionaries<T extends { readonly id: string }>(
	sources: readonly T[],
	order: readonly string[],
): T[] {
	const remaining = new Map(sources.map((source) => [source.id, source]));
	const result: T[] = [];
	for (const id of order) {
		const source = remaining.get(id);
		if (!source) continue;
		result.push(source);
		remaining.delete(id);
	}
	return [...result, ...remaining.values()];
}

const MAX_SELECTION_TEXT_LENGTH = 80;
const ENGLISH_WORD_PATTERN = /^[A-Za-z][A-Za-z'-]*$/u;

/** Matches an English word or short multi-word phrase suitable for selection dictionary lookup. */
export function isEnglishWordOrPhrase(text: string): boolean {
	const normalized = text.trim();
	if (!normalized || normalized.length > MAX_SELECTION_TEXT_LENGTH) return false;
	if (/[.!?;:\n]/u.test(normalized)) return false;
	const parts = normalized.split(/\s+/u);
	return parts.length <= 3 && parts.every((part) => ENGLISH_WORD_PATTERN.test(part));
}

/** Filters available sources by user selection and orders them by user preference. */
export function resolveSelectionSourceIds(
	availableSources: readonly { readonly id: string }[],
	selectedDictionaries: readonly string[] = [],
	dictionaryOrder: readonly string[] = [],
	selectionRequired = false,
): string[] {
	const selected =
		selectionRequired || selectedDictionaries.length > 0 ? new Set(selectedDictionaries) : null;
	const enabledSources = selected
		? availableSources.filter((source) => selected.has(source.id))
		: availableSources;

	return orderSelectionDictionaries(enabledSources, dictionaryOrder).map((source) => source.id);
}

export interface LookupAssistantSnapshot {
	readonly displayedWord: string;
	readonly activeSourceIds: readonly string[];
	readonly hasSources: boolean;
	readonly query: DictionaryViewState | null;
	readonly activeSource: DictionarySourceState | null;
}

interface LookupAssistantSessionDeps {
	readonly initialWord: string;
	readonly availableSources: readonly { readonly id: string }[];
	readonly selectedDictionaries?: readonly string[];
	readonly selectionRequired?: boolean;
	readonly dictionaryOrder?: readonly string[];
	readonly createQuerySession: (
		query: string,
		sourceIds: readonly string[],
	) => DictionaryQuerySession | null;
}

function normalizeLookupQuery(raw: string): string {
	return raw.trim().replace(/\s+/g, " ");
}

function buildSnapshot(
	displayedWord: string,
	activeSourceIds: readonly string[],
	querySnapshot: DictionaryViewState | null,
): LookupAssistantSnapshot {
	const activeSource = querySnapshot
		? (querySnapshot.sources.find((source) => source.id === querySnapshot.activeSourceId) ??
			querySnapshot.sources[0] ??
			null)
		: null;
	return {
		displayedWord: querySnapshot?.query || displayedWord,
		activeSourceIds,
		hasSources: activeSourceIds.length > 0,
		query: querySnapshot,
		activeSource,
	};
}

/**
 * Owns one 查词助手 popup lifecycle: source filtering & ordering, normalized
 * lookup state, lazy/effect-bound `DictionaryQuerySession` mounting, and clean disposal.
 */
export class LookupAssistantSession {
	private readonly activeSourceIds: readonly string[];
	private readonly createQuerySession: LookupAssistantSessionDeps["createQuerySession"];
	private readonly listeners = new Set<() => void>();
	private displayedWord: string;
	private querySession: DictionaryQuerySession | null = null;
	private unsubscribeQuery: (() => void) | null = null;
	private snapshot: LookupAssistantSnapshot;
	private disposed = false;

	constructor(deps: LookupAssistantSessionDeps) {
		this.activeSourceIds = resolveSelectionSourceIds(
			deps.availableSources,
			deps.selectedDictionaries,
			deps.dictionaryOrder,
			deps.selectionRequired,
		);
		this.createQuerySession = deps.createQuerySession;
		this.displayedWord = normalizeLookupQuery(deps.initialWord);
		this.snapshot = buildSnapshot(this.displayedWord, this.activeSourceIds, null);
	}

	readonly getSnapshot = (): LookupAssistantSnapshot => {
		return this.snapshot;
	};

	readonly subscribe = (listener: () => void): (() => void) => {
		if (this.disposed) return () => {};
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	/**
	 * Starts or restores query work after effect mount and returns a reversible
	 * cleanup hook so StrictMode double-effects never permanently poison the session.
	 */
	mount(): () => void {
		this.disposed = false;
		if (this.displayedWord && !this.querySession && this.activeSourceIds.length > 0) {
			this.attachQuerySession(
				this.createQuerySession(this.displayedWord, this.activeSourceIds),
			);
			this.refreshSnapshot();
		}
		return () => {
			this.teardownQuerySession();
		};
	}

	/** Normalizes `rawQuery` and starts or updates the underlying dictionary query. */
	lookup(rawQuery: string): string | null {
		if (this.disposed) return null;
		const normalized = normalizeLookupQuery(rawQuery);
		if (!normalized) return null;

		this.displayedWord = normalized;
		if (this.querySession) {
			void this.querySession.send({ type: "lookup", query: normalized });
		} else if (this.activeSourceIds.length > 0) {
			this.attachQuerySession(this.createQuerySession(normalized, this.activeSourceIds));
		}
		this.refreshSnapshot();
		return normalized;
	}

	selectSource(sourceId: string): void {
		if (this.disposed || !this.querySession) return;
		void this.querySession.send({ type: "select-source", sourceId });
	}

	selectSection(sourceId: string, sectionIndex: number): void {
		if (this.disposed || !this.querySession) return;
		void this.querySession.send({ type: "select-section", sourceId, sectionIndex });
	}

	generateAi(): void {
		if (this.disposed || !this.querySession) return;
		void this.querySession.send({ type: "generate-ai" });
	}

	retryActiveSource(): void {
		if (this.disposed || !this.querySession) return;
		const activeSource = this.snapshot.activeSource;
		if (!activeSource) return;
		void this.querySession.send(
			activeSource.kind === "ai"
				? { type: "generate-ai" }
				: { type: "retry-source", sourceId: activeSource.id },
		);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.teardownQuerySession();
		this.listeners.clear();
	}

	private teardownQuerySession(): void {
		this.unsubscribeQuery?.();
		this.unsubscribeQuery = null;
		this.querySession?.dispose();
		this.querySession = null;
	}

	private attachQuerySession(session: DictionaryQuerySession | null): void {
		if (!session || this.disposed) return;
		this.querySession = session;
		this.unsubscribeQuery = session.subscribe(() => {
			if (this.disposed) return;
			this.refreshSnapshot();
		});
	}

	private refreshSnapshot(): void {
		this.snapshot = buildSnapshot(
			this.displayedWord,
			this.activeSourceIds,
			this.querySession?.getSnapshot() ?? null,
		);
		for (const listener of this.listeners) {
			listener();
		}
	}
}
