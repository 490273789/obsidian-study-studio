import { createEmptyCard, State } from "ts-fsrs";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("obsidian", () => ({ normalizePath: (value: string) => value }));

import { FlashcardRepository, type SerializedDeck } from "../flashcardRepository";
import { decodePersistedLearning } from "../persistedLearningCodec";
import { FlashcardAuthorityConflictError } from "../persistenceTypes";
import { WorkbenchFlashcardAuthority } from "../../../obsidian/workbenchFlashcardAuthority";
import { MemoryFlashcardAuthority } from "./memoryFlashcardAuthority";
import { WorkbenchStore, type StorageBackend } from "../../../../../core/storage/workbenchStore";
import type { Deck, FlashCard } from "../../../../../core/shared/types";
import { DEFAULT_SETTINGS } from "../../../../../core/host/settingsSlices";
import type { ChallengeProgress } from "../../sessions/challengeSessionEngine";
import {
	answerCommit,
	challengeCommit,
	mergeCommits,
	recordCommit,
	spellingCommit,
} from "./sessionCommitBuilders";

function createMockBackend(initialData: unknown = null): StorageBackend & {
	data: unknown;
	saveCalls: number;
} {
	return {
		data: initialData,
		saveCalls: 0,
		async loadData() {
			return this.data;
		},
		async saveData(nextData: unknown) {
			this.saveCalls++;
			this.data = JSON.parse(JSON.stringify(nextData));
		},
	};
}

function makeCard(
	id: string,
	state: State,
	due: Date,
	indexInFile: number,
	overrides: Partial<FlashCard> = {},
): FlashCard {
	return {
		id,
		front: `front ${indexInFile}`,
		back: `back ${indexInFile}`,
		fsrsCard: {
			...createEmptyCard(),
			due,
			state,
			reps: state === State.New ? 0 : 1,
		},
		sourceFile: "notes/deck.md",
		indexInFile,
		...overrides,
	};
}

function makeDeck(id = "deck-1", cards: FlashCard[] = []): Deck {
	return {
		id,
		name: "Test Deck",
		filePath: "notes/deck.md",
		tag: "#flashcard",
		cards,
		studyCount: 3,
		lastStudied: "2026-03-01T00:00:00.000Z",
	};
}

function serializeDeck(deck: Deck): SerializedDeck {
	return {
		...deck,
		cards: deck.cards.map((card) => ({
			...card,
			fsrsCard: {
				...card.fsrsCard,
				due: card.fsrsCard.due.toISOString(),
				last_review: card.fsrsCard.last_review?.toISOString() ?? null,
				learning_steps: card.fsrsCard.learning_steps ?? 0,
			},
		})),
	};
}

function challengeProgress(id = "challenge-1"): ChallengeProgress {
	return {
		version: 1,
		lastMode: "random",
		round: {
			id,
			mode: "random",
			startedAt: 1_000,
			levels: [
				[
					{
						identity: "c1",
						originDeckId: "deck-1",
						questionMode: "normal",
					},
				],
			],
			completedLevelCount: 0,
			completedLevels: [],
			removedIdentities: [],
		},
	};
}

describe("FlashcardRepository", () => {
	it("rejects a semantic commit whose card is no longer present", async () => {
		const repo = new FlashcardRepository({
			authority: new MemoryFlashcardAuthority(DEFAULT_SETTINGS),
		});
		await repo.load();

		const result = await repo.commitSession({
			cardSchedules: [{ deckId: "missing", cardId: "card", fsrsCard: createEmptyCard() }],
		});

		expect(result).toMatchObject({ kind: "rejected", reason: "card-missing" });
	});

	it("rejects a challenge commit when the stored progress moved on", async () => {
		const repo = new FlashcardRepository({
			authority: new MemoryFlashcardAuthority(DEFAULT_SETTINGS),
		});
		await repo.load();

		const result = await repo.commitSession({
			challenge: {
				progress: challengeProgress("next"),
				expectedProgress: challengeProgress("previous"),
			},
		});

		expect(result).toMatchObject({ kind: "rejected", reason: "challenge-progress-changed" });
	});

	it("reuses a deeply frozen spelling snapshot until committed progress changes", async () => {
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const repo = new FlashcardRepository({ authority });
		await repo.load();
		const initial = repo.getSpellingProgress();
		expect(repo.getSpellingProgress()).toBe(initial);
		expect(Object.isFrozen(initial)).toBe(true);
		await repo.commitSession(spellingCommit({ cardId: "c1", correct: true, attemptedAt: 100 }));
		const committed = repo.getSpellingProgress();
		expect(committed).not.toBe(initial);
		expect(repo.getSpellingProgress()).toBe(committed);
		expect(Object.isFrozen(committed.c1)).toBe(true);
		expect(Reflect.set(committed.c1!, "attempts", 999)).toBe(false);
		expect(committed.c1?.attempts).toBe(1);
		expect(initial).toEqual({});
		authority.failNextCommit = true;
		expect(
			await repo.commitSession(
				spellingCommit({ cardId: "c1", correct: false, attemptedAt: 200 }),
			),
		).toMatchObject({ kind: "failed", retryable: false });
		expect(repo.getSpellingProgress()).toBe(committed);

		vi.spyOn(repo as any, "commitDocument").mockRejectedValueOnce(new Error("unexpected boom"));
		expect(
			await repo.commitSession(
				spellingCommit({ cardId: "c1", correct: false, attemptedAt: 300 }),
			),
		).toEqual({ kind: "failed", message: "unexpected boom", retryable: false });

		authority.commit = async () => {
			throw new FlashcardAuthorityConflictError(0, 1);
		};
		expect(
			await repo.commitSession(
				spellingCommit({ cardId: "c1", correct: false, attemptedAt: 400 }),
			),
		).toMatchObject({ kind: "failed", retryable: true });

		repo.dispose();
	});

	it("reuses previous decks when continuity reports no content change", async () => {
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const repo = new FlashcardRepository({ authority, deckIndexCache: null });
		await repo.load();
		const store = repo.createContinuityStateStore();
		const initial = await store.load();
		initial.decks.set(
			"deck-1",
			makeDeck("deck-1", [makeCard("c1", State.Review, new Date("2026-03-05T00:00:00Z"), 0)]),
		);
		await store.commit({
			...initial,
			availableTags: ["#flashcard"],
			change: { changedDeckIds: ["deck-1"], removedDeckIds: [], tagsChanged: true },
		});
		const previous = repo.getDeck("deck-1")!;
		const commit = vi.spyOn(authority, "commit");

		// Fresh-but-equal deck objects are a no-op once continuity reports no change:
		// the repository reuses the old objects and skips the durable write.
		const state = await store.load();
		state.decks.set("deck-1", structuredClone(previous));
		await store.commit({
			...state,
			change: { changedDeckIds: [], removedDeckIds: [], tagsChanged: false },
		});

		expect(repo.getDeck("deck-1")).toBe(previous);
		expect(commit).not.toHaveBeenCalled();
		repo.dispose();
	});

	it("replaces the spelling snapshot after external learning reloads", async () => {
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const repo = new FlashcardRepository({ authority });
		await repo.load();
		const before = repo.getSpellingProgress();
		const revision = repo.getRevision();
		authority.replaceExternal(DEFAULT_SETTINGS, {
			cards: {},
			decks: {},
			studyHistory: [],
			spellingProgress: {
				c1: { attempts: 3, correctAttempts: 2, correctStreak: 1, lastAttemptAt: 100 },
			},
			continuity: { sources: {}, issues: [], journal: null },
		});
		await vi.waitFor(() => expect(repo.getRevision()).toBeGreaterThan(revision));
		const after = repo.getSpellingProgress();
		expect(after).not.toBe(before);
		expect(after.c1?.attempts).toBe(3);
		expect(Object.isFrozen(after.c1)).toBe(true);
		expect(repo.getSpellingProgress()).toBe(after);
		repo.dispose();
	});
	it("initializes with empty decks and passes settings through from WorkbenchStore", async () => {
		const backend = createMockBackend({
			schemaVersion: 2,
			settings: { ...DEFAULT_SETTINGS, dailyNewCards: 30 },
		});
		const store = new WorkbenchStore(backend);
		const repo = new FlashcardRepository({
			authority: new WorkbenchFlashcardAuthority({ store }),
			deckIndexCache: null,
		});

		await repo.load();

		expect(repo.getAllDecks()).toEqual([]);
		expect(repo.getSettings().dailyNewCards).toBe(30);
		expect(repo.getRevision()).toBe(1);
	});

	it("restores learning first and reads the deck index only when requested", async () => {
		const deck = makeDeck("deck-1", [
			makeCard("c1", State.Review, new Date("2026-03-01T12:00:00.000Z"), 0),
		]);
		const backend = createMockBackend({
			schemaVersion: 2,
			settings: DEFAULT_SETTINGS,
			learning: {
				cards: {
					c1: {
						fsrsCard: {
							due: "2026-03-01T12:00:00.000Z",
							stability: 5,
							difficulty: 4,
							elapsed_days: 2,
							scheduled_days: 5,
							reps: 2,
							lapses: 0,
							state: State.Review,
							last_review: "2026-02-24T12:00:00.000Z",
							learning_steps: 0,
						},
					},
				},
				decks: {
					"deck-1": { studyCount: 7, lastStudied: "2026-03-01T00:00:00.000Z" },
				},
				studyHistory: [],
				spellingProgress: {},
				continuity: { sources: {}, issues: [], journal: null },
			},
			cache: { deckIndexVersion: 1 },
		});
		const mockCacheStore = {
			load: vi.fn().mockResolvedValue({
				version: 1,
				updatedAt: new Date().toISOString(),
				availableTags: ["#flashcard"],
				decks: { "deck-1": serializeDeck(deck) },
			}),
			save: vi.fn(),
		};

		const store = new WorkbenchStore(backend);
		const repo = new FlashcardRepository({
			authority: new WorkbenchFlashcardAuthority({ store }),
			deckIndexCache: mockCacheStore,
		});

		await repo.load();
		expect(mockCacheStore.load).not.toHaveBeenCalled();
		expect(repo.getAllDecks().flatMap((deck) => deck.cards)[0]?.fsrsCard.stability).toBe(5);
		expect(repo.hasAvailableTagsSnapshot()).toBe(false);
		await repo.loadDeckIndex();
		expect(mockCacheStore.load).toHaveBeenCalledOnce();

		const restoredDecks = repo.getAllDecks();
		expect(restoredDecks).toHaveLength(1);
		expect(restoredDecks[0]?.studyCount).toBe(7);
		expect(restoredDecks[0]?.cards[0]?.fsrsCard.stability).toBe(5);
		expect(repo.getAvailableTags()).toEqual(["#flashcard"]);
	});

	it("migrates legacy V1 decks into V2 learning state and saves to WorkbenchStore", async () => {
		const deck = makeDeck("legacy-deck", [
			makeCard("c1", State.New, new Date("2026-01-01T00:00:00.000Z"), 0),
		]);
		const backend = createMockBackend({
			decks: { "legacy-deck": serializeDeck(deck) },
			studyHistory: [
				{
					deckId: "legacy-deck",
					deckName: "Test Deck",
					reviewCount: 5,
					correctCount: 4,
					totalDurationMs: 10000,
					date: "2026-01-01",
					timestamp: 123456789,
				},
			],
			availableTags: ["#legacy"],
		});

		const store = new WorkbenchStore(backend);
		const repo = new FlashcardRepository({
			authority: new WorkbenchFlashcardAuthority({ store }),
			deckIndexCache: null,
		});

		await repo.load();

		expect(repo.getAllDecks()).toHaveLength(1);
		expect(repo.getStudyHistory()).toHaveLength(1);
		expect(repo.getLearningFootprint(new Date(2026, 0, 1)).todayTotalSeconds).toBe(0);

		// Saved partition to store
		const savedLearning = store.getPartition<any>("learning");
		expect(savedLearning).toBeDefined();
		expect(savedLearning.decks["legacy-deck"].studyCount).toBe(3);
		expect(savedLearning.cards["c1"]).toBeDefined();
		expect(store.getRawDocument()).not.toHaveProperty("decks");
		expect(store.getRawDocument()).not.toHaveProperty("studyHistory");
		expect(store.getRawDocument()).not.toHaveProperty("availableTags");
	});

	it("commits session transitions atomically and updates learning partition", async () => {
		const initialDeck = makeDeck("deck-1", [
			makeCard("c1", State.New, new Date("2026-01-01T00:00:00.000Z"), 0),
			makeCard("c2", State.New, new Date("2026-01-01T00:00:00.000Z"), 1),
		]);
		const backend = createMockBackend({
			schemaVersion: 2,
			settings: DEFAULT_SETTINGS,
			learning: {
				cards: {},
				decks: { "deck-1": { studyCount: 0, lastStudied: null } },
				studyHistory: [],
				spellingProgress: {},
				continuity: { sources: {}, issues: [], journal: null },
			},
			cache: { deckIndexVersion: 1 },
		});
		const mockCacheStore = {
			load: vi.fn().mockResolvedValue({
				version: 1,
				updatedAt: new Date().toISOString(),
				availableTags: ["#flashcard"],
				decks: { "deck-1": serializeDeck(initialDeck) },
			}),
			save: vi.fn(),
		};

		const store = new WorkbenchStore(backend);
		const repo = new FlashcardRepository({
			authority: new WorkbenchFlashcardAuthority({ store }),
			deckIndexCache: mockCacheStore,
		});
		await repo.load();

		const listener = vi.fn();
		await repo.loadDeckIndex();
		repo.subscribe(listener);

		const occurredAt = new Date(2026, 2, 1, 12).getTime();
		await repo.commitSession(
			mergeCommits(
				answerCommit({
					deckId: "deck-1",
					cardId: "c1",
					fsrsCard: {
						...createEmptyCard(),
						due: new Date("2026-03-05T00:00:00.000Z"),
						state: State.Review,
					},
				}),
				spellingCommit({ cardId: "c1", correct: true, attemptedAt: Date.now() }),
				recordCommit({
					mode: "study",
					deckId: "deck-1",
					deckName: "Test Deck",
					occurredAt,
					activity: {
						completion: "completed",
						answerCount: 3,
						durationSeconds: 5000,
					},
					history: { cardCount: 1, durationSeconds: 5000 },
				}),
			),
		);

		const updatedDeck = repo.getDeck("deck-1")!;
		expect(updatedDeck.studyCount).toBe(1);
		expect(updatedDeck.lastStudied).toBe(new Date(2026, 2, 1, 12).toISOString());
		expect(updatedDeck.cards[0]?.fsrsCard.state).toBe(State.Review);
		expect(repo.getSpellingProgress()["c1"]?.correctAttempts).toBe(1);
		expect(repo.getStudyHistory()).toHaveLength(1);
		expect(repo.getLearningFootprint(new Date(2026, 2, 1, 13)).today).toMatchObject({
			answers: { study: 3, practice: 0, spelling: 0 },
			completedAnswers: { study: 3, practice: 0, spelling: 0 },
		});
		expect(listener).toHaveBeenCalledTimes(1);

		// WorkbenchStore partition was updated; the persisted card map is compact
		// and decodes back to the in-memory learning document.
		const persisted = store.getPartition<unknown>("learning");
		expect(persisted).toMatchObject({ cardsFormat: 1 });
		const learning = decodePersistedLearning(persisted);
		expect(learning.decks["deck-1"]?.studyCount).toBe(1);
		expect(learning.cards["c1"]?.fsrsCard.state).toBe(State.Review);
	});

	it("persists challenge progress, activity, and history atomically without changing FSRS", async () => {
		const card = makeCard("c1", State.Review, new Date("2026-03-05T00:00:00.000Z"), 0);
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS, {
			cards: {
				c1: { fsrsCard: serializeDeck(makeDeck("deck-1", [card])).cards[0]!.fsrsCard },
			},
			decks: { "deck-1": { studyCount: 0, lastStudied: null } },
			studyHistory: [],
			dailyLearningActivities: [],
			spellingProgress: {},
			continuity: { sources: {}, issues: [], journal: null },
		});
		const repo = new FlashcardRepository({ authority, deckIndexCache: null });
		await repo.load();
		const originalFsrs = repo.getCard("deck-1", "c1")?.fsrsCard;
		const occurredAt = new Date(2026, 2, 5, 12).getTime();
		const progress = challengeProgress();

		await repo.commitSession(
			mergeCommits(
				recordCommit({
					mode: "challenge",
					deckId: "challenge",
					deckName: "Challenge",
					occurredAt,
					activity: {
						completion: "completed",
						answerCount: 2,
						durationSeconds: 20,
					},
					history: { cardCount: 1, durationSeconds: 20 },
				}),
				challengeCommit({ progress, expectedProgress: null }),
			),
		);

		expect(repo.getChallengeProgress()).toEqual(progress);
		expect(repo.getChallengeProgress()).not.toBe(progress);
		expect(repo.getStudyHistory()).toMatchObject([{ mode: "challenge", cardCount: 1 }]);
		expect(repo.getLearningFootprint(new Date(2026, 2, 5, 13)).today).toMatchObject({
			answers: { challenge: 2 },
			seconds: { challenge: 20 },
			completedSessions: { challenge: 1 },
		});
		expect(repo.getCard("deck-1", "c1")?.fsrsCard).toEqual(originalFsrs);
		expect((await authority.read()).content).toMatchObject({
			kind: "current",
			learning: { challengeProgress: progress },
		});
	});

	it("does not expose or persist a challenge candidate when the atomic commit fails", async () => {
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const repo = new FlashcardRepository({ authority, deckIndexCache: null });
		await repo.load();
		const revision = repo.getRevision();
		authority.failNextCommit = true;

		expect(
			await repo.commitSession(
				challengeCommit({ progress: challengeProgress(), expectedProgress: null }),
			),
		).toMatchObject({ kind: "failed" });

		expect(repo.getChallengeProgress()).toBeNull();
		expect(repo.getRevision()).toBe(revision);
	});

	it("computes deck stats accurately", async () => {
		const now = new Date("2026-03-01T12:00:00.000Z");
		const deck = makeDeck("deck-1", [
			makeCard("c1", State.New, new Date("2026-01-01T00:00:00.000Z"), 0),
			makeCard("c2", State.Learning, new Date("2026-03-01T10:00:00.000Z"), 1), // due
			makeCard("c3", State.Review, new Date("2026-03-01T14:00:00.000Z"), 2), // future
			makeCard("c4", State.Review, new Date("2026-03-01T08:00:00.000Z"), 3), // due
		]);

		const backend = createMockBackend();
		const store = new WorkbenchStore(backend);
		const repo = new FlashcardRepository({
			authority: new WorkbenchFlashcardAuthority({ store }),
			deckIndexCache: null,
		});

		const stats = repo.getDeckStats(deck, now);
		expect(stats.totalCards).toBe(4);
		expect(stats.newCards).toBe(1);
		expect(stats.dueCards).toBe(2);
		expect(stats.learningCards).toBe(1);
		expect(stats.reviewCards).toBe(2);
	});

	it("commits continuity state and prunes deleted spelling progress", async () => {
		const c1 = makeCard("c1", State.Review, new Date(), 0);
		const c2 = makeCard("c2", State.Review, new Date(), 1);
		const initialDeck = makeDeck("deck-1", [c1, c2]);

		const backend = createMockBackend({
			decks: { "deck-1": serializeDeck(initialDeck) },
			settings: DEFAULT_SETTINGS,
			spellingProgress: {
				c1: { attempts: 1, correctAttempts: 1, correctStreak: 1, lastAttemptAt: 100 },
				c2: { attempts: 2, correctAttempts: 0, correctStreak: 0, lastAttemptAt: 100 },
			},
		});
		const store = new WorkbenchStore(backend);
		const repo = new FlashcardRepository({
			authority: new WorkbenchFlashcardAuthority({ store }),
			deckIndexCache: null,
		});
		await repo.load();

		const continuityStore = repo.createContinuityStateStore();
		const initialContinuity = await continuityStore.load();
		const previousProgress = repo.getSpellingProgress();
		expect(initialContinuity.configuredTags).toEqual(DEFAULT_SETTINGS.flashcardTags);

		// Commit new continuity where card c2 is removed
		const updatedDeck = makeDeck("deck-1", [c1]);
		await continuityStore.commit({
			configuredTags: ["#flashcard"],
			availableTags: ["#flashcard", "#extra"],
			decks: new Map([["deck-1", updatedDeck]]),
			continuity: {
				sources: { "notes/deck.md": { type: "current" } },
				issues: [],
				journal: null,
			},
		});

		expect(repo.getAllDecks()).toHaveLength(1);
		expect(repo.getAvailableTags()).toContain("#extra");
		// c2 was deleted from decks, so spelling progress for c2 was pruned
		expect(repo.getSpellingProgress()["c1"]).toBeDefined();
		expect(repo.getSpellingProgress()["c2"]).toBeUndefined();
		expect(repo.getSpellingProgress()).not.toBe(previousProgress);
		expect(previousProgress.c2).toBeDefined();
	});

	it("records word list visits into study history and persists them", async () => {
		const backend = createMockBackend({
			schemaVersion: 2,
			settings: DEFAULT_SETTINGS,
			learning: {
				cards: {},
				decks: {},
				studyHistory: [],
				spellingProgress: {},
				continuity: { sources: {}, issues: [], journal: null },
			},
		});
		const store = new WorkbenchStore(backend);
		const repo = new FlashcardRepository({
			authority: new WorkbenchFlashcardAuthority({ store }),
			deckIndexCache: null,
		});
		await repo.load();

		await repo.recordWordListVisit("deck-1", "My Deck", 1000, 7000);

		expect(repo.getStudyHistory()).toHaveLength(1);
		expect(repo.getStudyHistory()[0]?.deckName).toBe("My Deck");
		expect(repo.getStudyHistory()[0]?.duration).toBe(6);
		expect(repo.getLearningFootprint(new Date(7_000)).today.seconds["word-list"]).toBe(6);
	});

	it("ignores malformed persisted challenge progress without losing other learning data", async () => {
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS, {
			cards: {},
			decks: {},
			studyHistory: [],
			dailyLearningActivities: [],
			spellingProgress: {},
			challengeProgress: { version: 99 } as never,
			continuity: { sources: {}, issues: [], journal: null },
		});
		const repo = new FlashcardRepository({ authority, deckIndexCache: null });

		await repo.load();

		expect(repo.getChallengeProgress()).toBeNull();
		expect(repo.getStudyHistory()).toEqual([]);
	});

	it("rehydrates the complete learning snapshot after external Sync", async () => {
		const backend = createMockBackend({
			schemaVersion: 2,
			settings: DEFAULT_SETTINGS,
			learning: {
				cards: {},
				decks: {},
				studyHistory: [],
				spellingProgress: {},
				continuity: { sources: {}, issues: [], journal: null },
			},
		});
		const store = new WorkbenchStore(backend);
		const repo = new FlashcardRepository({
			authority: new WorkbenchFlashcardAuthority({ store }),
			deckIndexCache: null,
		});
		await repo.load();

		backend.data = {
			schemaVersion: 2,
			settings: { ...DEFAULT_SETTINGS, dailyNewCards: 31 },
			learning: {
				cards: {
					synced: {
						sourceFile: "notes/external.md",
						fsrsCard: {
							due: "2026-04-01T00:00:00.000Z",
							stability: 3,
							difficulty: 4,
							elapsed_days: 1,
							scheduled_days: 3,
							reps: 2,
							lapses: 0,
							state: State.Review,
							last_review: null,
							learning_steps: 0,
						},
					},
				},
				decks: { "notes/external.md": { studyCount: 9, lastStudied: null } },
				studyHistory: [
					{
						deckId: "notes/external.md",
						deckName: "External",
						reviewCount: 1,
						correctCount: 1,
						totalDurationMs: 1000,
						date: "2026-04-01",
						timestamp: 1,
					},
				],
				dailyLearningActivities: [
					{
						date: "2026-04-01",
						answers: { study: 1, practice: 0, spelling: 0 },
						seconds: { study: 10, practice: 0, spelling: 0, "word-list": 0 },
						completedAnswers: { study: 1, practice: 0, spelling: 0 },
						completedSessions: { study: 1, practice: 0, spelling: 0 },
					},
				],
				spellingProgress: {
					synced: {
						attempts: 2,
						correctAttempts: 2,
						correctStreak: 2,
						lastAttemptAt: 1,
					},
				},
				challengeProgress: challengeProgress("synced-challenge"),
				continuity: {
					sources: { "notes/external.md": { type: "current" } },
					issues: [],
					journal: null,
				},
			},
		};
		await store.reloadExternalSettings();

		await vi.waitFor(() => {
			expect(repo.getSettings().dailyNewCards).toBe(31);
			expect(repo.getDeck("notes/external.md")?.studyCount).toBe(9);
			expect(repo.getStudyHistory()).toHaveLength(1);
			expect(
				repo.getLearningFootprint(new Date(2026, 3, 1, 12)).today.completedSessions.study,
			).toBe(1);
			expect(repo.getSpellingProgress().synced?.correctStreak).toBe(2);
			expect(repo.getChallengeProgress()?.round?.id).toBe("synced-challenge");
		});
	});

	it("keeps the observable snapshot and revision unchanged when authority persistence fails", async () => {
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const repo = new FlashcardRepository({ authority, deckIndexCache: null });
		await repo.load();
		const revision = repo.getRevision();
		authority.failNextCommit = true;

		await expect(repo.recordWordListVisit("deck", "Deck", 0, 6_000)).rejects.toMatchObject({
			code: "authority-write-failed",
		});

		expect(repo.getRevision()).toBe(revision);
		expect(repo.getStudyHistory()).toEqual([]);
		expect(repo.getLearningFootprint(new Date(6_000)).todayTotalSeconds).toBe(0);
	});

	it("keeps the occurrence day fixed while retrying an authority conflict", async () => {
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const repo = new FlashcardRepository({ authority, deckIndexCache: null });
		await repo.load();
		authority.conflictNextCommit = true;
		const occurredAt = new Date(2026, 2, 1, 23, 59).getTime();

		await repo.commitSession(
			recordCommit({
				mode: "practice",
				deckId: "deck",
				deckName: "Deck",
				occurredAt,
				activity: { completion: "completed", answerCount: 2, durationSeconds: 30 },
				history: { cardCount: 2, durationSeconds: 30 },
			}),
		);

		expect(repo.getLearningFootprint(new Date(2026, 2, 1, 23, 59)).today).toMatchObject({
			date: "2026-03-01",
			answers: { practice: 2 },
			completedSessions: { practice: 1 },
		});
		expect(repo.getStudyHistory()).toMatchObject([
			{ date: "2026-03-01", timestamp: occurredAt },
		]);
	});

	it("does not roll back a durable continuity commit when the rebuildable cache fails", async () => {
		const cache = {
			load: vi.fn().mockResolvedValue(null),
			save: vi.fn().mockRejectedValue(new Error("cache unavailable")),
		};
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const repo = new FlashcardRepository({ authority, deckIndexCache: cache });
		await repo.load();
		const state = await repo.createContinuityStateStore().load();
		const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

		await repo.createContinuityStateStore().commit(state);

		await vi.waitFor(() => expect(cache.save).toHaveBeenCalledOnce());
		expect(repo.getRevision()).toBe(2);
		warning.mockRestore();
	});

	it("automatically loads data and configured tags on continuity store load without prior explicit load", async () => {
		const authority = new MemoryFlashcardAuthority({
			...DEFAULT_SETTINGS,
			flashcardTags: ["#words", "#grammar"],
		});
		const repo = new FlashcardRepository({ authority, deckIndexCache: null });

		// Intentionally do NOT call repo.load() before accessing continuity store.
		const stateStore = repo.createContinuityStateStore();
		const state = await stateStore.load();

		expect(state.configuredTags).toEqual(["#words", "#grammar"]);
		expect(repo.getRevision()).toBe(1);
	});

	it("uses initialSettings synchronously before load completes", () => {
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const initialSettings = {
			...DEFAULT_SETTINGS,
			flashcardTags: ["#immediateTag"],
			dailyNewCards: 50,
		};
		const repo = new FlashcardRepository({
			authority,
			deckIndexCache: null,
			initialSettings,
		});

		expect(repo.getSettings().flashcardTags).toEqual(["#immediateTag"]);
		expect(repo.getSettings().dailyNewCards).toBe(50);
	});

	it("deduplicates concurrent load operations into a single execution", async () => {
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const readSpy = vi.spyOn(authority, "read");
		const repo = new FlashcardRepository({ authority, deckIndexCache: null });

		await Promise.all([repo.load(), repo.load(), repo.load()]);

		expect(readSpy).toHaveBeenCalledTimes(1);
		expect(repo.getRevision()).toBe(1);
	});
	it("applies a settings-only change without reloading learning state", async () => {
		const backend = createMockBackend({
			schemaVersion: 2,
			settings: DEFAULT_SETTINGS,
		});
		const store = new WorkbenchStore(backend);
		const authority = new WorkbenchFlashcardAuthority({ store });
		const repo = new FlashcardRepository({ authority, deckIndexCache: null });
		await repo.loadDeckIndex();
		const state = await repo.createContinuityStateStore().load();
		state.decks.set(
			"deck-1",
			makeDeck("deck-1", [makeCard("c1", State.New, new Date("2026-03-01T00:00:00Z"), 0)]),
		);
		await repo.createContinuityStateStore().commit(state);

		const deck = repo.getDeck("deck-1");
		const structureRevision = repo.getDeckStructureRevision();
		const read = vi.spyOn(authority, "read");

		await store.saveSettings({ ...store.getSettings(), dailyNewCards: 99 });
		await vi.waitFor(() => expect(repo.getSettings().dailyNewCards).toBe(99));

		// Settings-only commits must not re-deserialize every deck and card.
		expect(repo.getDeck("deck-1")).toBe(deck);
		expect(read).not.toHaveBeenCalled();
		// Eligibility read models still invalidate through the structure revision.
		expect(repo.getDeckStructureRevision()).toBe(structureRevision + 1);
		repo.dispose();
	});

	it("skips the rebuildable deck-index cache write when continuity is unchanged", async () => {
		let cached: unknown = null;
		const save = vi.fn(async (next: unknown) => {
			cached = next;
		});
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const repo = new FlashcardRepository({
			authority,
			deckIndexCache: {
				load: async () => cached as never,
				save,
			},
		});
		await repo.loadDeckIndex();
		const state = await repo.createContinuityStateStore().load();
		state.decks.set(
			"deck-1",
			makeDeck("deck-1", [makeCard("c1", State.New, new Date("2026-03-01T00:00:00Z"), 0)]),
		);
		await repo.createContinuityStateStore().commit(state);
		expect(save).toHaveBeenCalledTimes(1);

		const unchanged = await repo.createContinuityStateStore().load();
		await repo.createContinuityStateStore().commit(unchanged);

		// The no-op sync must not rewrite the rebuildable cache.
		expect(save).toHaveBeenCalledTimes(1);
		repo.dispose();
	});

	it("adds answers without mutating a previously committed learning document", async () => {
		const backend = createMockBackend({
			schemaVersion: 2,
			settings: DEFAULT_SETTINGS,
			learning: {
				cards: {},
				decks: {},
				studyHistory: [],
				spellingProgress: {},
				continuity: { sources: {}, issues: [], journal: null },
			},
		});
		const store = new WorkbenchStore(backend);
		const repo = new FlashcardRepository({
			authority: new WorkbenchFlashcardAuthority({ store }),
			deckIndexCache: null,
		});
		await repo.loadDeckIndex();
		const state = await repo.createContinuityStateStore().load();
		state.decks.set(
			"deck-1",
			makeDeck("deck-1", [makeCard("c1", State.Review, new Date("2026-03-01T00:00:00Z"), 0)]),
		);
		await repo.createContinuityStateStore().commit(state);

		// The authority adopts the repository's copy-on-write document by reference,
		// so every later transition must produce a new document instead of mutating
		// the one the store already committed.
		const committed = store.getPartition("learning");
		const committedJson = JSON.stringify(committed);

		for (const day of [2, 3]) {
			await repo.commitSession(
				answerCommit({
					deckId: "deck-1",
					cardId: "c1",
					fsrsCard: {
						...createEmptyCard(new Date(`2026-03-0${day}T00:00:00Z`)),
						reps: day,
					},
				}),
			);
		}

		expect(JSON.stringify(committed)).toBe(committedJson);
		expect(store.getPartition("learning")).not.toBe(committed);
		repo.dispose();
	});

	it("dedupes source-change notifications and rejects queued work after dispose", async () => {
		const authority = new MemoryFlashcardAuthority(DEFAULT_SETTINGS);
		const repo = new FlashcardRepository({ authority, deckIndexCache: null });
		await repo.loadDeckIndex();

		const revisions = vi.fn();
		const sources = vi.fn();
		repo.subscribe(revisions);
		repo.subscribeSourceChanges(sources);

		const state = await repo.createContinuityStateStore().load();
		state.decks.set(
			"deck-1",
			makeDeck("deck-1", [makeCard("c1", State.New, new Date("2026-03-01T00:00:00Z"), 0)]),
		);
		await repo.createContinuityStateStore().commit(state);
		expect(revisions).toHaveBeenCalledTimes(1);
		expect(sources).toHaveBeenCalledTimes(1);

		// A pure card review bumps revision but does not re-emit unchanged structure/challenge revisions.
		await repo.commitSession(
			answerCommit({
				deckId: "deck-1",
				cardId: "c1",
				fsrsCard: { ...createEmptyCard(new Date("2026-03-02T00:00:00Z")), reps: 1 },
			}),
		);
		expect(revisions).toHaveBeenCalledTimes(2);
		expect(sources).toHaveBeenCalledTimes(1);

		repo.dispose();
		await expect(
			repo.commitSession(
				answerCommit({
					deckId: "deck-1",
					cardId: "c1",
					fsrsCard: { ...createEmptyCard(new Date("2026-03-03T00:00:00Z")), reps: 2 },
				}),
			),
		).resolves.toMatchObject({
			kind: "failed",
			message: "Flashcard persistence is disposed",
			retryable: false,
		});
	});
});
