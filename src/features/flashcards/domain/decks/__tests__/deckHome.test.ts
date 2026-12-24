import { createEmptyCard, State } from "ts-fsrs";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
	CardIdentityContinuity,
	CardIdentityContinuitySnapshot,
	SynchronizeOutcome,
} from "../../identity/cardIdentityContinuity";
import {
	type Deck,
	type FlashcardSettings,
	type SpellingProgressSnapshot,
	type StudyHistoryEntry,
	type StudySettings,
} from "../../../../../core/shared/types";
import { DEFAULT_SETTINGS } from "../../../../../core/host/settingsSlices";
import {
	createDeckHome,
	isDeckSettingsLocked,
	type CreateDeckHomeOptions,
	type DeckHomeClock,
	type DeckHomeEvent,
	type DeckHomeRepository,
	type DeckHomeSettingsDraft,
} from "../deckHome";
import {
	restoreDailyLearningActivity,
	type DailyLearningActivity,
} from "../../history/dailyLearningActivity";
import { getStudySetupPlan } from "../../sessions/sessionPlanner";
import type { ChallengeProgress } from "../../sessions/challengeSessionEngine";

const STABLE_ONE = "550e8400-e29b-41d4-a716-446655440000";
const STABLE_TWO = "7d444840-9dc0-11d1-b245-5ffdce74fad2";

function makeDeck(id = "notes/words.md", due = new Date("2026-08-02T12:01:00.000Z")): Deck {
	return {
		id,
		name: "Words",
		filePath: id,
		tag: "#word",
		cards: [
			{
				id: STABLE_ONE,
				front: "hello world",
				back: "你好，世界",
				fsrsCard: {
					...createEmptyCard(),
					state: State.Review,
					due,
					reps: 1,
				},
				sourceFile: id,
				indexInFile: 0,
			},
			{
				id: STABLE_TWO,
				front: "science / fair",
				back: "科学展",
				fsrsCard: createEmptyCard(new Date("2026-08-02T12:00:00.000Z")),
				sourceFile: id,
				indexInFile: 1,
			},
		],
		studyCount: 3,
		lastStudied: null,
	};
}

function makeSettings(overrides: Partial<FlashcardSettings> = {}): FlashcardSettings {
	return {
		...DEFAULT_SETTINGS,
		...overrides,
		fsrsParameters: { ...DEFAULT_SETTINGS.fsrsParameters },
		deckStudySettings: overrides.deckStudySettings ?? {},
		wordLearningDecks: overrides.wordLearningDecks ?? {},
		pronunciation: { ...DEFAULT_SETTINGS.pronunciation },
	};
}

function makeChallengeProgress(
	round: ChallengeProgress["round"] = {
		id: "round-1",
		mode: "normal",
		startedAt: 1_000,
		levels: [
			[
				{ identity: STABLE_ONE, originDeckId: "notes/words.md", questionMode: "normal" },
				{ identity: STABLE_TWO, originDeckId: "notes/words.md", questionMode: "reversed" },
			],
			[{ identity: STABLE_ONE, originDeckId: "notes/words.md", questionMode: "spelling" }],
		],
		completedLevelCount: 1,
		completedLevels: [
			{
				levelIndex: 0,
				totalQuestions: 2,
				firstTryCorrectCount: 1,
				firstTryAccuracy: 0.5,
				retryCount: 1,
				durationSeconds: 30,
				timeSpent: 30_000,
				completedAt: 2_000,
				incorrectIdentities: [STABLE_TWO],
				removedCardCount: 0,
			},
		],
		removedIdentities: [],
	},
	lastMode: ChallengeProgress["lastMode"] = "normal",
): ChallengeProgress {
	return { version: 1, lastMode, round };
}

class MemoryRepository implements DeckHomeRepository {
	private revision = 1;
	private challengeProgressRevision = 0;
	private readonly listeners = new Set<() => void>();
	readonly statsReads = new Map<string, number>();
	challengeProgressReads = 0;

	dailyLearningActivity: DailyLearningActivity = restoreDailyLearningActivity(undefined);
	challengeProgress: ChallengeProgress | null = null;
	spellingProgress: SpellingProgressSnapshot = {};
	studyHistory: StudyHistoryEntry[] = [];
	readonly wordListVisits: { deckId: string; deckName: string; start: number; end: number }[] =
		[];

	constructor(
		public decks: Deck[],
		public settings: FlashcardSettings = makeSettings(),
	) {}

	getDeck(deckId: string): Deck | undefined {
		return this.decks.find((deck) => deck.id === deckId);
	}

	async recordWordListVisit(
		deckId: string,
		deckName: string,
		startTimeMs: number,
		endTimeMs: number,
	): Promise<void> {
		this.wordListVisits.push({
			deckId,
			deckName,
			start: startTimeMs,
			end: endTimeMs,
		});
	}

	getEffectiveStudySettings(deckId: string): StudySettings {
		const settings = this.settings;
		const overrides = settings.deckStudySettings[deckId] ?? {};
		return {
			dailyNewCards: settings.dailyNewCards,
			dailyReviewCards: settings.dailyReviewCards,
			studyOrder: settings.studyOrder,
			fsrsParameters: {
				...settings.fsrsParameters,
				...overrides.fsrsParameters,
			},
			...overrides,
		};
	}

	getSpellingProgress(): SpellingProgressSnapshot {
		return this.spellingProgress;
	}

	getStudyHistory(): StudyHistoryEntry[] {
		return [...this.studyHistory];
	}

	getChallengeProgress(): ChallengeProgress | null {
		this.challengeProgressReads++;
		return this.challengeProgress;
	}

	getChallengeProgressRevision(): number {
		return this.challengeProgressRevision;
	}

	/** Install a challenge progress snapshot and bump its revision like the repository does. */
	setChallengeProgress(progress: ChallengeProgress | null): void {
		this.challengeProgress = progress;
		this.challengeProgressRevision++;
	}

	getRevision(): number {
		return this.revision;
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	getAllDecks(): Deck[] {
		return this.decks;
	}

	getDeckStats(deck: Deck, now = new Date()) {
		this.statsReads.set(deck.id, (this.statsReads.get(deck.id) ?? 0) + 1);
		return {
			totalCards: deck.cards.length,
			newCards: deck.cards.filter((card) => card.fsrsCard.state === State.New).length,
			dueCards: deck.cards.filter(
				(card) => card.fsrsCard.state !== State.New && card.fsrsCard.due <= now,
			).length,
			learningCards: 0,
			reviewCards: 1,
			relearningCards: 0,
		};
	}

	getSettings(): FlashcardSettings {
		return this.settings;
	}

	getLearningFootprint(now: Date) {
		return this.dailyLearningActivity.footprint(now);
	}

	getNextDueTime(now = new Date()): number | null {
		let min = Infinity;
		for (const deck of this.decks) {
			for (const card of deck.cards) {
				if (card.fsrsCard.state === State.New) continue;
				const due = card.fsrsCard.due.getTime();
				if (due > now.getTime() && due < min) min = due;
			}
		}
		return min === Infinity ? null : min;
	}

	commit(change: () => void): void {
		change();
		this.revision++;
		for (const listener of this.listeners) listener();
	}
}

class FakeClock implements DeckHomeClock {
	callback: (() => void) | null = null;
	delay = -1;
	clearCount = 0;

	constructor(public current: Date) {}

	now(): Date {
		return new Date(this.current);
	}

	setTimeout(callback: () => void, delay: number): unknown {
		this.callback = callback;
		this.delay = delay;
		return callback;
	}

	clearTimeout(): void {
		this.clearCount++;
		this.callback = null;
	}

	advanceTo(next: Date): void {
		const callback = this.callback;
		this.current = next;
		this.callback = null;
		callback?.();
	}
}

function makeIdentity(
	snapshot: CardIdentityContinuitySnapshot = {
		sources: {},
		issues: [],
		journal: null,
	},
	resolve = vi.fn().mockResolvedValue({ kind: "applied" }),
): CardIdentityContinuity {
	return {
		sourceEdits: { prepare: vi.fn(), change: vi.fn() },
		synchronize: vi.fn().mockResolvedValue({
			kind: "current",
			change: { changedDeckIds: [], removedDeckIds: [], tagsChanged: false },
		}),
		prepareEdit: vi.fn().mockResolvedValue({ kind: "not-found" }),
		change: vi.fn(),
		inspect: vi.fn(() => snapshot),
		resolve,
	};
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	});
	return { promise, resolve, reject };
}

describe("DeckHome", () => {
	let events: DeckHomeEvent[];

	beforeEach(() => {
		events = [];
	});

	it("groups all files with a matching tag, keeping unassigned decks last and totals global", () => {
		const decks = [
			makeDeck("one"),
			{ ...makeDeck("misc"), tag: "#free" },
			makeDeck("two"),
			{ ...makeDeck("last"), tag: "#other" },
		];
		const repository = new MemoryRepository(
			decks,
			makeSettings({
				flashcardTags: ["#Word", "#other", "#free"],
				deckCategories: [
					{ name: "Other", tags: ["#other"] },
					{ name: "Empty", tags: [] },
					{ name: "Reading", tags: ["#Word"] },
				],
			}),
		);
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: vi.fn(),
		});
		const snapshot = home.getSnapshot();
		expect(
			snapshot.categories.map(({ name, decks }) => [name, decks.map((deck) => deck.id)]),
		).toEqual([
			["Other", ["last"]],
			["Reading", ["one", "two"]],
			["", ["misc"]],
		]);
		expect(snapshot.totals.deckCount).toBe(4);
		home.dispose();
	});

	it("counts only learned, stable, spellable challenge identities", () => {
		const deck = makeDeck();
		deck.cards = [
			deck.cards[0]!,
			{ ...deck.cards[0]!, id: "legacy::0" },
			{ ...deck.cards[1]!, fsrsCard: { ...deck.cards[1]!.fsrsCard, state: State.Review } },
			{ ...deck.cards[1]!, front: "valid" },
		];
		const repository = new MemoryRepository(
			[deck],
			makeSettings({ wordLearningDecks: { [deck.id]: true } }),
		);
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: vi.fn(),
		});
		expect(home.getSnapshot().challenge.eligibleCount).toBe(1);
		home.dispose();
	});

	it("defers read-model rebuilds while no view observes the home snapshot", async () => {
		const repository = new MemoryRepository([makeDeck()]);
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: vi.fn(),
		});
		const settingsReads = vi.spyOn(repository, "getSettings");
		settingsReads.mockClear();

		repository.commit(() => {});
		repository.commit(() => {});
		expect(settingsReads).not.toHaveBeenCalled();

		// The next reader materializes the current state exactly once.
		home.getSnapshot();
		expect(settingsReads).toHaveBeenCalledOnce();
		home.dispose();
	});

	it("reuses challenge counts across local publications and invalidates changed decks and enable flags", async () => {
		const changed = makeDeck("notes/changed.md");
		const untouched = makeDeck("notes/untouched.md");
		let untouchedFrontReads = 0;
		const front = untouched.cards[0]!.front;
		Object.defineProperty(untouched.cards[0]!, "front", {
			enumerable: true,
			get: () => {
				untouchedFrontReads++;
				return front;
			},
		});
		const repository = new MemoryRepository(
			[changed, untouched],
			makeSettings({
				wordLearningDecks: { [changed.id]: true, [untouched.id]: true },
			}),
		);
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: vi.fn(),
		});
		expect(home.getSnapshot().challenge.eligibleCount).toBe(2);
		untouchedFrontReads = 0;
		for (let index = 0; index < 20; index++) {
			await home.act({ kind: "release-owner", ownerId: "test" });
		}
		expect(untouchedFrontReads).toBe(0);
		repository.commit(() => {
			repository.decks = [
				{
					...changed,
					cards: changed.cards.map((card) => ({
						...card,
						fsrsCard: { ...card.fsrsCard, state: State.New },
					})),
				},
				untouched,
			];
		});
		expect(home.getSnapshot().challenge.eligibleCount).toBe(1);
		expect(untouchedFrontReads).toBe(0);
		repository.commit(() => {
			repository.settings = makeSettings({ wordLearningDecks: {} });
		});
		expect(home.getSnapshot().challenge.eligibleCount).toBe(0);
		repository.commit(() => {
			repository.decks = [untouched];
			repository.settings = makeSettings({ wordLearningDecks: { [untouched.id]: true } });
		});
		expect(home.getSnapshot().challenge.eligibleCount).toBe(1);
		expect(untouchedFrontReads).toBeGreaterThan(0);
		home.dispose();
	});

	it("reuses the cloned challenge progress across publications while its revision holds", () => {
		const deck = makeDeck();
		const repository = new MemoryRepository(
			[deck],
			makeSettings({ wordLearningDecks: { [deck.id]: true } }),
		);
		repository.setChallengeProgress(makeChallengeProgress());
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: vi.fn(),
		});
		// The constructor build and the first observed build each reused the clone.
		const unsubscribe = home.subscribe(() => {});
		expect(repository.challengeProgressReads).toBe(1);

		for (let index = 0; index < 5; index++) {
			repository.commit(() => {});
		}
		const snapshot = home.getSnapshot();
		expect(repository.challengeProgressReads).toBe(1);
		expect(snapshot.challenge).toEqual({
			savedRoundId: "round-1",
			eligibleCount: 1,
			lastMode: "normal",
			round: {
				id: "round-1",
				mode: "normal",
				completedLevelCount: 1,
				totalLevels: 2,
				completedCardCount: 2,
				totalCards: 3,
			},
		});
		unsubscribe();
		home.dispose();
	});

	it("re-reads the cloned challenge progress once its revision changes", () => {
		const deck = makeDeck();
		const repository = new MemoryRepository(
			[deck],
			makeSettings({ wordLearningDecks: { [deck.id]: true } }),
		);
		repository.setChallengeProgress(makeChallengeProgress());
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: vi.fn(),
		});
		const unsubscribe = home.subscribe(() => {});
		expect(repository.challengeProgressReads).toBe(1);

		repository.setChallengeProgress(
			makeChallengeProgress(
				{
					id: "round-2",
					mode: "spelling",
					startedAt: 3_000,
					levels: [
						[
							{
								identity: STABLE_TWO,
								originDeckId: "notes/words.md",
								questionMode: "spelling",
							},
						],
					],
					completedLevelCount: 1,
					completedLevels: [
						{
							levelIndex: 0,
							totalQuestions: 1,
							firstTryCorrectCount: 1,
							firstTryAccuracy: 1,
							retryCount: 0,
							durationSeconds: 10,
							timeSpent: 10_000,
							completedAt: 4_000,
							incorrectIdentities: [],
							removedCardCount: 0,
						},
					],
					removedIdentities: [],
				},
				"spelling",
			),
		);
		repository.commit(() => {});

		// The completed round is no longer resumable, but its identity and mode stay readable.
		expect(repository.challengeProgressReads).toBe(2);
		expect(home.getSnapshot().challenge).toEqual({
			savedRoundId: "round-2",
			eligibleCount: 1,
			lastMode: "spelling",
			round: null,
		});
		unsubscribe();
		home.dispose();
	});

	it("publishes a purpose-built home read model with centralized spelling readiness", () => {
		const deck = makeDeck();
		const repository = new MemoryRepository(
			[deck],
			makeSettings({ wordLearningDecks: { [deck.id]: true } }),
		);
		repository.dailyLearningActivity = restoreDailyLearningActivity([
			{
				date: "2026-08-02",
				answers: { study: 3, practice: 2, spelling: 1 },
				seconds: { study: 60, practice: 30, spelling: 20, "word-list": 10 },
				completedAnswers: { study: 3, practice: 0, spelling: 0 },
				completedSessions: { study: 1, practice: 0, spelling: 0 },
			},
		]);
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
			clock: new FakeClock(new Date("2026-08-02T12:00:00.000Z")),
		});

		const snapshot = home.getSnapshot();

		expect(snapshot.totals).toEqual({
			deckCount: 1,
			totalCards: 2,
			newCards: 1,
			dueCards: 0,
			studyCount: 3,
		});
		expect(snapshot.decks[0]).toMatchObject({
			id: deck.id,
			name: "Words",
			spelling: {
				enabled: true,
				ready: true,
				valid: false,
				issueCount: 1,
				ignoredCardCount: 1,
			},
		});
		expect(snapshot.decks[0]).not.toHaveProperty("cards");
		expect(snapshot.learningFootprint).toMatchObject({
			today: { answers: { study: 3, practice: 2, spelling: 1 } },
			todayTotalSeconds: 120,
			currentStreak: 1,
			bestStreak: 1,
		});
		expect(Object.isFrozen(snapshot)).toBe(true);
		expect(Object.isFrozen(snapshot.decks[0])).toBe(true);
	});

	it("persists a custom deck order and appends newly discovered decks", async () => {
		const first = makeDeck("notes/first.md");
		const second = makeDeck("notes/second.md");
		const third = makeDeck("notes/third.md");
		const repository = new MemoryRepository(
			[first, second, third],
			makeSettings({
				deckOrder: [second.id, "notes/missing.md", second.id],
			}),
		);
		const saveDeckOrder = vi.fn(async (deckIds: readonly string[]) => {
			repository.commit(() => {
				repository.settings = makeSettings({
					deckOrder: [...deckIds],
				});
			});
		});
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			saveDeckOrder,
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
		});

		expect(home.getSnapshot().decks.map((deck) => deck.id)).toEqual([
			second.id,
			first.id,
			third.id,
		]);

		const outcome = await home.act({
			kind: "reorder",
			deckIds: [third.id, first.id, second.id],
		});

		expect(outcome).toEqual({ kind: "applied" });
		expect(saveDeckOrder).toHaveBeenCalledWith([third.id, first.id, second.id]);
		expect(home.getSnapshot().decks.map((deck) => deck.id)).toEqual([
			third.id,
			first.id,
			second.id,
		]);

		home.dispose();
		const reopenedHome = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
		});
		expect(reopenedHome.getSnapshot().decks.map((deck) => deck.id)).toEqual([
			third.id,
			first.id,
			second.id,
		]);
	});

	it("publishes a new snapshot only when the repository announces a committed revision", () => {
		const repository = new MemoryRepository([makeDeck()]);
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
		});
		const listener = vi.fn();
		home.subscribe(listener);
		const previous = home.getSnapshot();

		repository.decks[0]!.studyCount = 9;
		expect(home.getSnapshot()).toBe(previous);
		repository.commit(() => undefined);

		expect(home.getSnapshot()).not.toBe(previous);
		expect(home.getSnapshot().revision).toBe(2);
		expect(home.getSnapshot().totals.studyCount).toBe(9);
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it("reuses statistics for decks whose committed object did not change", () => {
		const changedDeck = makeDeck("notes/changed.md");
		const unchangedDeck = makeDeck("notes/unchanged.md");
		const repository = new MemoryRepository([changedDeck, unchangedDeck]);
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
		});
		home.subscribe(vi.fn());
		repository.statsReads.clear();

		repository.commit(() => {
			repository.decks = [
				{
					...changedDeck,
					cards: changedDeck.cards.map((card) => ({ ...card })),
				},
				unchangedDeck,
			];
		});

		expect(repository.statsReads.get(changedDeck.id)).toBe(1);
		expect(repository.statsReads.get(unchangedDeck.id)).toBeUndefined();
	});

	it("serializes mutations while allowing one captured PDF export", async () => {
		const deck = makeDeck();
		const repository = new MemoryRepository([deck]);
		const syncing = deferred<SynchronizeOutcome>();
		const identity = makeIdentity();
		identity.synchronize = vi.fn(() => syncing.promise);
		const exportDeck = vi.fn(async (captured: Deck) => {
			expect(captured).not.toBe(deck);
			expect(captured.cards).not.toBe(deck.cards);
			return { kind: "cancelled" as const };
		});
		const home = createDeckHome({
			repository,
			identity,
			exportDeck,
			report: (event) => events.push(event),
		});

		const refreshPromise = home.act({ kind: "refresh" });
		expect(home.getSnapshot().mutation).toEqual({
			kind: "refreshing",
		});
		expect(await home.act({ kind: "refresh" })).toEqual({
			kind: "rejected",
			reason: "busy",
		});
		expect(await home.act({ kind: "export", deckId: deck.id })).toEqual({
			kind: "cancelled",
		});
		syncing.resolve({
			kind: "current",
			change: { changedDeckIds: [], removedDeckIds: [], tagsChanged: false },
		});
		await refreshPromise;
	});

	it("uses an opaque migration continuation and cancels waiting work when its owner closes", async () => {
		const deck = makeDeck();
		const preview = {
			ticket: "internal-ticket",
			sourceCount: 1,
			cardCount: 2,
			sources: [{ deckId: deck.id, deckName: deck.name, cardCount: 2 }],
		};
		const resolveIdentity = vi.fn().mockResolvedValue({ kind: "applied" });
		const identity = makeIdentity(
			{
				sources: {},
				issues: [],
				journal: null,
				migration: preview,
			},
			resolveIdentity,
		);
		const home = createDeckHome({
			repository: new MemoryRepository([deck]),
			identity,
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
		});

		const request = await home.act({
			kind: "request-migration",
			ownerId: "view-a",
			deckId: deck.id,
		});
		expect(request).toMatchObject({
			kind: "confirmation-required",
			scope: { kind: "deck", deckId: deck.id },
			cardCount: 2,
			deckName: deck.name,
		});
		expect(request).not.toHaveProperty("ticket");

		await home.act({ kind: "release-owner", ownerId: "view-a" });
		expect(home.getSnapshot().mutation).toEqual({ kind: "idle" });
		if (request.kind !== "confirmation-required") throw new Error("Expected confirmation");
		expect(
			await home.act({
				kind: "continue",
				ownerId: "view-a",
				continuation: request.continuation,
				confirmed: true,
			}),
		).toEqual({ kind: "rejected", reason: "invalid-continuation" });
		expect(resolveIdentity).not.toHaveBeenCalled();
	});

	it("revalidates navigation against committed state", async () => {
		const deck = makeDeck();
		const repository = new MemoryRepository(
			[deck],
			makeSettings({ wordLearningDecks: { [deck.id]: true } }),
		);
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
		});

		repository.decks = [];
		expect(
			await home.act({
				kind: "navigate",
				destination: "study",
				deckId: deck.id,
			}),
		).toEqual({ kind: "rejected", reason: "deck-missing" });
	});

	it("records word-list visits through the repository and rejects missing decks", async () => {
		const deck = makeDeck();
		const repository = new MemoryRepository([deck]);
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
		});

		await expect(
			home.act({
				kind: "record-word-list-visit",
				deckId: deck.id,
				startTimeMs: 1_000,
				endTimeMs: 7_000,
			}),
		).resolves.toEqual({ kind: "applied" });
		expect(repository.wordListVisits).toEqual([
			{ deckId: deck.id, deckName: deck.name, start: 1_000, end: 7_000 },
		]);

		repository.decks = [];
		await expect(
			home.act({
				kind: "record-word-list-visit",
				deckId: deck.id,
				startTimeMs: 2_000,
				endTimeMs: 3_000,
			}),
		).resolves.toEqual({ kind: "rejected", reason: "deck-missing" });
		expect(repository.wordListVisits).toHaveLength(1);
	});

	it("refreshes due counts at the earliest due time and stops the clock without subscribers", () => {
		const clock = new FakeClock(new Date("2026-08-02T12:00:00.000Z"));
		const deck = makeDeck();
		const repository = new MemoryRepository([deck]);
		const home = createDeckHome({
			repository,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
			clock,
		});
		const listener = vi.fn();
		const unsubscribe = home.subscribe(listener);
		listener.mockClear();

		expect(clock.delay).toBe(60_000);
		const before = home.getSnapshot();
		expect(before.evaluatedAt).toBe(clock.current.getTime());
		expect(
			getStudySetupPlan(deck, repository.settings, new Date(before.evaluatedAt))
				.todayReviewCount,
		).toBe(0);
		clock.advanceTo(new Date("2026-08-02T12:01:00.000Z"));
		expect(home.getSnapshot().totals.dueCards).toBe(1);
		const after = home.getSnapshot();
		expect(after.revision).toBe(before.revision);
		expect(after.evaluatedAt).toBe(clock.current.getTime());
		expect(before.evaluatedAt).toBe(new Date("2026-08-02T12:00:00.000Z").getTime());
		expect(
			getStudySetupPlan(deck, repository.settings, new Date(after.evaluatedAt))
				.todayReviewCount,
		).toBe(1);
		expect(listener).toHaveBeenCalledTimes(1);

		unsubscribe();
		expect(clock.callback).toBeNull();
		expect(clock.clearCount).toBeGreaterThan(0);
	});

	it("recomputes time-sensitive statistics when the first subscriber arrives", () => {
		const clock = new FakeClock(new Date("2026-08-02T12:00:00.000Z"));
		const home = createDeckHome({
			repository: new MemoryRepository([makeDeck()]),
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
			clock,
		});
		clock.current = new Date("2026-08-02T12:02:00.000Z");

		home.subscribe(vi.fn());

		expect(home.getSnapshot().totals.dueCards).toBe(1);
	});

	it("publishes history, spelling progress and per-deck effective settings in the snapshot", () => {
		const deck = makeDeck();
		const memoryRepo = new MemoryRepository(
			[deck],
			makeSettings({ deckStudySettings: { [deck.id]: { dailyNewCards: 42 } } }),
		);
		memoryRepo.studyHistory = [
			{
				date: "2026-08-02",
				deckId: deck.id,
				deckName: deck.name,
				mode: "study",
				cardCount: 2,
				duration: 60,
				timestamp: 1,
			},
		];
		memoryRepo.spellingProgress = {
			[STABLE_ONE]: {
				attempts: 1,
				correctAttempts: 1,
				correctStreak: 1,
				lastAttemptAt: 1,
			},
		};
		const home = createDeckHome({
			repository: memoryRepo,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: vi.fn(),
			report: (event) => events.push(event),
		});

		const snapshot = home.getSnapshot();
		expect(snapshot.studyHistory).toEqual(memoryRepo.studyHistory);
		expect(snapshot.spellingProgress).toBe(memoryRepo.spellingProgress);
		expect(snapshot.decks[0]?.effectiveStudySettings.dailyNewCards).toBe(42);
		expect(snapshot.decks[0]?.effectiveStudySettings.fsrsParameters).toEqual(
			memoryRepo.settings.fsrsParameters,
		);
	});

	it("reads decks through the required repository query and records word list visits", async () => {
		const deck = makeDeck();
		const memoryRepo = new MemoryRepository([deck]);
		const home = createDeckHome({
			repository: memoryRepo,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			report: (event) => events.push(event),
		});

		expect(home.getDeck(deck.id)).toBe(deck);
		expect(home.getDeck("non-existent")).toBeUndefined();

		const studyPlan = home.getStudySetupPlan(deck.id, "random");
		expect(studyPlan).not.toBeNull();
		expect(studyPlan?.defaultStudyOrder).toBe("random");

		const practicePlan = home.getPracticeSetupPlan(deck.id, {
			kind: "range",
			startIndex: 1,
			endIndex: 2,
		});
		expect(practicePlan).not.toBeNull();
		expect(practicePlan?.initialSelectionMode).toBe("range");

		const spellingPlan = home.getSpellingSetupPlan(deck.id);
		expect(spellingPlan).not.toBeNull();

		expect(home.getStudySetupPlan("missing")).toBeNull();
		expect(home.getPracticeSetupPlan("missing")).toBeNull();
		expect(home.getSpellingSetupPlan("missing")).toBeNull();
	});

	it("rejects export action when export adapter is not injected", async () => {
		const deck = makeDeck("deck-1");
		const memoryRepo = new MemoryRepository([deck]);
		const home = createDeckHome({
			repository: memoryRepo,
			identity: makeIdentity(),
			saveSettingsPatch: vi.fn(),
			report: vi.fn(),
		});

		const result = await home.act({ kind: "export", deckId: deck.id });
		expect(result).toEqual({ kind: "rejected", reason: "export-unavailable" });
	});

	it("tracks reorder, refresh, and export failures in homeError and clears them on dismiss or success", async () => {
		const first = makeDeck("notes/first.md");
		const second = makeDeck("notes/second.md");
		const repository = new MemoryRepository([first, second]);
		const saveDeckOrder = vi
			.fn()
			.mockRejectedValueOnce(new Error("order save failed"))
			.mockRejectedValueOnce(new Error("transient reorder error"))
			.mockImplementationOnce(async (deckIds: readonly string[]) => {
				repository.commit(() => {
					repository.settings = makeSettings({ deckOrder: [...deckIds] });
				});
			});
		const identity = makeIdentity();
		identity.synchronize = vi
			.fn()
			.mockResolvedValueOnce({ kind: "failed", retryable: true, message: "sync failed" })
			.mockRejectedValueOnce(new Error("sync threw"))
			.mockResolvedValueOnce({
				kind: "current",
				change: { changedDeckIds: [], removedDeckIds: [], tagsChanged: false },
			});
		const exportDeck = vi
			.fn()
			.mockRejectedValueOnce(new Error("pdf failed"))
			.mockResolvedValueOnce({ kind: "saved" as const, filePath: "notes/first.pdf" });
		const home = createDeckHome({
			repository,
			identity,
			saveSettingsPatch: vi.fn(),
			saveDeckOrder,
			exportDeck,
			report: (event) => events.push(event),
		});

		expect(home.getSnapshot().homeError).toBeNull();

		// Reorder failure emits dedicated reorder-failed event and stores frozen homeError.
		expect(await home.act({ kind: "reorder", deckIds: [second.id, first.id] })).toEqual({
			kind: "failed",
			message: "order save failed",
		});
		expect(events).toContainEqual({ kind: "reorder-failed", message: "order save failed" });
		expect(events.some((event) => event.kind === "settings-save-failed")).toBe(false);
		expect(home.getSnapshot().homeError).toEqual({
			operation: "reorder",
			message: "order save failed",
			deckIds: [second.id, first.id],
		});
		expect(Object.isFrozen(home.getSnapshot().homeError)).toBe(true);

		// Dismiss clears homeError.
		expect(await home.act({ kind: "dismiss-home-error" })).toEqual({ kind: "applied" });
		expect(home.getSnapshot().homeError).toBeNull();

		// Reorder failure followed by reorder success clears homeError.
		await home.act({ kind: "reorder", deckIds: [second.id, first.id] });
		expect(home.getSnapshot().homeError?.operation).toBe("reorder");
		expect(await home.act({ kind: "reorder", deckIds: [second.id, first.id] })).toEqual({
			kind: "applied",
		});
		expect(home.getSnapshot().homeError).toBeNull();

		// Refresh failed outcome and thrown error both populate homeError; success clears it.
		expect(await home.act({ kind: "refresh" })).toEqual({
			kind: "failed",
			message: "sync failed",
		});
		expect(home.getSnapshot().homeError).toEqual({
			operation: "refresh",
			message: "sync failed",
		});
		expect(await home.act({ kind: "refresh" })).toEqual({
			kind: "failed",
			message: "sync threw",
		});
		expect(home.getSnapshot().homeError).toEqual({
			operation: "refresh",
			message: "sync threw",
		});
		expect(await home.act({ kind: "refresh" })).toEqual({ kind: "applied" });
		expect(home.getSnapshot().homeError).toBeNull();

		// Export failure populates homeError with deckId; success clears it.
		expect(await home.act({ kind: "export", deckId: first.id })).toEqual({
			kind: "failed",
			message: "pdf failed",
		});
		expect(home.getSnapshot().homeError).toEqual({
			operation: "export",
			message: "pdf failed",
			deckId: first.id,
		});
		expect(await home.act({ kind: "export", deckId: first.id })).toEqual({ kind: "applied" });
		expect(home.getSnapshot().homeError).toBeNull();

		home.dispose();
	});
});

describe("DeckHome row identity", () => {
	function createHome(
		repository: MemoryRepository,
		options: {
			identity?: CardIdentityContinuity;
			exportDeck?: CreateDeckHomeOptions["exportDeck"];
		} = {},
	) {
		return createDeckHome({
			repository,
			identity: options.identity ?? makeIdentity(),
			saveSettingsPatch: vi.fn(),
			exportDeck: options.exportDeck ?? vi.fn(),
			report: vi.fn(),
		});
	}

	it("reuses every deck row when a publish changes only the revision", () => {
		const repository = new MemoryRepository([
			makeDeck("notes/first.md"),
			makeDeck("notes/second.md"),
		]);
		const home = createHome(repository);
		const before = home.getSnapshot();

		repository.commit(() => {});
		const after = home.getSnapshot();

		expect(after.revision).toBe(before.revision + 1);
		expect(after.decks).toHaveLength(2);
		expect(after.decks[0]).toBe(before.decks[0]);
		expect(after.decks[1]).toBe(before.decks[1]);
		home.dispose();
	});

	it("rebuilds only the row whose deck content changed", () => {
		const changed = makeDeck("notes/changed.md");
		const untouched = makeDeck("notes/untouched.md");
		const repository = new MemoryRepository([changed, untouched]);
		const home = createHome(repository);
		const before = home.getSnapshot();

		repository.commit(() => {
			repository.decks = [{ ...changed, name: "Renamed" }, untouched];
		});
		const after = home.getSnapshot();

		expect(after.decks[0]).not.toBe(before.decks[0]);
		expect(after.decks[0]?.name).toBe("Renamed");
		expect(after.decks[1]).toBe(before.decks[1]);
		home.dispose();
	});

	it("keeps rows stable across draft, export and refresh activity", async () => {
		const deck = makeDeck();
		const repository = new MemoryRepository([deck]);
		const synchronizing = deferred<SynchronizeOutcome>();
		const identity = makeIdentity();
		identity.synchronize = vi.fn(() => synchronizing.promise);
		const exporting = deferred<{ kind: "saved"; filePath: string }>();
		const home = createHome(repository, {
			identity,
			exportDeck: vi.fn(() => exporting.promise),
		});
		const before = home.getSnapshot();

		await home.act({ kind: "open-settings", ownerId: "view", deckId: deck.id });
		expect(home.getSnapshot().settingsDraft).not.toBeNull();
		expect(home.getSnapshot().decks[0]).toBe(before.decks[0]);

		await home.act({
			kind: "change-settings",
			ownerId: "view",
			change: { field: "dailyNewCards", value: 12 },
		});
		expect(home.getSnapshot().settingsDraft?.dailyNewCards).toBe(12);
		expect(home.getSnapshot().decks[0]).toBe(before.decks[0]);

		await home.act({ kind: "cancel-settings", ownerId: "view" });

		const refreshing = home.act({ kind: "refresh" });
		expect(home.getSnapshot().mutation.kind).toBe("refreshing");
		expect(home.getSnapshot().decks[0]).toBe(before.decks[0]);
		synchronizing.resolve({
			kind: "current",
			change: { changedDeckIds: [], removedDeckIds: [], tagsChanged: false },
		});
		await refreshing;

		const exportingAction = home.act({ kind: "export", deckId: deck.id });
		expect(home.getSnapshot().export.kind).toBe("exporting");
		expect(home.getSnapshot().decks[0]).toBe(before.decks[0]);
		exporting.resolve({ kind: "saved", filePath: "notes/words.pdf" });
		await exportingAction;
		home.dispose();
	});

	it("keeps rows stable when the deck order changes", () => {
		const first = makeDeck("notes/first.md");
		const second = makeDeck("notes/second.md");
		const repository = new MemoryRepository([first, second]);
		const home = createHome(repository);
		const before = home.getSnapshot();

		repository.commit(() => {
			repository.settings = { ...repository.settings, deckOrder: [second.id, first.id] };
		});
		const after = home.getSnapshot();

		expect(after.decks.map((row) => row.id)).toEqual([second.id, first.id]);
		expect(after.decks[0]).toBe(before.decks[1]);
		expect(after.decks[1]).toBe(before.decks[0]);
		home.dispose();
	});
});

describe("DeckHome settings draft", () => {
	function setupDraft(
		overrides: {
			decks?: Deck[];
			settings?: FlashcardSettings;
			saveSettingsPatch?: CreateDeckHomeOptions["saveSettingsPatch"];
			exportDeck?: CreateDeckHomeOptions["exportDeck"];
			identity?: CardIdentityContinuity;
		} = {},
	) {
		const repository = new MemoryRepository(
			overrides.decks ?? [makeDeck()],
			overrides.settings ?? makeSettings(),
		);
		const events: DeckHomeEvent[] = [];
		const saveSettingsPatch =
			"saveSettingsPatch" in overrides ? overrides.saveSettingsPatch : vi.fn(async () => {});
		const home = createDeckHome({
			repository,
			identity: overrides.identity ?? makeIdentity(),
			saveSettingsPatch,
			exportDeck: overrides.exportDeck ?? vi.fn(),
			report: (event) => events.push(event),
		});
		return { home, repository, events, saveSettingsPatch };
	}

	function makeSpellableCards(count: number, stable = true): Deck["cards"] {
		return Array.from({ length: count }, (_, index) => {
			const suffix =
				String.fromCharCode(97 + Math.floor(index / 26)) +
				String.fromCharCode(97 + (index % 26));
			return {
				id: stable
					? `550e8400-e29b-41d4-a716-44665544${String(index).padStart(4, "0")}`
					: `legacy::${index}`,
				front: `word${suffix}`,
				back: `meaning ${suffix}`,
				fsrsCard: createEmptyCard(),
				sourceFile: "notes/words.md",
				indexInFile: index,
			};
		});
	}

	it("returns null settingsDraft when closed, rejects missing decks, and keeps snapshot stable", async () => {
		const { home } = setupDraft();
		expect(home.getSnapshot().settingsDraft).toBeNull();

		expect(
			await home.act({ kind: "open-settings", ownerId: "view-a", deckId: "non-existent" }),
		).toEqual({ kind: "rejected", reason: "deck-missing" });
		expect(home.getSnapshot().settingsDraft).toBeNull();

		expect(
			await home.act({ kind: "open-settings", ownerId: "view-a", deckId: "notes/words.md" }),
		).toEqual({ kind: "applied" });
		const opened = home.getSnapshot();
		expect(opened.settingsDraft).toMatchObject({
			ownerId: "view-a",
			deckId: "notes/words.md",
			useCustom: false,
			dailyNewCards: DEFAULT_SETTINGS.dailyNewCards,
			daysToComplete: "1",
		});
		expect(home.getSnapshot()).toBe(opened);

		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "dailyNewCards", value: 10 },
		});
		const changed = home.getSnapshot();
		expect(changed).not.toBe(opened);
		expect(changed.settingsDraft?.dailyNewCards).toBe(10);
		expect(opened.settingsDraft?.dailyNewCards).toBe(DEFAULT_SETTINGS.dailyNewCards);
		expect(home.getSnapshot()).toBe(changed);
		home.dispose();
	});

	it("updates daysToComplete and dailyNewCards bidirectionally and mutates other draft fields", async () => {
		const deck = { ...makeDeck(), cards: makeSpellableCards(100) };
		const { home } = setupDraft({ decks: [deck] });
		await home.act({ kind: "open-settings", ownerId: "view-a", deckId: deck.id });

		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "dailyNewCards", value: 10 },
		});
		expect(home.getSnapshot().settingsDraft).toMatchObject({
			dailyNewCards: 10,
			daysToComplete: "10",
		});

		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "daysToComplete", value: "20" },
		});
		expect(home.getSnapshot().settingsDraft).toMatchObject({
			daysToComplete: "20",
			dailyNewCards: 5,
		});

		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "useCustom", value: true },
		});
		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "dailyReviewCards", value: 50 },
		});
		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "studyOrder", value: "random" },
		});
		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "requestRetention", value: 0.92 },
		});
		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "maximumInterval", value: "180" },
		});
		expect(home.getSnapshot().settingsDraft).toMatchObject({
			useCustom: true,
			dailyReviewCards: 50,
			studyOrder: "random",
			requestRetention: 0.92,
			maximumInterval: "180",
		});
		home.dispose();
	});

	it("enforces exclusive ownership, rejects non-owner changes, and clears draft on cancel or release", async () => {
		const { home } = setupDraft();
		await home.act({ kind: "open-settings", ownerId: "view-a", deckId: "notes/words.md" });

		expect(
			await home.act({ kind: "open-settings", ownerId: "view-b", deckId: "notes/words.md" }),
		).toEqual({ kind: "rejected", reason: "draft-owned-by-another-view" });
		expect(
			await home.act({
				kind: "change-settings",
				ownerId: "view-b",
				change: { field: "useCustom", value: true },
			}),
		).toEqual({ kind: "rejected", reason: "draft-owned-by-another-view" });
		expect(await home.act({ kind: "cancel-settings", ownerId: "view-b" })).toEqual({
			kind: "rejected",
			reason: "draft-owned-by-another-view",
		});

		expect(await home.act({ kind: "cancel-settings", ownerId: "view-a" })).toEqual({
			kind: "applied",
		});
		expect(home.getSnapshot().settingsDraft).toBeNull();

		await home.act({ kind: "open-settings", ownerId: "view-a", deckId: "notes/words.md" });
		await home.act({ kind: "release-owner", ownerId: "view-a" });
		expect(home.getSnapshot().settingsDraft).toBeNull();
		home.dispose();
	});

	it("validates spelling identities and spellability before persisting, and handles missing save callback", async () => {
		const legacyDeck = { ...makeDeck("notes/legacy.md"), cards: makeSpellableCards(1, false) };
		const { home: legacyHome, saveSettingsPatch } = setupDraft({ decks: [legacyDeck] });
		await legacyHome.act({ kind: "open-settings", ownerId: "view-a", deckId: legacyDeck.id });
		await legacyHome.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "wordLearningEnabled", value: true },
		});
		expect(await legacyHome.act({ kind: "save-settings", ownerId: "view-a" })).toEqual({
			kind: "rejected",
			reason: "stable-card-identity-required",
		});
		expect(saveSettingsPatch).not.toHaveBeenCalled();
		legacyHome.dispose();

		const nonSpellableDeck: Deck = {
			...makeDeck("notes/nonspell.md"),
			cards: [
				{
					id: STABLE_ONE,
					front: "What is the meaning of life? Explain in full sentences.",
					back: "42",
					fsrsCard: createEmptyCard(),
					sourceFile: "notes/nonspell.md",
					indexInFile: 0,
				},
			],
		};
		const { home: nonSpellHome } = setupDraft({ decks: [nonSpellableDeck] });
		await nonSpellHome.act({
			kind: "open-settings",
			ownerId: "view-a",
			deckId: nonSpellableDeck.id,
		});
		await nonSpellHome.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "wordLearningEnabled", value: true },
		});
		expect(await nonSpellHome.act({ kind: "save-settings", ownerId: "view-a" })).toEqual({
			kind: "rejected",
			reason: "spelling-invalid",
		});
		nonSpellHome.dispose();

		const { home: unconfiguredHome, events } = setupDraft({ saveSettingsPatch: undefined });
		await unconfiguredHome.act({
			kind: "open-settings",
			ownerId: "view-a",
			deckId: "notes/words.md",
		});
		expect(await unconfiguredHome.act({ kind: "save-settings", ownerId: "view-a" })).toEqual({
			kind: "failed",
			message: "Deck settings persistence is unavailable",
		});
		expect(events).toContainEqual({
			kind: "settings-save-failed",
			message: "Deck settings persistence is unavailable",
		});
		unconfiguredHome.dispose();
	});

	it("persists custom or global overrides, retains draft on failure, and synchronizes saving state with mutations", async () => {
		const deck = { ...makeDeck(), cards: makeSpellableCards(10) };
		const saveGate = deferred<void>();
		const saveSpy = vi
			.fn()
			.mockRejectedValueOnce(new Error("disk full"))
			.mockImplementationOnce(() => saveGate.promise)
			.mockResolvedValueOnce(undefined);
		const exportGate = deferred<{ kind: "saved"; filePath: string }>();
		const { home, events } = setupDraft({
			decks: [deck],
			saveSettingsPatch: saveSpy,
			exportDeck: vi.fn(() => exportGate.promise),
		});
		const observedSnapshots: Array<{ mutation: string; draft: unknown }> = [];
		home.subscribe(() => {
			const snap = home.getSnapshot();
			observedSnapshots.push({ mutation: snap.mutation.kind, draft: snap.settingsDraft });
		});

		await home.act({ kind: "open-settings", ownerId: "view-a", deckId: deck.id });
		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "useCustom", value: true },
		});
		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "dailyNewCards", value: 5 },
		});

		expect(await home.act({ kind: "save-settings", ownerId: "view-a" })).toEqual({
			kind: "failed",
			message: "disk full",
		});
		expect(events).toContainEqual({ kind: "settings-save-failed", message: "disk full" });
		expect(home.getSnapshot().settingsDraft?.dailyNewCards).toBe(5);
		expect(home.getSnapshot().mutation).toEqual({ kind: "idle" });

		const saving = home.act({ kind: "save-settings", ownerId: "view-a" });
		expect(home.getSnapshot().mutation).toEqual({
			kind: "saving-settings",
			deckId: deck.id,
		});
		expect(
			await home.act({
				kind: "change-settings",
				ownerId: "view-a",
				change: { field: "dailyNewCards", value: 8 },
			}),
		).toEqual({ kind: "rejected", reason: "busy" });
		expect(await home.act({ kind: "cancel-settings", ownerId: "view-a" })).toEqual({
			kind: "rejected",
			reason: "busy",
		});
		expect(await home.act({ kind: "refresh" })).toEqual({ kind: "rejected", reason: "busy" });
		expect(
			await home.act({ kind: "request-migration", ownerId: "view-a", deckId: deck.id }),
		).toEqual({ kind: "rejected", reason: "busy" });

		// Export remains independent of settings persistence.
		const exportPromise = home.act({ kind: "export", deckId: deck.id });
		expect(home.getSnapshot().export.kind).toBe("exporting");
		exportGate.resolve({ kind: "saved", filePath: "notes/words.pdf" });
		await exportPromise;

		// Releasing owner mid-save preserves the in-flight save and lets another view reclaim it if still open.
		await home.act({ kind: "release-owner", ownerId: "view-a" });
		expect(home.getSnapshot().settingsDraft?.ownerId).toBeNull();

		saveGate.resolve();
		expect(await saving).toEqual({ kind: "applied" });
		expect(home.getSnapshot().mutation).toEqual({ kind: "idle" });
		expect(home.getSnapshot().settingsDraft).toBeNull();
		expect(saveSpy).toHaveBeenNthCalledWith(2, {
			deckId: deck.id,
			overrides: {
				dailyNewCards: 5,
				dailyReviewCards: DEFAULT_SETTINGS.dailyReviewCards,
				studyOrder: DEFAULT_SETTINGS.studyOrder,
				fsrsParameters: DEFAULT_SETTINGS.fsrsParameters,
			},
			wordLearningEnabled: false,
		});
		expect(observedSnapshots.some((entry) => entry.mutation === "saving-settings")).toBe(true);
		home.dispose();
	});

	it("allows orphaned saving draft to be reclaimed after owner unmount if save fails", async () => {
		const deck = { ...makeDeck(), cards: makeSpellableCards(2) };
		const saveGate = deferred<void>();
		const { home } = setupDraft({
			decks: [deck],
			saveSettingsPatch: () => saveGate.promise,
		});
		await home.act({ kind: "open-settings", ownerId: "view-a", deckId: deck.id });
		const saving = home.act({ kind: "save-settings", ownerId: "view-a" });
		await home.act({ kind: "release-owner", ownerId: "view-a" });

		saveGate.reject(new Error("sync conflict"));
		expect(await saving).toEqual({ kind: "failed", message: "sync conflict" });
		expect(home.getSnapshot().settingsDraft?.ownerId).toBeNull();

		expect(
			await home.act({ kind: "open-settings", ownerId: "view-b", deckId: deck.id }),
		).toEqual({ kind: "applied" });
		expect(home.getSnapshot().settingsDraft?.ownerId).toBe("view-b");
		home.dispose();
	});

	it("refreshes draft metadata on external repository commits, unlocks identity migration, and closes when deleted", async () => {
		const legacyDeck = { ...makeDeck("notes/words.md"), cards: makeSpellableCards(1, false) };
		const { home, repository } = setupDraft({ decks: [legacyDeck] });
		const observed: unknown[] = [];
		home.subscribe(() => observed.push(home.getSnapshot().settingsDraft));

		await home.act({ kind: "open-settings", ownerId: "view-a", deckId: legacyDeck.id });
		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "dailyNewCards", value: 7 },
		});
		await home.act({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "wordLearningEnabled", value: true },
		});
		expect(home.getSnapshot().settingsDraft?.spelling.hasStableIdentities).toBe(false);

		// External sync / migration updates cards and global settings while preserving draft edits.
		repository.commit(() => {
			repository.decks = [
				{ ...legacyDeck, name: "Renamed", cards: makeSpellableCards(3, true) },
			];
			repository.settings = makeSettings({ dailyNewCards: 30 });
		});
		const refreshed = home.getSnapshot().settingsDraft;
		expect(refreshed).toMatchObject({
			deckName: "Renamed",
			totalCards: 3,
			dailyNewCards: 7,
			wordLearningEnabled: true,
			global: { dailyNewCards: 30 },
			spelling: { hasStableIdentities: true, canStart: true },
		});

		// External deck deletion clears an idle draft immediately.
		repository.commit(() => {
			repository.decks = [];
		});
		expect(home.getSnapshot().settingsDraft).toBeNull();
		expect(observed).toHaveLength(5);
		home.dispose();
	});

	it("retains in-flight save if deck disappears during save and clears the draft once save finishes", async () => {
		const deck = { ...makeDeck(), cards: makeSpellableCards(2) };
		const saveGate = deferred<void>();
		const { home, repository } = setupDraft({
			decks: [deck],
			saveSettingsPatch: () => saveGate.promise,
		});
		await home.act({ kind: "open-settings", ownerId: "view-a", deckId: deck.id });
		const saving = home.act({ kind: "save-settings", ownerId: "view-a" });

		repository.commit(() => {
			repository.decks = [];
		});
		expect(home.getSnapshot().settingsDraft).toBeNull();

		saveGate.reject(new Error("late failure"));
		await saving;
		expect(home.getSnapshot().settingsDraft).toBeNull();
		expect(home.getSnapshot().mutation).toEqual({ kind: "idle" });
		home.dispose();
	});

	it("keeps subscribe and getSnapshot bound when passed detached to useSyncExternalStore", () => {
		const { home, repository } = setupDraft();
		const { subscribe, getSnapshot } = home;
		const listener = vi.fn();
		const unsubscribe = subscribe(listener);
		expect(getSnapshot()).toBe(home.getSnapshot());
		repository.commit(() => {});
		expect(listener).toHaveBeenCalledOnce();
		unsubscribe();
		home.dispose();
	});
});

describe("isDeckSettingsLocked", () => {
	const draft = (ownerId: string | null, deckId: string): DeckHomeSettingsDraft => ({
		ownerId,
		deckId,
		deckName: "Deck",
		filePath: "deck.md",
		totalCards: 10,
		useCustom: false,
		dailyNewCards: 20,
		dailyReviewCards: 200,
		studyOrder: "sequential",
		requestRetention: 0.9,
		maximumInterval: "36500",
		daysToComplete: "1",
		wordLearningEnabled: false,
		global: {
			dailyNewCards: 20,
			dailyReviewCards: 200,
			studyOrder: "sequential",
			fsrsParameters: { requestRetention: 0.9, maximumInterval: 36500 },
		},
		spelling: { canStart: false, hasStableIdentities: true, invalidCards: [] },
	});

	it("returns false when no draft is active or when owned by the current view", () => {
		expect(isDeckSettingsLocked(null, "deck-1", "view-a")).toBe(false);
		expect(isDeckSettingsLocked(draft("view-a", "deck-1"), "deck-1", "view-a")).toBe(false);
		expect(isDeckSettingsLocked(draft("view-a", "deck-1"), "deck-2", "view-a")).toBe(false);
	});

	it("locks every deck for other views while an owner holds the draft", () => {
		expect(isDeckSettingsLocked(draft("view-a", "deck-1"), "deck-1", "view-b")).toBe(true);
		expect(isDeckSettingsLocked(draft("view-a", "deck-1"), "deck-2", "view-b")).toBe(true);
	});

	it("keeps other decks locked while allowing an orphaned saving draft's own deck to resume", () => {
		expect(isDeckSettingsLocked(draft(null, "deck-1"), "deck-1", "view-b")).toBe(false);
		expect(isDeckSettingsLocked(draft(null, "deck-1"), "deck-2", "view-b")).toBe(true);
	});
});
