import { createEmptyCard } from "ts-fsrs";
import { describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_SETTINGS } from "../../../../../core/host/settingsSlices";
import type { Deck } from "../../../../../core/shared/types";
import {
	equalLearningDocument,
	equalLearningValue,
	LearningDocumentStore,
} from "../learningDocumentStore";
import type { LearningStateDocument } from "../persistenceTypes";
import type { SessionWriteSet } from "../sessionCommitFormat";
import type { SessionJournalEntry, SessionJournalStore } from "../sessionJournal";
import { MemoryFlashcardAuthority } from "./memoryFlashcardAuthority";

function emptyLearning(journalSeq?: number): LearningStateDocument {
	return {
		cards: {},
		decks: {},
		studyHistory: [],
		spellingProgress: {},
		continuity: { sources: {}, issues: [], journal: null },
		...(journalSeq && journalSeq > 0 ? { journalSeq } : {}),
	};
}

function decks(): Map<string, Deck> {
	return new Map([
		[
			"deck",
			{
				id: "deck",
				name: "Deck",
				filePath: "deck.md",
				tag: "#deck",
				cards: [],
				studyCount: 0,
				lastStudied: null,
			},
		],
	]);
}

function transition(): SessionWriteSet {
	return {
		cardUpdates: [
			{ deckId: "deck", cardId: "a", fsrsCard: createEmptyCard() },
			{ deckId: "deck", cardId: "b", fsrsCard: createEmptyCard() },
		],
		spellingAttempts: [{ cardId: "a", correct: true, attemptedAt: 5 }],
		incrementStudyCountFor: [],
		historyEntries: [],
	};
}

function fixture(options: { withJournal?: boolean; flushThreshold?: number } = {}) {
	const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
	let deckMap = decks();
	const file: SessionJournalEntry[] = [];
	const calls: string[] = [];
	const applied: { entries: SessionJournalEntry[]; includeSpelling: boolean }[] = [];
	const merges: number[] = [];
	let failMerge = false;
	const journal = {
		load: vi.fn(async () => [...file]),
		append: vi.fn(async (entries: readonly SessionJournalEntry[]) => {
			calls.push("journal:append");
			file.push(...entries);
		}),
		clear: vi.fn(async () => {
			calls.push("journal:clear");
			file.length = 0;
		}),
	} satisfies SessionJournalStore;
	let timerCallback: (() => void) | null = null;
	const timer = {
		setTimeout: vi.fn((callback: () => void) => {
			timerCallback = callback;
			return 1;
		}),
		clearTimeout: vi.fn(),
	};
	let store!: LearningDocumentStore;
	const onConflict = vi.fn(async () => {
		await store.read();
	});
	store = new LearningDocumentStore({
		authority,
		onAuthorityChange: () => {},
		onConflict,
		getDecksMap: () => deckMap,
		applyJournalEntries: (entries, includeSpelling) => {
			calls.push("apply");
			applied.push({ entries: [...entries], includeSpelling });
		},
		buildJournalMergeDocument: (watermark) => {
			if (failMerge) throw new Error("merge failed");
			calls.push(`merge:${watermark}`);
			merges.push(watermark);
			return emptyLearning(watermark);
		},
		journal: options.withJournal ? journal : null,
		journalFlushThreshold: options.flushThreshold,
		journalIdleFlushMilliseconds: 1_000,
		journalTimer: timer,
	});
	return {
		authority,
		store,
		deckMap,
		setDecksMap: (next: Map<string, Deck>) => {
			deckMap = next;
		},
		onConflict,
		journal,
		file,
		calls,
		applied,
		merges,
		timer,
		setFailMerge: (value: boolean) => {
			failMerge = value;
		},
		fireTimer: () => timerCallback?.(),
	};
}

function candidate(learning: LearningStateDocument) {
	const install = vi.fn();
	return { build: () => ({ learning, install }), install };
}

describe("LearningDocumentStore", () => {
	it("commits a candidate and records the deck baseline it describes", async () => {
		const { authority, store, deckMap } = fixture();
		const learning = emptyLearning();
		const { build, install } = candidate(learning);

		await store.commit(build);

		expect(install).toHaveBeenCalledOnce();
		expect(await authority.read()).toMatchObject({ version: 1 });
		expect(store.getCommittedCardStates(deckMap)).toBe(learning.cards);
		expect(store.getCommittedCardStates(new Map())).toBeUndefined();
	});

	it("retries a version conflict through the owner and installs on success", async () => {
		const { authority, store, onConflict } = fixture();
		authority.conflictNextCommit = true;
		const { build, install } = candidate(emptyLearning());

		await store.commit(build);

		expect(onConflict).toHaveBeenCalledOnce();
		expect(install).toHaveBeenCalledOnce();
		expect(await authority.read()).toMatchObject({ version: 2 });
	});

	it("installs an unchanged document without another authority commit", async () => {
		const { authority, store, deckMap } = fixture();
		const learning = emptyLearning();
		store.recordBaseline(learning, deckMap);
		const commit = vi.spyOn(authority, "commit");
		const { build, install } = candidate(learning);

		await store.commit(build, { skipUnchanged: true });

		expect(commit).not.toHaveBeenCalled();
		expect(install).toHaveBeenCalledOnce();
		expect(store.getCommittedCardStates(deckMap)).toBe(learning.cards);
	});

	it("publishes revisions and dedupes unchanged source changes", () => {
		const { store } = fixture();
		const revisions = vi.fn();
		const sources = vi.fn();
		store.subscribeRevision(revisions);
		store.subscribeSourceChanges(sources);

		store.publishRevision(2, 0);
		store.publishRevision(2, 0);
		store.publishRevision(3, 1);

		expect(revisions).toHaveBeenCalledTimes(3);
		expect(sources).toHaveBeenCalledTimes(2);
		expect(sources).toHaveBeenLastCalledWith({
			deckStructureRevision: 3,
			challengeProgressRevision: 1,
		});
	});

	it("serializes queued operations and rejects new work after dispose", async () => {
		const { store } = fixture();
		const order: string[] = [];
		const first = store.enqueueOperation(async () => {
			order.push("first");
		});
		const second = store.enqueueOperation(async () => {
			order.push("second");
		});
		await Promise.all([first, second]);
		expect(order).toEqual(["first", "second"]);

		store.dispose();
		await expect(store.enqueueOperation(async () => {})).rejects.toMatchObject({
			message: "Flashcard persistence is disposed",
		});
	});

	describe("session journal durability", () => {
		it("makes appends durable before applying in memory and invalidates baseline", async () => {
			const f = fixture({ withJournal: true });
			const baseline = emptyLearning();
			f.store.recordBaseline(baseline, f.deckMap);

			await f.store.commitJournalTransition(transition(), (seq) =>
				candidate(emptyLearning(seq)).build(),
			);

			expect(f.calls).toEqual(["journal:append", "apply"]);
			expect(f.file.map((entry) => entry.seq)).toEqual([1, 2, 3]);
			expect(f.store.getJournalWatermark()).toBe(0);
			expect(f.store.getLastWrittenJournalSeq()).toBe(3);
			expect(f.store.getPendingJournalCount()).toBe(3);
			expect(f.store.hasUnmergedJournal()).toBe(true);
			expect(f.store.getCommittedCardStates(f.deckMap)).toBeUndefined();
		});

		it("merges entries above the watermark and adopts the highest written sequence", async () => {
			const f = fixture({ withJournal: true });
			await f.store.commitJournalTransition(transition(), (seq) =>
				candidate(emptyLearning(seq)).build(),
			);

			await f.store.mergeJournalNow();

			expect(f.merges).toEqual([3]);
			expect(f.store.getJournalWatermark()).toBe(3);
			expect(f.store.getPendingJournalCount()).toBe(0);
			expect(f.store.hasUnmergedJournal()).toBe(false);
			expect(f.journal.clear).toHaveBeenCalledOnce();

			await f.store.mergeJournalNow();
			expect(f.merges).toEqual([3]);
		});

		it("drops journal lines already merged when replaying after a restore", async () => {
			const f = fixture({ withJournal: true });
			const cardUpdate = {
				due: "2026-10-13T00:00:00.000Z",
				stability: 1,
				difficulty: 1,
				elapsed_days: 0,
				scheduled_days: 1,
				reps: 1,
				lapses: 0,
				state: 2 as const,
				last_review: null,
				learning_steps: 0,
			};
			f.file.push(
				{
					seq: 1,
					at: 1,
					kind: "card-update",
					cardUpdate: { deckId: "deck", cardId: "a", fsrsCard: cardUpdate },
				},
				{
					seq: 2,
					at: 2,
					kind: "card-update",
					cardUpdate: { deckId: "deck", cardId: "b", fsrsCard: cardUpdate },
				},
			);
			f.store.resetJournal(1);

			await f.store.replayJournal();

			expect(f.applied).toHaveLength(1);
			expect(f.applied[0]!.entries.map((entry) => entry.seq)).toEqual([2]);
			expect(f.store.getPendingJournalCount()).toBe(1);
			expect(f.store.getJournalWatermark()).toBe(1);

			f.store.resetJournal(2);
			await f.store.replayJournal();

			expect(f.journal.clear).toHaveBeenCalled();
			expect(f.store.getPendingJournalCount()).toBe(0);
		});

		it("keeps pending state when a merge fails so it can be retried", async () => {
			const f = fixture({ withJournal: true });
			await f.store.commitJournalTransition(transition(), (seq) =>
				candidate(emptyLearning(seq)).build(),
			);
			f.setFailMerge(true);

			expect(await f.store.tryMergeJournal()).toBe(false);
			expect(f.store.getPendingJournalCount()).toBe(3);
			expect(f.store.getJournalWatermark()).toBe(0);
			expect(f.store.hasUnmergedJournal()).toBe(true);

			f.setFailMerge(false);
			expect(await f.store.tryMergeJournal()).toBe(true);
			expect(f.store.getPendingJournalCount()).toBe(0);
			expect(f.store.getJournalWatermark()).toBe(3);
		});

		it("settles a dirty journal file before allocating new sequences", async () => {
			const f = fixture({ withJournal: true });
			f.journal.load.mockRejectedValueOnce(new Error("unreadable journal"));
			await f.store.replayJournal();
			expect(f.store.hasUnmergedJournal()).toBe(true);
			expect(f.store.getPendingJournalCount()).toBe(0);

			await f.store.commitJournalTransition(transition(), (seq) =>
				candidate(emptyLearning(seq)).build(),
			);

			expect(f.calls).toEqual(["journal:clear", "journal:append", "apply"]);
			expect(f.file.map((entry) => entry.seq)).toEqual([1, 2, 3]);
		});

		it("merges an idle journal through the injected timer", async () => {
			const f = fixture({ withJournal: true });
			await f.store.commitJournalTransition(transition(), (seq) =>
				candidate(emptyLearning(seq)).build(),
			);

			expect(f.timer.setTimeout).toHaveBeenCalledOnce();
			f.fireTimer();
			await f.store.waitForOperations();

			expect(f.merges).toEqual([3]);
			expect(f.store.getPendingJournalCount()).toBe(0);
		});

		it("flushes automatically once pending entries reach the configured threshold", async () => {
			const f = fixture({ withJournal: true, flushThreshold: 2 });
			await f.store.commitJournalTransition(transition(), (seq) =>
				candidate(emptyLearning(seq)).build(),
			);

			expect(f.merges).toEqual([3]);
			expect(f.store.getPendingJournalCount()).toBe(0);
			expect(f.store.getJournalWatermark()).toBe(3);
		});
	});

	describe("equalLearningValue", () => {
		it("compares primitive and null values", () => {
			expect(equalLearningValue(1, 1)).toBe(true);
			expect(equalLearningValue(1, 2)).toBe(false);
			expect(equalLearningValue("a", "a")).toBe(true);
			expect(equalLearningValue("a", "b")).toBe(false);
			expect(equalLearningValue(null, null)).toBe(true);
			expect(equalLearningValue(null, {})).toBe(false);
			expect(equalLearningValue(undefined, null)).toBe(false);
		});

		it("compares structured objects regardless of key insertion order", () => {
			const a = { first: 1, second: { nested: true, count: 5 } };
			const b = { second: { count: 5, nested: true }, first: 1 };
			expect(equalLearningValue(a, b)).toBe(true);

			const c = { first: 1, second: { count: 6, nested: true } };
			expect(equalLearningValue(a, c)).toBe(false);

			const d = { first: 1 };
			expect(equalLearningValue(a, d)).toBe(false);
		});

		it("compares arrays by order and element equality", () => {
			expect(equalLearningValue([1, 2, 3], [1, 2, 3])).toBe(true);
			expect(equalLearningValue([1, 2, 3], [1, 3, 2])).toBe(false);
			expect(equalLearningValue([1, 2], [1, 2, 3])).toBe(false);
			expect(equalLearningValue([{ a: 1 }], [{ a: 1 }])).toBe(true);
			expect(equalLearningValue([], {})).toBe(false);
		});
	});

	describe("equalLearningDocument", () => {
		it("returns true for same reference and undefined comparisons", () => {
			const doc = emptyLearning();
			expect(equalLearningDocument(doc, doc)).toBe(true);
			expect(equalLearningDocument(undefined, undefined)).toBe(true);
			expect(equalLearningDocument(doc, undefined)).toBe(false);
			expect(equalLearningDocument(undefined, doc)).toBe(false);
		});

		it("returns true for equivalent deep structures", () => {
			const a = emptyLearning();
			const b = emptyLearning();
			expect(equalLearningDocument(a, b)).toBe(true);
		});

		it("short-circuits early when scalar or metadata fields differ", () => {
			const base = emptyLearning();
			const diffJournalSeq = { ...base, journalSeq: 42 };
			expect(equalLearningDocument(base, diffJournalSeq)).toBe(false);

			const diffContinuity = {
				...base,
				continuity: {
					sources: { "a.md": { type: "current" as const } },
					issues: [],
					journal: null,
				},
			};
			expect(equalLearningDocument(base, diffContinuity)).toBe(false);

			const diffDecks = {
				...base,
				decks: { d1: { studyCount: 3, lastStudied: null } },
			};
			expect(equalLearningDocument(base, diffDecks)).toBe(false);
		});

		it("detects differences inside card states", () => {
			const base = emptyLearning();
			const a = {
				...base,
				cards: {
					c1: {
						fsrsCard: { reps: 1, stability: 2 } as any,
					},
				},
			};
			const b = {
				...base,
				cards: {
					c1: {
						fsrsCard: { reps: 1, stability: 3 } as any,
					},
				},
			};
			const c = {
				...base,
				cards: {
					c1: {
						fsrsCard: { reps: 1, stability: 2 } as any,
					},
				},
			};
			expect(equalLearningDocument(a, b)).toBe(false);
			expect(equalLearningDocument(a, c)).toBe(true);
		});
	});
});
