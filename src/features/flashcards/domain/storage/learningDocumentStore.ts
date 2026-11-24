import type { Deck } from "../../../../core/shared/types";
import type { FlashcardStudySettings } from "../../settings/slice";
import type { SessionSourceChange } from "../sessions/sessionPersistence";
import { CardCodec } from "./cardCodec";
import {
	FlashcardAuthorityConflictError,
	FlashcardPersistenceError,
	type FlashcardAuthority,
	type FlashcardAuthorityChange,
	type FlashcardAuthoritySnapshot,
	type LearningStateDocument,
	type PersistedCardLearningState,
} from "./persistenceTypes";
import type { SessionWriteSet } from "./sessionCommitFormat";
import {
	realSessionJournalTimer,
	type SessionJournalEntry,
	type SessionJournalStore,
	type SessionJournalTimer,
} from "./sessionJournal";

const DEFAULT_FLUSH_THRESHOLD = 128;
const DEFAULT_IDLE_FLUSH_MILLISECONDS = 3_000;

/** Compare JSON learning values structurally; record insertion order is irrelevant. */
export function equalLearningValue(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
		return false;
	}
	const leftIsArray = Array.isArray(left);
	const rightIsArray = Array.isArray(right);
	if (leftIsArray || rightIsArray) {
		if (!leftIsArray || !rightIsArray) return false;
		const leftArr = left as readonly unknown[];
		const rightArr = right as readonly unknown[];
		const len = leftArr.length;
		if (len !== rightArr.length) return false;
		for (let index = 0; index < len; index++) {
			if (!equalLearningValue(leftArr[index], rightArr[index])) return false;
		}
		return true;
	}
	const leftRecord = left as Record<string, unknown>;
	const rightRecord = right as Record<string, unknown>;
	const leftKeys = Object.keys(leftRecord);
	const rightKeys = Object.keys(rightRecord);
	const len = leftKeys.length;
	if (len !== rightKeys.length) return false;
	for (let index = 0; index < len; index++) {
		const key = leftKeys[index]!;
		if (!Object.prototype.hasOwnProperty.call(rightRecord, key)) return false;
		if (!equalLearningValue(leftRecord[key], rightRecord[key])) return false;
	}
	return true;
}

/**
 * Compares two LearningStateDocument instances by comparing smaller/faster
 * partitions first, checking cards only when all other metadata matches.
 */
export function equalLearningDocument(
	left: LearningStateDocument | undefined,
	right: LearningStateDocument | undefined,
): boolean {
	if (left === right) return true;
	if (!left || !right) return false;
	if (left.journalSeq !== right.journalSeq) return false;
	if (!equalLearningValue(left.continuity, right.continuity)) return false;
	if (!equalLearningValue(left.challengeProgress, right.challengeProgress)) return false;
	if (!equalLearningValue(left.decks, right.decks)) return false;
	if (!equalLearningValue(left.spellingProgress, right.spellingProgress)) return false;
	if (!equalLearningValue(left.studyHistory, right.studyHistory)) return false;
	if (!equalLearningValue(left.dailyLearningActivities, right.dailyLearningActivities))
		return false;
	if (!equalLearningValue(left.cards, right.cards)) return false;
	return true;
}

export interface AuthorityCandidate {
	learning: LearningStateDocument;
	install(): void;
}

interface LearningDocumentStoreOptions {
	authority: FlashcardAuthority;
	codec?: CardCodec;
	onAuthorityChange: (change: FlashcardAuthorityChange) => void | Promise<void>;
	/** Restores the owner's memory from the authority after a version race. */
	onConflict: () => Promise<void>;
	/** Returns the owner's current deck map for persisted-card baseline tracking. */
	getDecksMap: () => ReadonlyMap<string, Deck>;
	/** Applies decoded journal entries to the owner's in-memory decks and spelling progress. */
	applyJournalEntries?: (
		entries: readonly SessionJournalEntry[],
		includeSpellingAttempts: boolean,
	) => void;
	/** Builds the durable learning snapshot recording `watermark` during a journal merge. */
	buildJournalMergeDocument?: (watermark: number) => LearningStateDocument;
	journal?: SessionJournalStore | null;
	journalFlushThreshold?: number;
	journalIdleFlushMilliseconds?: number;
	journalTimer?: SessionJournalTimer;
}

/**
 * Owns the durable learning document, its published revisions, and the local
 * per-answer write-ahead journal.
 *
 * The repository provides semantic candidate builders and in-memory application;
 * this module owns the serialized operation queue, version-conflict retries,
 * reusable persisted-card baseline, revision/subscription publication, journal
 * watermarks/append/merge/idle-flush lifecycle, and authority lifetime.
 */
export class LearningDocumentStore {
	private readonly codec: CardCodec;
	private readonly journal: SessionJournalStore | null;
	private readonly flushThreshold: number;
	private readonly idleFlushMilliseconds: number;
	private readonly timer: SessionJournalTimer;

	private authorityVersion = 0;
	private persistedLearning: LearningStateDocument | undefined;
	private persistedCardDecks: ReadonlyMap<string, Deck> | null = null;
	private revision = 0;
	private readonly revisionListeners = new Set<() => void>();
	private readonly sourceChangeListeners = new Set<(change: SessionSourceChange) => void>();
	private announcedStructureRevision = 0;
	private announcedChallengeProgressRevision = 0;
	private operationTail: Promise<void> = Promise.resolve();
	private disposed = false;
	private readonly unsubscribeAuthority: () => void;

	private watermarkSeq = 0;
	private lastWrittenSeq = 0;
	private pendingJournal: SessionJournalEntry[] = [];
	private journalFileDirty = false;
	private idleTimer: unknown = null;

	constructor(private readonly options: LearningDocumentStoreOptions) {
		this.codec = options.codec ?? new CardCodec();
		this.journal = options.journal ?? null;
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
			options.onAuthorityChange(change),
		);
	}

	get hasJournal(): boolean {
		return this.journal !== null;
	}

	/** Highest journal sequence already merged into the persisted learning document. */
	getJournalWatermark(): number {
		return this.watermarkSeq;
	}

	/** Highest journal sequence written in this process (pending entries included). */
	getLastWrittenJournalSeq(): number {
		return this.lastWrittenSeq;
	}

	getPendingJournalCount(): number {
		return this.pendingJournal.length;
	}

	hasUnmergedJournal(): boolean {
		return this.pendingJournal.length > 0 || this.journalFileDirty;
	}

	async read(): Promise<FlashcardAuthoritySnapshot> {
		const snapshot = await this.options.authority.read();
		// A restore adopts the version it read, so a later conflict retry commits
		// against the restored document rather than the stale local version.
		this.authorityVersion = snapshot.version;
		return snapshot;
	}

	readSettings(): Promise<FlashcardStudySettings> {
		return this.options.authority.readSettings();
	}

	getRevision(): number {
		return this.revision;
	}

	/** The learning document currently installed as the durable baseline. */
	getPersistedLearning(): LearningStateDocument | undefined {
		return this.persistedLearning;
	}

	subscribeRevision(listener: () => void): () => void {
		this.revisionListeners.add(listener);
		return () => this.revisionListeners.delete(listener);
	}

	subscribeSourceChanges(listener: (change: SessionSourceChange) => void): () => void {
		this.sourceChangeListeners.add(listener);
		return () => this.sourceChangeListeners.delete(listener);
	}

	/** Clears the reusable persisted-card baseline before a full restore. */
	clearBaseline(): void {
		this.persistedCardDecks = null;
	}

	/** Records the learning document adopted from an authority snapshot. */
	adoptPersistedLearning(learning: LearningStateDocument | undefined): void {
		this.persistedLearning = learning;
	}

	/** Records a complete baseline after a migration or successful commit. */
	recordBaseline(
		learning: LearningStateDocument,
		decks: ReadonlyMap<string, Deck> = this.options.getDecksMap(),
	): void {
		this.persistedLearning = learning;
		this.persistedCardDecks = decks;
	}

	/** Commits the migrated legacy document once, adopting its version. */
	async commitLegacy(learning: LearningStateDocument): Promise<void> {
		const receipt = await this.options.authority.commit(this.authorityVersion, {
			learning,
			discardLegacy: true,
		});
		this.authorityVersion = receipt.version;
	}

	/** Resets journal watermarks and pending state after a full snapshot restore. */
	resetJournal(watermark: number): void {
		this.watermarkSeq = watermark;
		this.lastWrittenSeq = watermark;
		this.pendingJournal = [];
		this.journalFileDirty = false;
		this.cancelIdleMerge();
	}

	/** Reapplies unmerged journal card states after the deck index is hydrated. */
	reapplyPendingJournal(includeSpellingAttempts: boolean): void {
		if (this.pendingJournal.length > 0) {
			this.options.applyJournalEntries?.(this.pendingJournal, includeSpellingAttempts);
		}
	}

	/** Rebuilds pending state from the journal after a full memory reset. */
	async replayJournal(): Promise<void> {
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
		const pending = entries
			.filter((entry) => entry.seq > this.watermarkSeq)
			.sort((left, right) => left.seq - right.seq);
		this.lastWrittenSeq = entries.reduce(
			(maximum, entry) => Math.max(maximum, entry.seq),
			this.watermarkSeq,
		);
		if (pending.length === 0) {
			// Entries at or below the persisted sequence were merged before a crash
			// interrupted the truncation; their answers are already in data.json.
			if (entries.length > 0) await this.clearJournalFile();
			return;
		}
		this.pendingJournal = pending;
		this.journalFileDirty = true;
		this.options.applyJournalEntries?.(pending, true);
	}

	/** Merges every journal entry above the persisted sequence into `data.json`. */
	async mergeJournalNow(): Promise<void> {
		const journal = this.journal;
		if (!journal) return;
		this.cancelIdleMerge();
		const entries = await journal.load();
		const pending = entries
			.filter((entry) => entry.seq > this.watermarkSeq)
			.sort((left, right) => left.seq - right.seq);
		if (pending.length === 0) {
			if (entries.length > 0 || this.journalFileDirty) await this.clearJournalFile();
			this.pendingJournal = [];
			return;
		}
		// Entries loaded from disk but not applied in this process (for example when
		// the startup read failed) still need to reach memory before the build.
		const appliedSequences = new Set(this.pendingJournal.map((entry) => entry.seq));
		const unseen = pending.filter((entry) => !appliedSequences.has(entry.seq));
		if (unseen.length > 0) this.options.applyJournalEntries?.(unseen, true);
		const highestWritten = entries.reduce(
			(maximum, entry) => Math.max(maximum, entry.seq),
			Math.max(this.watermarkSeq, this.lastWrittenSeq),
		);
		const mergeWatermark = Math.max(highestWritten, this.watermarkSeq);
		const buildMerge = this.options.buildJournalMergeDocument;
		if (!buildMerge) {
			throw new FlashcardPersistenceError(
				"invariant-violated",
				"Missing journal merge document builder",
				false,
			);
		}
		await this.commitAuthorityCandidate(() => ({
			learning: buildMerge(mergeWatermark),
			install: () => {},
		}));
		this.watermarkSeq = Math.max(this.watermarkSeq, mergeWatermark);
		this.lastWrittenSeq = Math.max(this.lastWrittenSeq, mergeWatermark);
		this.pendingJournal = [];
		await this.clearJournalFile();
	}

	async tryMergeJournal(): Promise<boolean> {
		if (!this.journal || !this.hasUnmergedJournal()) return true;
		try {
			await this.mergeJournalNow();
			return true;
		} catch (error) {
			console.warn("Failed to merge the local session journal into data.json:", error);
			return false;
		}
	}

	/**
	 * Commits one built learning document, optionally merging any pending journal
	 * first so full-document builds include earlier journaled answers.
	 */
	async commit(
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

	/**
	 * Persists one pure answer or spelling transition: appends to the local
	 * journal when available and falls back to a full document commit so a
	 * confirmed transition is never lost.
	 */
	async commitJournalTransition(
		transition: SessionWriteSet,
		buildFallback: (journalSeq: number) => AuthorityCandidate,
		onApplied?: () => void,
	): Promise<void> {
		const journal = this.journal;
		if (!journal) {
			await this.commitAuthorityCandidate(() => buildFallback(this.watermarkSeq));
			onApplied?.();
			return;
		}
		if (this.journalFileDirty && this.pendingJournal.length === 0) {
			try {
				await this.mergeJournalNow();
			} catch (error) {
				// The on-disk journal state is unknown (a restore read failed or an
				// interrupted truncation left merged lines). Settle it before allocating
				// new sequence numbers so entries cannot collide.
				console.warn(
					"Failed to settle the local session journal; committing the full document instead:",
					error,
				);
				await this.commitAuthorityCandidate(() => buildFallback(this.watermarkSeq));
				onApplied?.();
				return;
			}
		}
		const entries = this.createJournalEntries(transition);
		try {
			await journal.append(entries);
		} catch (error) {
			// Durability must not depend on the journal being writable.
			console.warn(
				"Failed to append to the local session journal; committing the full document instead:",
				error,
			);
			const adoptedSeq = this.lastWrittenSeq;
			await this.commitAuthorityCandidate(() =>
				buildFallback(Math.max(adoptedSeq, this.watermarkSeq)),
			);
			await this.adoptJournalFromDocument(adoptedSeq);
			onApplied?.();
			return;
		}
		const highest = entries[entries.length - 1]?.seq;
		if (highest !== undefined) this.lastWrittenSeq = Math.max(this.lastWrittenSeq, highest);
		this.pendingJournal.push(...entries);
		this.journalFileDirty = true;
		this.options.applyJournalEntries?.(entries, true);
		this.scheduleIdleMerge();
		onApplied?.();
		if (this.pendingJournal.length >= this.flushThreshold) {
			try {
				await this.mergeJournalNow();
			} catch (error) {
				// The answer is already durable in the journal. A failed merge keeps it
				// there for a later attempt instead of failing a confirmed commit.
				console.warn("Failed to merge the session journal into data.json:", error);
			}
		}
	}

	/**
	 * A pending journal already advanced card states in memory, so the persisted
	 * baseline no longer describes this deck snapshot.
	 */
	getCommittedCardStates(
		decks: ReadonlyMap<string, Deck> = this.options.getDecksMap(),
	): Record<string, PersistedCardLearningState> | undefined {
		if (this.pendingJournal.length > 0) return undefined;
		// Restored/cache-hydrated decks may contain identities absent from learning.
		// Only reuse a baseline established by a complete successful build/install.
		return this.persistedCardDecks === decks ? this.persistedLearning?.cards : undefined;
	}

	/** Publishes one revision and any source change the caller's revisions imply. */
	publishRevision(deckStructureRevision: number, challengeProgressRevision: number): void {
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
		if (
			deckStructureRevision === this.announcedStructureRevision &&
			challengeProgressRevision === this.announcedChallengeProgressRevision
		)
			return;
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

	enqueueOperation(operation: () => Promise<void>): Promise<void> {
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

	/** Resolves once every operation already queued has settled. */
	waitForOperations(): Promise<void> {
		return this.operationTail;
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
		this.options.authority.dispose?.();
		this.revisionListeners.clear();
		this.sourceChangeListeners.clear();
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
				this.persistedCardDecks = this.options.getDecksMap();
				return;
			}
			try {
				const receipt = await this.options.authority.commit(this.authorityVersion, {
					learning: candidate.learning,
				});
				this.authorityVersion = receipt.version;
				this.persistedLearning = candidate.learning;
				candidate.install();
				this.persistedCardDecks = this.options.getDecksMap();
				return;
			} catch (error) {
				if (error instanceof FlashcardAuthorityConflictError && attempt < 2) {
					await this.options.onConflict();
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
			// The answers are already in data.json; the next startup merge will drop
			// the stale duplicate lines instead of replaying them.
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
		let seq = this.lastWrittenSeq;
		const entries: SessionJournalEntry[] = [];
		for (const update of transition.cardUpdates) {
			entries.push({
				seq: ++seq,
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
}
