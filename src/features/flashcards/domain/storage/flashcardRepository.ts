import { stringArrayEquals } from "../../../../core/shared/utils";
import type { Card } from "ts-fsrs";
import type {
	Deck,
	DeckStats,
	FlashCard,
	SpellingCardProgress,
	SpellingProgressSnapshot,
	StudyHistoryEntry,
	StudyRating,
	StudySettings,
} from "../../../../core/shared/types";
import type { DeckIndexCacheStore } from "../../../../core/storage/deckIndexCache";
import type { FlashcardStudySettings } from "../../settings/slice";
import { FSRSScheduler, toFSRSRating } from "../sessions/scheduler";
import type { StudyCardSchedule } from "../sessions/studySessionEngine";
import {
	cloneChallengeProgress,
	normalizeChallengeProgress,
	type ChallengeProgress,
} from "../sessions/challengeSessionEngine";
import type {
	CardIdentityContinuityState,
	ContinuityStateStore,
	PersistedCardIdentityContinuityState,
} from "../identity/cardIdentityContinuity";
import type {
	SessionCommit,
	SessionCommitResult,
	SessionPersistencePort,
	SessionPersistenceReceipt,
	SessionSourceChange,
} from "../sessions/sessionPersistence";
import {
	formatSessionCommit,
	isPureJournalWriteSet,
	type SessionWriteSet,
} from "./sessionCommitFormat";
import { CardCodec } from "./cardCodec";
import {
	realSessionJournalTimer,
	mergedJournalWriters,
	type SessionJournalEntry,
	type SessionJournalStore,
	type SessionJournalTimer,
} from "./sessionJournal";
import {
	applySpellingAttempt,
	cloneContinuityState,
	cloneSpellingProgress,
	createEmptyContinuityState,
	emptyLearningState,
	equalLearningDocument,
	equalLearningValue,
	normalizeJournalSeq,
	normalizeSpellingProgress,
	retainUnindexedLearning,
	sameDeckObjects,
} from "./learningDocumentHelpers";
import { formatWordListVisit, type LearningRecordWriteSet } from "../history/learningRecords";
import { appendStudyHistory } from "../history/studyHistory";
import {
	type DailyLearningActivity,
	type LearningFootprintSnapshot,
	restoreDailyLearningActivity,
} from "../history/dailyLearningActivity";
import type { DeckHomeRepository } from "../decks/deckHome";
import type { FlashcardLearningActivityPort } from "./flashcardPersistence";
import {
	FlashcardAuthorityConflictError,
	FlashcardPersistenceError,
	type FlashcardAuthority,
	type FlashcardAuthorityChange,
	type FlashcardAuthoritySnapshot,
	type LearningStateDocument,
	type LegacyFlashcardDocument,
	type PersistedCardLearningState,
	type PersistedDeckLearningState,
	type SerializedDeck,
} from "./persistenceTypes";
import { DeckSourceIndex, LEARNING_PLACEHOLDER_DECK_ID } from "./deckSourceIndex";

export type {
	LearningStateDocument,
	PersistedCardLearningState,
	PersistedDeckLearningState,
	SerializedCard,
	SerializedDeck,
	SerializedFSRSCard,
} from "./persistenceTypes";

export { LEARNING_PLACEHOLDER_DECK_ID };

export type { SessionJournalTimer } from "./sessionJournal";

interface FlashcardRepositoryOptions {
	authority: FlashcardAuthority;
	deckIndexCache?: DeckIndexCacheStore<SerializedDeck> | null;
	initialSettings?: FlashcardStudySettings;
	/**
	 * Local per-answer write-ahead log. When present, pure answer commits append
	 * one durable journal entry instead of rewriting `data.json`; journal entries
	 * are merged back into `data.json` on threshold, idle, session end, recovery,
	 * or disposal.
	 */
	sessionJournal?: SessionJournalStore | null;
	journalFlushThreshold?: number;
	journalIdleFlushMilliseconds?: number;
	journalTimer?: SessionJournalTimer;
}

/**
 * FlashcardRepository - the storage-internal persistence authority for the 闪卡
 * feature slice.
 *
 * Production composes it through `createFlashcardPersistence`, which hands each
 * consumer only its semantic seam. Implements those seams through the
 * feature-owned authority adapter and owns the semantic transition, migration,
 * revision, cache, and external-reload choreography.
 */
const DEFAULT_FLUSH_THRESHOLD = 128;
const DEFAULT_IDLE_FLUSH_MILLISECONDS = 3_000;

interface AuthorityCandidate {
	learning: LearningStateDocument;
	install(): void;
}

export class FlashcardRepository
	implements DeckHomeRepository, SessionPersistencePort, FlashcardLearningActivityPort
{
	private readonly deckIndex: DeckSourceIndex;
	private readonly authority: FlashcardAuthority;
	private readonly journal: SessionJournalStore | null;
	private readonly flushThreshold: number;
	private readonly idleFlushMilliseconds: number;
	private readonly timer: SessionJournalTimer;
	private readonly unsubscribeAuthority: () => void;

	private authorityVersion = 0;
	private persistedLearning: LearningStateDocument | undefined;
	private persistedCardDecks: ReadonlyMap<string, Deck> | null = null;
	private revision = 0;
	private readonly revisionListeners = new Set<() => void>();
	private readonly sourceChangeListeners = new Set<(change: SessionSourceChange) => void>();
	private announcedStructureRevision = 0;
	private announcedChallengeProgressRevision = 0;
	private operationTail: Promise<void> = Promise.resolve();

	private watermarkSeq = 0;
	private journalWriter?: string;
	private journalWriters?: [string, number][];
	private lastWrittenSeq = 0;
	private pendingJournal: SessionJournalEntry[] = [];
	private journalFileDirty = false;
	private idleTimer: unknown = null;

	private scheduler: FSRSScheduler;
	private settings: FlashcardStudySettings;
	private studyHistory: StudyHistoryEntry[] = [];
	private dailyLearningActivity: DailyLearningActivity = restoreDailyLearningActivity(undefined);
	private spellingProgress: Record<string, SpellingCardProgress> = {};
	private spellingSnapshotSource: Record<string, SpellingCardProgress> | null = null;
	private spellingSnapshot: SpellingProgressSnapshot = Object.freeze({});
	private challengeProgress: ChallengeProgress | null = null;
	private challengeProgressRevision = 0;
	private continuity: PersistedCardIdentityContinuityState = createEmptyContinuityState();

	private readonly codec = new CardCodec();
	private persistedCardStateCache = new WeakMap<FlashCard, PersistedCardLearningState>();
	private dataLoaded = false;
	private loadPromise: Promise<void> | null = null;
	private deckIndexRequested = false;
	private deckIndexLoaded = false;
	private disposed = false;

	constructor(options: FlashcardRepositoryOptions) {
		this.authority = options.authority;
		this.deckIndex = new DeckSourceIndex({
			deckIndexCache: options.deckIndexCache ?? null,
		});
		this.journal = options.sessionJournal ?? null;
		this.flushThreshold = Math.max(
			1,
			Math.floor(options.journalFlushThreshold ?? DEFAULT_FLUSH_THRESHOLD),
		);
		this.idleFlushMilliseconds = Math.max(
			0,
			options.journalIdleFlushMilliseconds ?? DEFAULT_IDLE_FLUSH_MILLISECONDS,
		);
		this.timer = options.journalTimer ?? realSessionJournalTimer;
		this.unsubscribeAuthority = options.authority.subscribe((change) =>
			this.handleAuthorityChange(change),
		);

		this.settings = options.initialSettings
			? structuredClone(options.initialSettings)
			: {
					flashcardTags: [],
					deckCategories: [],
					wordLearningDecks: {},
					deckOrder: [],
					dailyNewCards: 20,
					dailyReviewCards: 100,
					studyOrder: "random",
					fsrsParameters: { requestRetention: 0.9, maximumInterval: 365 },
					deckStudySettings: {},
					practicePerfectMessages: [],
					practiceErrorMessages: [],
				};
		this.scheduler = new FSRSScheduler(this.settings);
	}

	async load(): Promise<void> {
		if (this.dataLoaded) return;
		if (this.loadPromise) return this.loadPromise;
		this.loadPromise = this.enqueueOperation(async () => {
			await this.restoreAuthority(true);
			this.dataLoaded = true;
			// Answers written before a crash are durable in the local journal but
			// may be missing from data.json; merge them before anything publishes.
			await this.tryMergeJournal();
			this.publishRevision();
		}).finally(() => {
			this.loadPromise = null;
		});
		return this.loadPromise;
	}

	/**
	 * Hydrate rebuildable source content only when a deck operation first needs it.
	 * Storage-internal seam: production reaches this through the continuity store
	 * or a session commit, never by calling it directly.
	 */
	async loadDeckIndex(): Promise<void> {
		await this.load();
		this.deckIndexRequested = true;
		if (this.deckIndexLoaded) return;
		await this.enqueueOperation(async () => {
			if (this.deckIndexLoaded) return;
			const cache = await this.deckIndex.loadCache();
			if (this.disposed) return;
			if (cache) {
				this.deckIndex.restoreFromCache(
					cache,
					this.persistedLearning ?? emptyLearningState(),
				);
				this.deckIndex.refreshDerivedState();
				// The cache was hydrated from the last merged learning document;
				// reapply journal card states that have not been merged yet.
				if (this.pendingJournal.length > 0) {
					this.applyJournalCardUpdatesToMemory(this.pendingJournal);
				}
			}
			this.deckIndexLoaded = true;
			if (cache) this.publishRevision();
		});
	}

	getSettings(): FlashcardStudySettings {
		return structuredClone(this.settings);
	}

	getRevision(): number {
		return this.revision;
	}

	getDeckStructureRevision(): number {
		return this.deckIndex.getDeckStructureRevision();
	}

	subscribe(listener: () => void): () => void {
		this.revisionListeners.add(listener);
		return () => this.revisionListeners.delete(listener);
	}

	subscribeSourceChanges(listener: (change: SessionSourceChange) => void): () => void {
		this.sourceChangeListeners.add(listener);
		return () => this.sourceChangeListeners.delete(listener);
	}

	getAllDecks(): Deck[] {
		const decks = this.deckIndex.getAllDecks();
		return this.deckIndex.hasAvailableTagsSnapshot()
			? decks.filter((deck) => deck.tag !== "")
			: decks;
	}

	getDeck(id: string): Deck | undefined {
		const deck = this.deckIndex.getDeck(id);
		return deck?.tag === "" && this.deckIndex.hasAvailableTagsSnapshot() ? undefined : deck;
	}

	getAvailableTags(): string[] {
		return this.deckIndex.getAvailableTags();
	}

	hasAvailableTagsSnapshot(): boolean {
		return this.deckIndex.hasAvailableTagsSnapshot();
	}

	getDeckStats(deck: Deck, now: Date = new Date()): DeckStats {
		return this.deckIndex.getDeckStats(deck, now);
	}

	getNextDueTime(now: Date): number | null {
		return this.deckIndex.getNextDueTime(now);
	}

	getEffectiveStudySettings(deckId: string): StudySettings {
		const global: StudySettings = {
			dailyNewCards: this.settings.dailyNewCards,
			dailyReviewCards: this.settings.dailyReviewCards,
			studyOrder: this.settings.studyOrder,
			fsrsParameters: this.settings.fsrsParameters,
		};
		const overrides = this.settings.deckStudySettings?.[deckId] ?? {};
		return {
			...global,
			...overrides,
			fsrsParameters: {
				...global.fsrsParameters,
				...overrides.fsrsParameters,
			},
		};
	}

	getCard(deckId: string, cardId: string): FlashCard | undefined {
		const card = this.deckIndex.getCard(deckId, cardId);
		// Cached learning placeholders carry scheduling information without Markdown.
		return this.deckIndex.hasAvailableTagsSnapshot() && card?.front === "" && card.back === ""
			? undefined
			: card;
	}

	getStudyHistory(): StudyHistoryEntry[] {
		return [...this.studyHistory];
	}

	getLearningFootprint(now: Date): LearningFootprintSnapshot {
		return this.dailyLearningActivity.footprint(now);
	}

	getSpellingProgress(): SpellingProgressSnapshot {
		if (this.spellingSnapshotSource === this.spellingProgress) return this.spellingSnapshot;
		this.spellingSnapshot = Object.freeze(
			Object.fromEntries(
				Object.entries(this.spellingProgress).map(([cardId, progress]) => [
					cardId,
					Object.freeze({ ...progress }),
				]),
			),
		);
		this.spellingSnapshotSource = this.spellingProgress;
		return this.spellingSnapshot;
	}

	getChallengeProgress(): ChallengeProgress | null {
		return this.challengeProgress ? cloneChallengeProgress(this.challengeProgress) : null;
	}

	getChallengeProgressRevision(): number {
		return this.challengeProgressRevision;
	}

	private installChallengeProgress(progress: ChallengeProgress | null): void {
		if (!equalLearningValue(this.challengeProgress, progress)) this.challengeProgressRevision++;
		this.challengeProgress = progress;
	}

	rateStudyCard(card: Card, rating: StudyRating): StudyCardSchedule {
		if (rating === 5) {
			return {
				fsrsCard: this.scheduler.rateAsGarbage(card),
				repeatInSession: false,
			};
		}

		const result = this.scheduler.rateCard(card, toFSRSRating(rating));
		return {
			fsrsCard: result.card,
			repeatInSession: result.repeatInSession,
		};
	}

	previewStudyIntervals(card: Card): Readonly<Record<StudyRating, number>> {
		return this.scheduler.previewIntervals(card);
	}

	async recordWordListVisit(
		deckId: string,
		deckName: string,
		startTimeMs: number,
		endTimeMs: number,
	): Promise<void> {
		await this.loadDeckIndex();
		const records = formatWordListVisit(deckId, deckName, startTimeMs, endTimeMs);
		if (!records) return;
		await this.commitLearningWriteSet(records);
	}

	private async commitLearningWriteSet(records: LearningRecordWriteSet): Promise<void> {
		const writeSet: SessionWriteSet = {
			cardUpdates: [],
			spellingAttempts: [],
			...records,
		};
		await this.enqueueOperation(async () => {
			await this.commitDocument(
				() => this.buildWriteSetCandidate(writeSet, this.watermarkSeq),
				{ mergePendingJournal: true },
			);
			this.publishRevision();
		});
	}

	async commitSession(commit: SessionCommit): Promise<SessionCommitResult> {
		await this.loadDeckIndex();
		const writeSet = formatSessionCommit(commit);
		const missing = writeSet.cardUpdates.find(
			(update) => !this.deckIndex.findCardLocation(update.deckId, update.cardId),
		);
		if (missing) {
			return {
				kind: "rejected",
				reason: "card-missing",
				message: `Card ${missing.cardId} is no longer part of deck ${missing.deckId}`,
				retryable: true,
			};
		}
		if (
			writeSet.challengeProgress !== undefined &&
			JSON.stringify(this.challengeProgress) !==
				JSON.stringify(writeSet.expectedChallengeProgress ?? null)
		) {
			return {
				kind: "rejected",
				reason: "challenge-progress-changed",
				message: "Challenge progress changed; reopen the challenge to continue.",
				retryable: true,
			};
		}
		try {
			let receipt!: SessionPersistenceReceipt;
			await this.enqueueOperation(async () => {
				if (this.journal !== null && isPureJournalWriteSet(writeSet)) {
					receipt = await this.commitJournalTransition(this.journal, writeSet);
					return;
				}
				await this.commitDocument(
					() => this.buildWriteSetCandidate(writeSet, this.watermarkSeq),
					{ mergePendingJournal: true },
				);
				receipt = { challengeProgressRevision: this.challengeProgressRevision };
				this.publishRevision();
			});
			return { kind: "applied", receipt };
		} catch (error) {
			if (error instanceof FlashcardPersistenceError) {
				return { kind: "failed", message: error.message, retryable: error.retryable };
			}
			return {
				kind: "failed",
				message: error instanceof Error ? error.message : "Session commit failed",
				retryable: false,
			};
		}
	}

	/** Builds a full-document candidate for non-pure commits and journal fallbacks. */
	private buildWriteSetCandidate(
		transition: SessionWriteSet,
		journalSeq: number,
	): AuthorityCandidate {
		if (
			transition.expectedChallengeProgress !== undefined &&
			JSON.stringify(this.challengeProgress) !==
				JSON.stringify(transition.expectedChallengeProgress)
		) {
			throw new FlashcardPersistenceError(
				"invariant-violated",
				"Challenge progress changed; reopen the challenge to continue.",
				true,
			);
		}
		const nextDecks = this.deckIndex.cloneDecksForTransition(transition);
		const committedCards = this.getCommittedCardStates();
		let nextCards = committedCards;
		const nextSpellingProgress = cloneSpellingProgress(this.spellingProgress);
		const nextChallengeProgress =
			transition.challengeProgress === undefined
				? this.challengeProgress
					? cloneChallengeProgress(this.challengeProgress)
					: null
				: cloneChallengeProgress(transition.challengeProgress);
		const updatedDeckIds = new Set<string>();
		const occurredAt =
			transition.learningActivity?.occurredAt ?? transition.historyEntries[0]?.occurredAt;
		const now = occurredAt === undefined ? new Date() : new Date(occurredAt);
		for (const update of transition.cardUpdates) {
			const location = this.deckIndex.findCardLocation(
				update.deckId,
				update.cardId,
				nextDecks,
			);
			if (!location) continue;
			updatedDeckIds.add(location.deckId);
			const updatedCard = {
				...location.deck.cards[location.cardIndex]!,
				fsrsCard: update.fsrsCard,
			};
			location.deck.cards[location.cardIndex] = updatedCard;
			if (nextCards) {
				// Copy on the first actual update; unchanged transitions share the record.
				if (nextCards === committedCards) nextCards = { ...committedCards };
				nextCards[updatedCard.id] = this.getPersistedCardLearningState(updatedCard);
			}
		}
		for (const deckId of transition.incrementStudyCountFor) {
			const deck = nextDecks.get(deckId);
			if (!deck) continue;
			deck.studyCount++;
			deck.lastStudied = now.toISOString();
		}
		for (const attempt of transition.spellingAttempts) {
			applySpellingAttempt(
				nextSpellingProgress,
				attempt.cardId,
				attempt.correct,
				attempt.attemptedAt,
			);
		}
		const nextHistory = appendStudyHistory(this.studyHistory, transition.historyEntries, now);
		const nextActivity = transition.learningActivity
			? this.dailyLearningActivity.record(transition.learningActivity)
			: this.dailyLearningActivity;
		return {
			learning: this.buildLearningState(
				nextDecks,
				nextHistory,
				nextSpellingProgress,
				this.continuity,
				nextActivity,
				nextChallengeProgress,
				nextCards,
				Math.max(journalSeq, this.watermarkSeq),
			),
			install: () => {
				this.deckIndex.setDecks(nextDecks);
				this.studyHistory = nextHistory;
				this.spellingProgress = nextSpellingProgress;
				this.dailyLearningActivity = nextActivity;
				this.installChallengeProgress(nextChallengeProgress);
				for (const deckId of updatedDeckIds) {
					this.deckIndex.refreshDeckDueTimes(deckId, nextDecks);
				}
			},
		};
	}

	createContinuityStateStore(): ContinuityStateStore {
		return {
			load: async (): Promise<CardIdentityContinuityState> => {
				await this.loadDeckIndex();
				return {
					configuredTags: [...this.settings.flashcardTags],
					...(this.deckIndex.hasAvailableTagsSnapshot()
						? { availableTags: this.deckIndex.getAvailableTags() }
						: {}),
					decks: new Map(this.deckIndex.getDecksMap()),
					continuity: cloneContinuityState(this.continuity),
				};
			},
			commit: async (state: CardIdentityContinuityState): Promise<void> => {
				await this.loadDeckIndex();
				await this.enqueueOperation(async () => {
					const change = state.change;
					let cacheDecks: ReadonlyMap<string, Deck> | null = null;
					let cacheTags: readonly string[] = [];
					// Merge any pending journal first so this full-document build and later
					// replays stay consistent.
					await this.commitDocument(
						() => {
							const previousDecks = this.deckIndex.getDecksMap();
							const nextDecks = this.rebaseContinuityDecks(state, previousDecks);
							if (change?.unreadablePaths?.length) {
								retainUnindexedLearning(
									nextDecks,
									previousDecks,
									state.continuity.sources,
									LEARNING_PLACEHOLDER_DECK_ID,
								);
							}
							const nextAvailableTags = [
								...(state.availableTags ?? this.deckIndex.getAvailableTags()),
							];
							const nextSpellingProgress = cloneSpellingProgress(
								this.spellingProgress,
							);
							this.pruneSpellingProgress(
								previousDecks,
								nextDecks,
								nextSpellingProgress,
							);
							const nextContinuity = cloneContinuityState(state.continuity);
							const previousTags = this.deckIndex.getAvailableTags();
							const hadTagsSnapshot = this.deckIndex.hasAvailableTagsSnapshot();
							const decksChanged =
								Boolean(
									change?.changedDeckIds.length || change?.removedDeckIds.length,
								) || !sameDeckObjects(previousDecks, nextDecks);
							// Unchanged decks mean the persisted card baseline still applies, so
							// the learning document does not need a full card-record rebuild.
							const committedCards = decksChanged
								? undefined
								: this.getCommittedCardStates();
							return {
								learning: this.buildLearningState(
									nextDecks,
									this.studyHistory,
									nextSpellingProgress,
									nextContinuity,
									this.dailyLearningActivity,
									this.challengeProgress,
									committedCards,
								),
								install: () => {
									const tagsChanged = change
										? change.tagsChanged
										: !hadTagsSnapshot ||
											!stringArrayEquals(previousTags, nextAvailableTags);
									this.deckIndex.installSynchronizedDecks(
										nextDecks,
										nextAvailableTags,
										decksChanged,
									);
									this.spellingProgress = nextSpellingProgress;
									this.continuity = nextContinuity;
									if (decksChanged || tagsChanged) {
										cacheDecks = nextDecks;
									}
									cacheTags = nextAvailableTags;
								},
							};
						},
						{ skipUnchanged: true, mergePendingJournal: true },
					);
					this.publishRevision();
					if (cacheDecks) this.deckIndex.scheduleCacheWrite(cacheDecks, cacheTags);
				});
			},
		};
	}

	/** Source I/O runs outside the learning queue. Rebase each retry on committed learning. */
	private rebaseContinuityDecks(
		state: CardIdentityContinuityState,
		currentDecks: ReadonlyMap<string, Deck>,
	): Map<string, Deck> {
		const nextDecks = new Map(state.decks);
		const pendingJournal = state.continuity.journal;
		const completedJournal = pendingJournal ? null : this.continuity.journal;
		if (!state.change && !pendingJournal && !completedJournal) return nextDecks;

		const changedDeckIds = new Set(
			state.change?.changedDeckIds ?? completedJournal?.sources.map((source) => source.path),
		);
		const oldIdsByDeck = new Map<string, Map<string, string>>();
		if (completedJournal?.type === "migration") {
			for (const source of completedJournal.sources) {
				oldIdsByDeck.set(
					source.path,
					new Map(
						Object.entries(source.identityMap).map(([before, after]) => [
							after,
							before,
						]),
					),
				);
			}
		}
		const persistedCards = this.persistedLearning?.cards;
		let schedules: Map<string, Card> | undefined;
		for (const [deckId, deck] of nextDecks) {
			const current = currentDecks.get(deckId);
			if (!changedDeckIds.has(deckId) && current && (current.tag || !deck.tag)) {
				// An authority retry can restore a tag-less placeholder if the cache is missing.
				// Reuse complete unchanged decks and their cached serializations.
				nextDecks.set(deckId, current);
				continue;
			}
			if (!schedules) {
				schedules = new Map();
				for (const currentDeck of currentDecks.values()) {
					for (const card of currentDeck.cards) schedules.set(card.id, card.fsrsCard);
				}
			}
			const latestSchedules = schedules;
			const oldIds = oldIdsByDeck.get(deckId);
			const cards = deck.cards.map((card) => {
				const id = oldIds?.get(card.id) ?? card.id;
				const persisted = persistedCards?.[id];
				const latest =
					latestSchedules.get(id) ??
					(persisted && this.codec.decodeFsrsCard(persisted.fsrsCard));
				return latest && latest !== card.fsrsCard ? { ...card, fsrsCard: latest } : card;
			});
			nextDecks.set(deckId, {
				...deck,
				cards,
				studyCount: current?.studyCount ?? deck.studyCount,
				lastStudied: current ? current.lastStudied : deck.lastStudied,
			});
		}
		return nextDecks;
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.cancelIdleMerge();
		if (this.pendingJournal.length > 0) {
			// A confirmed answer must not stay only in memory: merge it best-effort.
			void this.flushJournalOnDispose();
		}
		this.unsubscribeAuthority();
		this.authority.dispose?.();
		this.revisionListeners.clear();
		this.sourceChangeListeners.clear();
		this.deckIndex.dispose();
	}

	private handleAuthorityChange(change: FlashcardAuthorityChange): Promise<void> {
		if (this.disposed) return Promise.resolve();
		if (change.kind === "settings") {
			// A settings-only commit leaves the learning partition untouched. Apply the
			// new slice and scheduler without re-deserializing every card and deck.
			return this.enqueueOperation(async () => {
				await this.tryMergeJournal();
				const settings = await this.authority.readSettings();
				this.settings = structuredClone(settings);
				this.scheduler = new FSRSScheduler(this.settings);
				// Eligibility and effective study settings derive from the slice.
				this.deckIndex.bumpDeckStructureRevision();
				this.publishRevision();
			});
		}
		return this.enqueueOperation(async () => {
			// Merge locally confirmed answers before adopting an externally changed
			// document. A conflict here replays the journal on the restored state.
			await this.tryMergeJournal();
			await this.restoreAuthority(false);
			this.dataLoaded = true;
			this.publishRevision();
		});
	}

	private async restoreAuthority(initial: boolean): Promise<void> {
		let snapshot: FlashcardAuthoritySnapshot;
		try {
			snapshot = await this.authority.read();
			// A restore adopts the version it read, so a later conflict retry commits
			// against the restored document rather than the stale local version.
			this.authorityVersion = snapshot.version;
		} catch (error) {
			throw new FlashcardPersistenceError(
				"authority-read-failed",
				"Failed to read flashcard learning state",
				true,
				{ cause: error },
			);
		}

		this.settings = structuredClone(snapshot.settings);
		this.scheduler = new FSRSScheduler(this.settings);

		if (snapshot.content.kind === "legacy") {
			this.restoreLegacyDocument(snapshot.content.document);
			const learning = this.buildLearningState(
				this.deckIndex.getDecksMap(),
				this.studyHistory,
				this.spellingProgress,
				this.continuity,
			);
			try {
				const receipt = await this.authority.commit(this.authorityVersion, {
					learning,
					discardLegacy: true,
				});
				this.authorityVersion = receipt.version;
				this.persistedLearning = learning;
				this.persistedCardDecks = this.deckIndex.getDecksMap();
			} catch (error) {
				throw new FlashcardPersistenceError(
					"migration-failed",
					"Failed to migrate legacy flashcard learning state",
					true,
					{ cause: error },
				);
			}
			await this.replayJournal();
			this.deckIndex.scheduleCacheWrite(
				this.deckIndex.getDecksMap(),
				this.deckIndex.getAvailableTags(),
			);
			return;
		}

		const learning = snapshot.content.learning ?? emptyLearningState();
		await this.restoreLearningState(learning);
		// Reapply answers that were durable in the journal but never merged into the
		// restored document (crash, interrupted merge, or external Sync reload).
		await this.replayJournal();
		this.persistedLearning = snapshot.content.learning;
		if (!initial && !this.dataLoaded) return;
	}

	private async restoreLearningState(learning: LearningStateDocument): Promise<void> {
		this.persistedCardDecks = null;
		this.resetJournal(normalizeJournalSeq(learning.journalSeq));
		this.journalWriters = learning.journalWriters;
		this.deckIndexLoaded = false;
		this.codec.reset();
		this.deckIndex.clear();
		this.persistedCardStateCache = new WeakMap();
		const cache = this.deckIndexRequested ? await this.deckIndex.loadCache() : null;
		if (cache) this.deckIndex.restoreFromCache(cache, learning);
		else this.deckIndex.restorePlaceholders(learning);
		this.studyHistory = (learning.studyHistory ?? []).map((entry) => ({ ...entry }));
		this.dailyLearningActivity = restoreDailyLearningActivity(learning.dailyLearningActivities);
		this.spellingProgress = normalizeSpellingProgress(learning.spellingProgress);
		this.installChallengeProgress(normalizeChallengeProgress(learning.challengeProgress));
		this.continuity = cloneContinuityState(learning.continuity);
		this.deckIndex.refreshDerivedState();
		this.deckIndexLoaded = this.deckIndexRequested || !this.deckIndex.hasCacheStore;
	}

	private restoreLegacyDocument(legacy: LegacyFlashcardDocument): void {
		this.resetJournal(0);
		const decodedDecks = Object.entries(legacy.decks).map(([id, deck]) => [
			id,
			this.codec.decodeDeck(deck),
		]) as [string, Deck][];
		this.deckIndex.restoreLegacyDecks(decodedDecks);
		this.studyHistory = [...(legacy.studyHistory ?? [])];
		this.dailyLearningActivity = restoreDailyLearningActivity(undefined);
		this.spellingProgress = normalizeSpellingProgress(legacy.spellingProgress);
		this.installChallengeProgress(null);
		this.continuity = cloneContinuityState(legacy.continuity);
		this.deckIndex.installSynchronizedDecks(
			new Map(decodedDecks),
			Array.isArray(legacy.availableTags)
				? legacy.availableTags.filter((tag): tag is string => typeof tag === "string")
				: [],
			true,
		);
		this.deckIndexLoaded = true;
	}

	private decodeJournalCardUpdates(
		entries: readonly SessionJournalEntry[],
	): { deckId: string; cardId: string; fsrsCard: Card }[] {
		const cardUpdates: { deckId: string; cardId: string; fsrsCard: Card }[] = [];
		for (const entry of entries) {
			if (entry.kind !== "card-update") continue;
			cardUpdates.push({
				deckId: entry.cardUpdate.deckId,
				cardId: entry.cardUpdate.cardId,
				fsrsCard: this.codec.decodeFsrsCard(entry.cardUpdate.fsrsCard),
			});
		}
		return cardUpdates;
	}

	private applyJournalCardUpdatesToMemory(entries: readonly SessionJournalEntry[]): void {
		const cardUpdates = this.decodeJournalCardUpdates(entries);
		if (cardUpdates.length > 0) {
			this.deckIndex.applyCardUpdates(cardUpdates);
		}
	}

	private applyJournalEntriesToMemory(entries: readonly SessionJournalEntry[]): void {
		const cardUpdates = this.decodeJournalCardUpdates(entries);
		const spellingAttempts: {
			cardId: string;
			correct: boolean;
			attemptedAt: number;
		}[] = [];
		for (const entry of entries) {
			if (entry.kind !== "spelling-attempt") continue;
			spellingAttempts.push({
				cardId: entry.spellingAttempt.cardId,
				correct: entry.spellingAttempt.correct,
				attemptedAt: entry.spellingAttempt.attemptedAt,
			});
		}
		if (cardUpdates.length === 0 && spellingAttempts.length === 0) return;
		this.applyWriteSetToMemory(cardUpdates, spellingAttempts);
	}

	/** Installs a pure write set without building the persisted learning document. */
	private applyWriteSetToMemory(
		cardUpdates: readonly { deckId: string; cardId: string; fsrsCard: Card }[],
		spellingAttempts: readonly { cardId: string; correct: boolean; attemptedAt: number }[],
	): void {
		if (cardUpdates.length > 0) {
			this.deckIndex.applyCardUpdates(cardUpdates);
		}
		if (spellingAttempts.length > 0) {
			const nextSpellingProgress = cloneSpellingProgress(this.spellingProgress);
			for (const attempt of spellingAttempts) {
				applySpellingAttempt(
					nextSpellingProgress,
					attempt.cardId,
					attempt.correct,
					attempt.attemptedAt,
				);
			}
			this.spellingProgress = nextSpellingProgress;
		}
	}

	private buildLearningState(
		decks: ReadonlyMap<string, Deck>,
		studyHistory: StudyHistoryEntry[],
		spellingProgress: Record<string, SpellingCardProgress>,
		continuity: PersistedCardIdentityContinuityState = this.continuity,
		dailyLearningActivity: DailyLearningActivity = this.dailyLearningActivity,
		challengeProgress: ChallengeProgress | null = this.challengeProgress,
		committedCards?: Record<string, PersistedCardLearningState>,
		journalSeq: number = this.watermarkSeq,
	): LearningStateDocument {
		const cards: Record<string, PersistedCardLearningState> = committedCards ?? {};
		const persistedDecks: Record<string, PersistedDeckLearningState> = {};

		for (const [deckId, deck] of decks) {
			if (deckId !== LEARNING_PLACEHOLDER_DECK_ID) {
				persistedDecks[deckId] = {
					studyCount: deck.studyCount,
					lastStudied: deck.lastStudied,
				};
			}
			if (!committedCards) {
				for (const card of deck.cards) {
					const cardState = this.getPersistedCardLearningState(card);
					cards[card.id] =
						deck.tag === "" && card.sourceFile
							? { ...cardState, sourceFile: card.sourceFile }
							: cardState;
				}
			}
		}

		const journalWriters = mergedJournalWriters(this.journalWriters, this.pendingJournal);
		return {
			...(journalWriters ? { journalWriters } : {}),
			cards,
			decks: persistedDecks,
			studyHistory: studyHistory.map((entry) => ({ ...entry })),
			dailyLearningActivities: dailyLearningActivity.toDocument(),
			spellingProgress: { ...spellingProgress },
			...(challengeProgress
				? { challengeProgress: cloneChallengeProgress(challengeProgress) }
				: {}),
			continuity: cloneContinuityState(continuity),
			...(journalSeq > 0 ? { journalSeq } : {}),
		};
	}

	private getPersistedCardLearningState(card: FlashCard): PersistedCardLearningState {
		const cached = this.persistedCardStateCache.get(card);
		if (cached) return cached;
		const state: PersistedCardLearningState = {
			fsrsCard: this.codec.fsrsCard(card.fsrsCard),
		};
		this.persistedCardStateCache.set(card, state);
		return state;
	}

	private pruneSpellingProgress(
		previousDecks: ReadonlyMap<string, Deck>,
		nextDecks: ReadonlyMap<string, Deck>,
		progress: Record<string, SpellingCardProgress>,
	): void {
		const availableIdentities = new Set<string>();
		for (const deck of nextDecks.values()) {
			for (const card of deck.cards) {
				availableIdentities.add(card.id);
			}
		}
		for (const deck of previousDecks.values()) {
			for (const card of deck.cards) {
				if (!availableIdentities.has(card.id)) {
					delete progress[card.id];
				}
			}
		}
	}

	private enqueueOperation(operation: () => Promise<void>): Promise<void> {
		const pending = this.operationTail.then(async () => {
			if (this.disposed) {
				throw new FlashcardPersistenceError(
					"disposed",
					"Flashcard persistence is disposed",
					false,
				);
			}
			await operation();
		});
		this.operationTail = pending.then(
			() => undefined,
			() => undefined,
		);
		return pending;
	}

	private async commitDocument(
		build: () => AuthorityCandidate,
		options: {
			skipUnchanged?: boolean;
			mergePendingJournal?: boolean;
		} = {},
	): Promise<void> {
		if (options.mergePendingJournal && this.journal && this.hasUnmergedJournal()) {
			await this.mergeJournalNow();
		}
		await this.commitAuthorityCandidate(build, options.skipUnchanged ?? false);
	}

	private async commitAuthorityCandidate(
		build: () => AuthorityCandidate,
		skipUnchanged = false,
	): Promise<void> {
		for (let attempt = 0; attempt < 3; attempt++) {
			const candidate = build();
			// Continuity also refreshes source-derived decks and tags. Install those
			// even when the durable learning document needs no replacement.
			if (
				skipUnchanged &&
				equalLearningDocument(candidate.learning, this.persistedLearning)
			) {
				candidate.install();
				this.persistedCardDecks = this.deckIndex.getDecksMap();
				return;
			}
			try {
				const receipt = await this.authority.commit(this.authorityVersion, {
					learning: candidate.learning,
				});
				this.authorityVersion = receipt.version;
				this.persistedLearning = candidate.learning;
				this.journalWriters = candidate.learning.journalWriters;
				candidate.install();
				this.persistedCardDecks = this.deckIndex.getDecksMap();
				return;
			} catch (error) {
				if (error instanceof FlashcardAuthorityConflictError && attempt < 2) {
					await this.restoreAuthority(false);
					continue;
				}
				throw new FlashcardPersistenceError(
					error instanceof FlashcardAuthorityConflictError
						? "conflict-exhausted"
						: "authority-write-failed",
					"Failed to persist flashcard learning state",
					error instanceof FlashcardAuthorityConflictError,
					{ cause: error },
				);
			}
		}
	}

	private getCommittedCardStates(): Record<string, PersistedCardLearningState> | undefined {
		if (this.pendingJournal.length > 0) return undefined;
		// Restored/cache-hydrated decks may contain identities absent from learning.
		// Only reuse a baseline established by a complete successful build/install.
		return this.persistedCardDecks === this.deckIndex.getDecksMap()
			? this.persistedLearning?.cards
			: undefined;
	}

	private hasUnmergedJournal(): boolean {
		return this.pendingJournal.length > 0 || this.journalFileDirty;
	}

	private resetJournal(watermark: number): void {
		this.watermarkSeq = watermark;
		this.journalWriters = undefined;
		this.lastWrittenSeq = watermark;
		this.pendingJournal = [];
		this.journalFileDirty = false;
		this.cancelIdleMerge();
	}

	private async replayJournal(): Promise<void> {
		this.pendingJournal = [];
		this.lastWrittenSeq = this.watermarkSeq;
		this.journalFileDirty = false;
		this.cancelIdleMerge();
		const journal = this.journal;
		if (!journal) return;
		let entries: SessionJournalEntry[];
		try {
			entries = await journal.load();
		} catch (error) {
			// The journal is a durability aid; a read failure must never block startup.
			this.journalFileDirty = true;
			console.warn("Failed to read the local session journal:", error);
			return;
		}
		const pending = this.filterPendingJournalEntries(entries);
		this.lastWrittenSeq = entries.reduce(
			(maximum, entry) => Math.max(maximum, entry.seq),
			this.watermarkSeq,
		);
		if (pending.length === 0) {
			if (entries.length > 0) await this.clearJournalFile();
			return;
		}
		this.pendingJournal = pending;
		this.journalFileDirty = true;
		this.applyJournalEntriesToMemory(pending);
	}

	private async mergeJournalNow(): Promise<void> {
		const journal = this.journal;
		if (!journal) return;
		this.cancelIdleMerge();
		const entries = await journal.load();
		const pending = this.filterPendingJournalEntries(entries);
		if (pending.length === 0) {
			if (entries.length > 0 || this.journalFileDirty) await this.clearJournalFile();
			this.pendingJournal = [];
			return;
		}
		const appliedSequences = new Set(this.pendingJournal.map((entry) => entry.seq));
		const unseen = pending.filter((entry) => !appliedSequences.has(entry.seq));
		if (unseen.length > 0) this.applyJournalEntriesToMemory(unseen);
		this.pendingJournal = pending;
		const highestWritten = entries.reduce(
			(maximum, entry) => Math.max(maximum, entry.seq),
			Math.max(this.watermarkSeq, this.lastWrittenSeq),
		);
		const mergeWatermark = Math.max(highestWritten, this.watermarkSeq);
		await this.commitAuthorityCandidate(() => {
			// A conflict retry reloads both files. Never acknowledge an unreadable journal.
			if (this.journalFileDirty && !this.pendingJournal.length)
				throw new Error("Session journal unavailable during merge");
			return {
				learning: this.buildLearningState(
					this.deckIndex.getDecksMap(),
					this.studyHistory,
					this.spellingProgress,
					this.continuity,
					this.dailyLearningActivity,
					this.challengeProgress,
					this.getCommittedCardStates(),
					Math.max(mergeWatermark, this.watermarkSeq),
				),
				install: () => {},
			};
		});
		await this.adoptJournalFromDocument(mergeWatermark);
	}

	private async tryMergeJournal(): Promise<boolean> {
		if (!this.journal || !this.hasUnmergedJournal()) return true;
		try {
			await this.mergeJournalNow();
			return true;
		} catch (error) {
			console.warn("Failed to merge the local session journal into data.json:", error);
			return false;
		}
	}

	private async commitJournalTransition(
		journal: SessionJournalStore,
		transition: SessionWriteSet,
	): Promise<SessionPersistenceReceipt> {
		const finish = (): SessionPersistenceReceipt => {
			const receipt = { challengeProgressRevision: this.challengeProgressRevision };
			this.publishRevision();
			return receipt;
		};
		if (this.journalFileDirty && this.pendingJournal.length === 0) {
			try {
				await this.mergeJournalNow();
			} catch (error) {
				console.warn(
					"Failed to settle the local session journal; committing the full document instead:",
					error,
				);
				await this.commitAuthorityCandidate(() =>
					this.buildWriteSetCandidate(transition, this.watermarkSeq),
				);
				return finish();
			}
		}
		const entries = this.createJournalEntries(transition);
		try {
			await journal.append(entries);
		} catch (error) {
			console.warn(
				"Failed to append to the local session journal; committing the full document instead:",
				error,
			);
			const adoptedSeq = this.lastWrittenSeq;
			await this.commitAuthorityCandidate(() =>
				this.buildWriteSetCandidate(transition, Math.max(adoptedSeq, this.watermarkSeq)),
			);
			await this.adoptJournalFromDocument(adoptedSeq);
			return finish();
		}
		const highest = entries[entries.length - 1]?.seq;
		if (highest !== undefined) this.lastWrittenSeq = Math.max(this.lastWrittenSeq, highest);
		this.pendingJournal.push(...entries);
		this.journalFileDirty = true;
		this.applyJournalEntriesToMemory(entries);
		this.scheduleIdleMerge();
		const receipt = finish();
		if (this.pendingJournal.length >= this.flushThreshold) {
			try {
				await this.mergeJournalNow();
			} catch (error) {
				console.warn("Failed to merge the session journal into data.json:", error);
			}
		}
		return receipt;
	}

	private filterPendingJournalEntries(
		entries: readonly SessionJournalEntry[],
	): SessionJournalEntry[] {
		const receipts = new Map(this.journalWriters);
		return entries
			.filter(
				(entry) =>
					entry.seq >
					(entry.writer ? (receipts.get(entry.writer) ?? 0) : this.watermarkSeq),
			)
			.sort((left, right) => left.seq - right.seq);
	}

	private async adoptJournalFromDocument(watermark: number): Promise<void> {
		this.watermarkSeq = Math.max(this.watermarkSeq, watermark);
		this.lastWrittenSeq = Math.max(this.lastWrittenSeq, watermark);
		this.pendingJournal = [];
		await this.clearJournalFile();
	}

	private cancelIdleMerge(): void {
		if (this.idleTimer === null) return;
		this.timer.clearTimeout(this.idleTimer);
		this.idleTimer = null;
	}

	private scheduleIdleMerge(): void {
		this.cancelIdleMerge();
		if (this.disposed || this.pendingJournal.length === 0) return;
		this.idleTimer = this.timer.setTimeout(() => {
			this.idleTimer = null;
			if (this.disposed) return;
			void this.enqueueOperation(() => this.mergeJournalNow()).catch((error: unknown) => {
				console.warn("Failed to merge the local session journal into data.json:", error);
			});
		}, this.idleFlushMilliseconds);
	}

	private async clearJournalFile(): Promise<void> {
		const journal = this.journal;
		this.cancelIdleMerge();
		if (!journal) return;
		try {
			await journal.clear();
			this.journalFileDirty = false;
		} catch (error) {
			this.journalFileDirty = true;
			console.warn("Failed to truncate the local session journal:", error);
		}
	}

	private async flushJournalOnDispose(): Promise<void> {
		try {
			await this.operationTail;
			await this.mergeJournalNow();
		} catch (error) {
			console.warn("Failed to merge the local session journal during disposal:", error);
		}
	}

	private createJournalEntries(transition: SessionWriteSet): SessionJournalEntry[] {
		const at = Date.now();
		const writer = (this.journalWriter ??= crypto
			.getRandomValues(new Uint32Array(4))
			.join("-"));
		let seq = this.lastWrittenSeq;
		const entries: SessionJournalEntry[] = [];
		for (const update of transition.cardUpdates) {
			entries.push({
				seq: ++seq,
				writer,
				at,
				kind: "card-update",
				cardUpdate: {
					deckId: update.deckId,
					cardId: update.cardId,
					fsrsCard: this.codec.fsrsCard(update.fsrsCard),
				},
			});
		}
		for (const attempt of transition.spellingAttempts) {
			entries.push({
				seq: ++seq,
				writer,
				at,
				kind: "spelling-attempt",
				spellingAttempt: {
					cardId: attempt.cardId,
					correct: attempt.correct,
					attemptedAt: attempt.attemptedAt,
				},
			});
		}
		return entries;
	}

	private publishRevision(): void {
		if (this.disposed) return;
		this.revision++;
		for (const listener of this.revisionListeners) {
			try {
				listener();
			} catch (error) {
				console.error(
					"Failed to publish a committed flashcard repository revision:",
					error,
				);
			}
		}
		const deckStructureRevision = this.deckIndex.getDeckStructureRevision();
		const challengeProgressRevision = this.challengeProgressRevision;
		if (
			deckStructureRevision === this.announcedStructureRevision &&
			challengeProgressRevision === this.announcedChallengeProgressRevision
		) {
			return;
		}
		this.announcedStructureRevision = deckStructureRevision;
		this.announcedChallengeProgressRevision = challengeProgressRevision;
		const change: SessionSourceChange = {
			deckStructureRevision,
			challengeProgressRevision,
		};
		for (const listener of this.sourceChangeListeners) {
			try {
				listener(change);
			} catch (error) {
				console.error("Failed to publish a committed flashcard source change:", error);
			}
		}
	}
}
