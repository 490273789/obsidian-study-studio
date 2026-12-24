import { describe, expect, it, vi } from "vite-plus/test";
import { createEmptyCard } from "ts-fsrs";

vi.mock("obsidian", () => ({ Component: class {}, Notice: class {} }));
import type { Deck } from "../../../../core/shared/types";
import type { DeckHome, DeckHomeAction, DeckHomeOutcome } from "../../domain/decks/deckHome";
import type {
	CardChangeOutcome,
	CardEditPreparation,
	CardIdentityContinuity,
} from "../../domain/identity/cardIdentityContinuity";
import type {
	ActionFor,
	ActiveStudySnapshot,
	LifecycleOutcome,
	LifecycleReference,
	PracticeResultSnapshot,
	SessionLifecycle,
	SessionLifecycleSnapshot,
	SessionStartRequest,
	StudyResultSnapshot,
} from "../../domain/sessions/sessionLifecycle";
import { FlashcardShell, type PageIdentity } from "../flashcardShell";
import * as routes from "../routes";

class ScriptedLifecycle implements SessionLifecycle {
	dispose(): void {}
	readonly listeners = new Set<() => void>();
	readonly actions: Array<{ reference: LifecycleReference; action: unknown }> = [];
	startImpl: (request: SessionStartRequest) => Promise<LifecycleOutcome> = async () =>
		rejected(this.snapshot);
	actImpl: (reference: LifecycleReference, action: unknown) => Promise<LifecycleOutcome> =
		async () => rejected(this.snapshot);

	constructor(private snapshot: SessionLifecycleSnapshot) {}

	getSnapshot(): SessionLifecycleSnapshot {
		return this.snapshot;
	}
	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}
	start(request: SessionStartRequest): Promise<LifecycleOutcome> {
		return this.startImpl(request);
	}
	act<R extends LifecycleReference>(
		reference: R,
		action: ActionFor<R>,
	): Promise<LifecycleOutcome> {
		this.actions.push({ reference, action });
		return this.actImpl(reference, action);
	}
	publish(snapshot: SessionLifecycleSnapshot): void {
		this.snapshot = snapshot;
		for (const listener of this.listeners) listener();
	}
}

function makeDeck(id: string, name = "Deck"): Deck {
	return {
		id,
		name,
		filePath: `${id}.md`,
		tag: `#${id}`,
		cards: [],
		studyCount: 0,
		lastStudied: null,
	};
}

class ScriptedHome implements Pick<DeckHome, "act" | "getDeck" | "subscribe" | "getSnapshot"> {
	readonly actions: DeckHomeAction[] = [];
	readonly listeners = new Set<() => void>();
	decks: Deck[] = [makeDeck("deck")];
	actImpl: (action: DeckHomeAction) => Promise<DeckHomeOutcome> = async () => ({
		kind: "applied",
	});

	getDeck = (deckId: string): Deck | undefined => this.decks.find((deck) => deck.id === deckId);

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	getSnapshot = () =>
		({
			revision: 1,
			evaluatedAt: 0,
			decks: this.decks,
			studyHistory: [],
			challenge: { savedRoundId: null, eligibleCount: 0, lastMode: "random", round: null },
		}) as unknown as ReturnType<DeckHome["getSnapshot"]>;

	act(action: DeckHomeAction): Promise<DeckHomeOutcome> {
		this.actions.push(action);
		return this.actImpl(action);
	}

	publish(decks: Deck[]): void {
		this.decks = decks;
		for (const listener of this.listeners) listener();
	}
}

function idle(
	revision = 1,
	lastEnd: {
		id: string;
		reason: "source-change";
		mode: "study";
		originDeck: { id: string; name: string };
		answerEventCount: number;
	} | null = null,
): SessionLifecycleSnapshot {
	return { kind: "idle", revision, reference: { kind: "idle", key: "idle", revision }, lastEnd };
}

function active(revision = 1, key = "active"): ActiveStudySnapshot {
	return {
		kind: "active",
		mode: "study",
		revision,
		reference: { kind: "active", mode: "study", key, revision },
		originDeck: { id: "deck", name: "Deck" },
		startTime: 0,
		currentCard: {
			identity: "one",
			currentDeckId: "deck",
			front: "one",
			back: "one",
			sourceFile: "deck.md",
			indexInFile: 0,
		},
		progress: { current: 1, completed: 0, total: 1, percent: 0, label: "1/1" },
		answerEventCount: 0,
		direction: "normal",
		canPrevious: false,
	};
}

function result(revision = 1, key = "result"): StudyResultSnapshot {
	return {
		kind: "result",
		mode: "study",
		revision,
		reference: { kind: "result", mode: "study", key, revision },
		originDeck: { id: "deck", name: "Deck" },
		completedAt: 0,
		cardCount: 1,
		totalReviews: 1,
		timeSpent: 1,
		ratingCounts: { 1: 0, 2: 0, 3: 1, 4: 0, 5: 0 },
		restartOrigin: {
			mode: "study",
			deckId: "deck",
			studyOrder: "sequential",
			direction: "normal",
		},
	};
}

function practiceResult(
	selection: PracticeResultSnapshot["restartOrigin"]["selection"],
): PracticeResultSnapshot {
	return {
		kind: "result",
		mode: "practice",
		revision: 1,
		reference: { kind: "result", mode: "practice", key: "practice-result", revision: 1 },
		originDeck: { id: "deck", name: "Deck" },
		completedAt: 0,
		direction: "reversed",
		totalQuestions: 2,
		correctCount: 2,
		incorrectCount: 0,
		accuracy: 100,
		timeSpent: 1,
		incorrectCards: [],
		restartOrigin: { mode: "practice", deckId: "deck", direction: "reversed", selection },
	};
}

function activePractice(): SessionLifecycleSnapshot {
	return {
		...active(2, "practice"),
		mode: "practice",
		reference: { kind: "active", mode: "practice", key: "practice", revision: 2 },
	};
}

function ready(cardId: string, front = "front"): CardEditPreparation {
	return {
		kind: "ready",
		card: {
			id: cardId,
			front,
			back: "back",
			sourceFile: "deck.md",
			indexInFile: 0,
			fsrsCard: createEmptyCard(),
		},
	};
}

function rejected(snapshot: SessionLifecycleSnapshot): LifecycleOutcome {
	return { kind: "rejected", reason: "stale-reference", snapshot };
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((done, fail) => {
		resolve = done;
		reject = fail;
	});
	return { promise, resolve, reject };
}

async function flush(): Promise<void> {
	for (let i = 0; i < 8; i++) await Promise.resolve();
}

function mounted(
	options: {
		initial?: SessionLifecycleSnapshot;
		language?: "zh" | "en";
		starterTag?: () => string;
		prepare?: (deckId: string, cardId: string) => Promise<CardEditPreparation>;
		change?: (
			change: Parameters<CardIdentityContinuity["change"]>[0],
		) => Promise<CardChangeOutcome>;
	} = {},
) {
	const lifecycle = new ScriptedLifecycle(options.initial ?? idle());
	const home = new ScriptedHome();
	const prepare = vi.fn(options.prepare ?? (async (_deckId, cardId) => ready(cardId)));
	const change = vi.fn<CardIdentityContinuity["change"]>(
		options.change ?? (async () => ({ kind: "applied" })),
	);
	const notify = vi.fn();
	const shell = new FlashcardShell({
		lifecycle,
		home,
		continuity: { prepareEdit: prepare, change },
		ownerId: "view-a",
		language: options.language ?? "zh",
		starterTag: options.starterTag,
		notify,
	});
	const cleanup = shell.mount();
	return { shell, lifecycle, home, prepare, change, notify, cleanup };
}

const draft = { deckId: " deck.md ", front: " front ", back: " back ", explanation: " note " };

describe("FlashcardShell navigation, lifecycle, and confirmation", () => {
	it("only navigates to deck destinations accepted by DeckHome", async () => {
		const { shell, home } = mounted();
		for (const destination of ["study", "practice", "spelling", "word-list"] as const) {
			home.actImpl = async () => ({ kind: "navigation", destination, deckId: "deck" });
			await shell.navigate(destination, "deck");
			expect(shell.getSnapshot().view).toEqual(
				destination === "spelling"
					? { type: "practice-setup", deckId: "deck", initialKind: "spelling" }
					: {
							type:
								destination === "word-list" ? "word-list" : `${destination}-setup`,
							deckId: "deck",
						},
			);
		}
		home.actImpl = async () => ({ kind: "rejected", reason: "deck-empty" });
		await shell.navigate("study", "missing");
		expect(shell.getSnapshot().view).toEqual({ type: "word-list", deckId: "deck" });
	});

	it("does not let an older navigation overwrite home or a newer navigation", async () => {
		const { shell, home } = mounted();
		home.publish([makeDeck("old"), makeDeck("new")]);
		const first = deferred<DeckHomeOutcome>();
		home.actImpl = async () => first.promise;
		const pending = shell.navigate("study", "deck");
		shell.goHome();
		first.resolve({ kind: "navigation", destination: "study", deckId: "deck" });
		await pending;
		expect(shell.getSnapshot().view).toEqual({ type: "home" });

		const older = deferred<DeckHomeOutcome>();
		home.actImpl = async (action) =>
			action.kind === "navigate" && action.deckId === "old"
				? older.promise
				: { kind: "navigation", destination: "word-list", deckId: "new" };
		const oldPending = shell.navigate("study", "old");
		await shell.navigate("word-list", "new");
		older.resolve({ kind: "navigation", destination: "study", deckId: "old" });
		await oldPending;
		expect(shell.getSnapshot().view).toEqual({ type: "word-list", deckId: "new" });
	});

	it("reports failed starts and suppresses their completion after cleanup", async () => {
		const { shell, lifecycle, notify, cleanup } = mounted();
		const outcome = deferred<LifecycleOutcome>();
		lifecycle.startImpl = async () => outcome.promise;
		const pending = shell.start({
			mode: "study",
			deckId: "deck",
			studyOrder: "sequential",
			direction: "normal",
		});
		expect(shell.getSnapshot().busy).toBe(true);
		cleanup();
		expect(shell.getSnapshot().busy).toBe(false);
		outcome.resolve({
			kind: "failed",
			failure: { code: "read-failed", message: "不应显示", retryable: true },
			snapshot: idle(),
		});
		await pending;
		expect(notify).not.toHaveBeenCalledWith("不应显示");
	});

	it("notifies reachable semantic rejections on start", async () => {
		const cases = [
			["challenge-progress-changed", "挑战进度已更新，请重新开始挑战。"],
			["no-challenge-progress", "没有可继续的挑战进度，请重新开始。"],
			["current-card-unavailable", "当前卡片已不可用，请重试。"],
		] as const;
		for (const [reason, message] of cases) {
			const { shell, lifecycle, notify, cleanup } = mounted();
			lifecycle.startImpl = async () => ({ kind: "rejected", reason, snapshot: idle() });
			await shell.start({
				mode: "study",
				deckId: "deck",
				studyOrder: "sequential",
				direction: "normal",
			});
			expect(notify).toHaveBeenCalledWith(message);
			cleanup();
		}
	});

	it("cancels an exit confirmation when its reference changes, including a revision-only change", async () => {
		const initial = active(1, "same");
		const { shell, lifecycle } = mounted({ initial });
		const pending = shell.exit(initial.reference);
		expect(shell.getSnapshot().confirmation).not.toBeNull();
		lifecycle.publish(active(2, "same"));
		await pending;
		expect(shell.getSnapshot().confirmation).toBeNull();
		expect(lifecycle.actions).toEqual([]);
	});

	it("routes home only after a successful exit and reports failed or busy exits", async () => {
		const initial = active();
		const { shell, lifecycle, notify } = mounted({ initial });
		shell.show(routes.stats());
		lifecycle.actImpl = async () => ({
			kind: "failed",
			failure: { code: "persistence-failed", message: "退出失败", retryable: true },
			snapshot: initial,
		});
		const failed = shell.exit(initial.reference);
		shell.respond(shell.getSnapshot().confirmation!.id, true);
		await failed;
		expect(notify).toHaveBeenCalledWith("退出失败");
		expect(shell.getSnapshot().view).toEqual({ type: "stats" });

		const busy = active(2, "busy");
		lifecycle.publish(busy);
		lifecycle.actImpl = async () => ({ kind: "rejected", reason: "busy", snapshot: busy });
		const rejectedExit = shell.exit(busy.reference);
		shell.respond(shell.getSnapshot().confirmation!.id, true);
		await rejectedExit;
		expect(shell.getSnapshot().view).toEqual({ type: "stats" });

		const applied = active(3, "applied");
		lifecycle.publish(applied);
		lifecycle.actImpl = async () => {
			const ended = idle(4);
			lifecycle.publish(ended);
			return { kind: "applied", snapshot: ended };
		};
		const successful = shell.exit(applied.reference);
		shell.respond(shell.getSnapshot().confirmation!.id, true);
		await successful;
		expect(shell.getSnapshot().view).toEqual({ type: "home" });
	});

	it("ignores an old confirmation response and blocks confirmation execution after teardown", async () => {
		const initial = active();
		const { shell, lifecycle, cleanup } = mounted({ initial });
		const first = shell.exit(initial.reference);
		const firstId = shell.getSnapshot().confirmation!.id;
		const second = shell.startChallenge(
			{ mode: "challenge", challengeMode: "random", intent: "new", expectedRoundId: "r1" },
			true,
		);
		const secondId = shell.getSnapshot().confirmation!.id;
		expect(firstId).not.toBe(secondId);
		shell.respond(firstId, true);
		expect(shell.getSnapshot().confirmation?.id).toBe(secondId);
		cleanup();
		shell.respond(secondId, true);
		await Promise.all([first, second]);
		expect(lifecycle.actions).toEqual([]);
	});

	it("uses the reference at result click time and routes result actions accurately", async () => {
		const initial = result(1, "result-a");
		const { shell, lifecycle } = mounted({ initial });
		const pendingOutcome = deferred<LifecycleOutcome>();
		lifecycle.actImpl = async () => pendingOutcome.promise;
		const pending = shell.result(initial.reference, "restart");
		lifecycle.publish(result(2, "result-b"));
		pendingOutcome.resolve({ kind: "applied", snapshot: idle(3) });
		await pending;
		expect(shell.getSnapshot().view).toEqual({ type: "home" });
		expect(lifecycle.actions[0]).toMatchObject({
			reference: initial.reference,
			action: { kind: "dismiss" },
		});

		lifecycle.publish(initial);
		lifecycle.actImpl = async (_reference, action) => {
			const next =
				(action as { kind: string }).kind === "retry-incorrect"
					? active(3, "retry")
					: idle(3);
			lifecycle.publish(next);
			return { kind: "applied", snapshot: next };
		};
		await shell.result(initial.reference, "restart");
		expect(shell.getSnapshot().view).toEqual({
			type: "study-setup",
			deckId: "deck",
			initialStudyOrder: "sequential",
			initialDirection: "normal",
		});
		lifecycle.publish(initial);
		await shell.result(initial.reference, "home");
		expect(shell.getSnapshot().view).toEqual({ type: "home" });
	});

	it("starts study lapse practice directly and keeps result when rejected or failed", async () => {
		const initial = result();
		const { shell, lifecycle, notify } = mounted({ initial });
		shell.show(routes.stats());
		lifecycle.actImpl = async () => {
			const next = activePractice();
			lifecycle.publish(next);
			return { kind: "applied", snapshot: next, omittedCardCount: 1 };
		};
		await shell.result(initial.reference, "practice-lapses");
		expect(lifecycle.actions).toEqual([
			{ reference: initial.reference, action: { kind: "practice-lapses" } },
		]);
		expect(shell.getSnapshot().view).toEqual({ type: "stats" });
		expect(notify).toHaveBeenCalledWith("已跳过 1 张已不可用的卡片");

		const replacement = result(2, "replacement");
		lifecycle.publish(replacement);
		await shell.result(initial.reference, "practice-lapses");
		expect(lifecycle.actions).toHaveLength(1);

		lifecycle.publish(initial);
		lifecycle.actImpl = async () => ({
			kind: "failed",
			failure: { code: "read-failed", message: "index unavailable", retryable: true },
			snapshot: initial,
		});
		await shell.result(initial.reference, "practice-lapses");
		expect(lifecycle.getSnapshot()).toBe(initial);
		expect(notify).toHaveBeenCalledWith("index unavailable");
	});

	it("restarts an exact practice set through the lifecycle and preserves normal setup replay", async () => {
		const exact = practiceResult({ kind: "identities", cardIds: ["one"] });
		const { shell, lifecycle, notify } = mounted({ initial: exact });
		shell.show(routes.stats());
		lifecycle.actImpl = async () => {
			const next = activePractice();
			lifecycle.publish(next);
			return { kind: "applied", snapshot: next };
		};
		await shell.result(exact.reference, "restart");
		expect(lifecycle.actions[0]).toEqual({
			reference: exact.reference,
			action: { kind: "restart-practice" },
		});
		expect(shell.getSnapshot().view).toEqual({ type: "stats" });

		const normal = practiceResult({ kind: "range", startIndex: 1, endIndex: 2 });
		lifecycle.publish(normal);
		lifecycle.actImpl = async () => {
			const next = idle(3);
			lifecycle.publish(next);
			return { kind: "applied", snapshot: next };
		};
		await shell.result(normal.reference, "restart");
		expect(shell.getSnapshot().view).toEqual({
			type: "practice-setup",
			deckId: "deck",
			initialKind: "flip",
			initialDirection: "reversed",
			initialSelection: { kind: "range", startIndex: 1, endIndex: 2 },
		});

		lifecycle.publish(exact);
		lifecycle.actImpl = async () => ({
			kind: "rejected",
			reason: "no-eligible-cards",
			snapshot: exact,
		});
		await shell.result(exact.reference, "restart");
		expect(lifecycle.getSnapshot()).toBe(exact);
		expect(notify).toHaveBeenCalledOnce();
	});

	it("returns every mounted view home on a source-change end and acknowledges once", async () => {
		const lifecycle = new ScriptedLifecycle(active());
		const home = new ScriptedHome();
		const continuity: Pick<CardIdentityContinuity, "prepareEdit" | "change"> = {
			prepareEdit: async (_d, id) => ready(id),
			change: async () => ({ kind: "applied" }),
		};
		const first = new FlashcardShell({
			lifecycle,
			home,
			continuity,
			ownerId: "one",
			notify: vi.fn(),
		});
		const second = new FlashcardShell({
			lifecycle,
			home,
			continuity,
			ownerId: "two",
			notify: vi.fn(),
		});
		const cleanupOne = first.mount();
		const cleanupTwo = second.mount();
		first.show(routes.stats());
		second.show(routes.stats());
		lifecycle.actImpl = async () => {
			const acknowledged = idle(3);
			lifecycle.publish(acknowledged);
			return { kind: "applied", snapshot: acknowledged };
		};
		lifecycle.publish(
			idle(2, {
				id: "ended",
				reason: "source-change",
				mode: "study",
				originDeck: { id: "deck", name: "Deck" },
				answerEventCount: 0,
			}),
		);
		expect(first.getSnapshot().view).toEqual({ type: "home" });
		expect(second.getSnapshot().view).toEqual({ type: "home" });
		expect(lifecycle.actions).toEqual([]);
		await flush();
		expect(
			lifecycle.actions.filter(
				({ action }) => (action as { kind: string }).kind === "acknowledge-end",
			),
		).toHaveLength(1);
		cleanupOne();
		cleanupTwo();
	});

	it("releases its owner, clears pending confirmations and editing, and supports remount", () => {
		const { shell, lifecycle, home, cleanup } = mounted({ initial: active() });
		expect(home.listeners).toHaveLength(0);
		void shell.exit(active().reference);
		cleanup();
		expect(shell.getSnapshot().confirmation).toBeNull();
		expect(lifecycle.listeners).toHaveLength(0);
		expect(home.listeners).toHaveLength(0);
		expect(home.actions).toContainEqual({ kind: "release-owner", ownerId: "view-a" });
		const secondCleanup = shell.mount();
		expect(lifecycle.listeners).toHaveLength(1);
		expect(home.listeners).toHaveLength(0);
		secondCleanup();
	});

	it("subscribes to DeckHome only while idle on a deck route and unsubscribes during active sessions", () => {
		const { shell, lifecycle, home, cleanup } = mounted();
		expect(home.listeners).toHaveLength(0);

		shell.show(routes.wordList("deck"));
		expect(home.listeners).toHaveLength(1);

		lifecycle.publish(active());
		expect(home.listeners).toHaveLength(0);

		home.decks = [];
		lifecycle.publish(idle());
		expect(shell.getSnapshot().view).toEqual(routes.home());
		expect(home.listeners).toHaveLength(0);

		cleanup();
	});

	it("cancels challenge replacement when declined and starts with expectedRoundId when confirmed", async () => {
		const { shell, lifecycle } = mounted();
		const start = vi.fn(lifecycle.startImpl);
		lifecycle.startImpl = start;
		shell.show(routes.challengeSetup());
		const request = {
			mode: "challenge",
			challengeMode: "spelling",
			intent: "new",
			expectedRoundId: "saved",
		} as const;
		const declined = shell.startChallenge(request, true);
		const confirmation = shell.getSnapshot().confirmation!;
		expect(confirmation.message).toContain("替换");
		shell.respond(confirmation.id, false);
		await declined;
		expect(start).not.toHaveBeenCalled();
		expect(shell.getSnapshot().view.type).toBe("challenge-setup");

		const confirmed = shell.startChallenge(request, true);
		shell.respond(shell.getSnapshot().confirmation!.id, true);
		await confirmed;
		expect(start).toHaveBeenCalledExactlyOnceWith(request);
	});
});

describe("FlashcardShell card editing, real confirmations, and deck observation", () => {
	it("keeps only the latest edit preparation and suppresses stale outcomes", async () => {
		const first = deferred<CardEditPreparation>();
		const second = deferred<CardEditPreparation>();
		const { shell, prepare, notify } = mounted({
			language: "en",
			prepare: async (_deckId, cardId) => (cardId === "old" ? first.promise : second.promise),
		});

		const old = shell.openEditCard("deck.md", "old");
		const current = shell.openEditCard("deck.md", "current");
		second.resolve(ready("current", "new front"));
		await current;
		first.resolve({ kind: "not-found" });
		await old;

		expect(prepare).toHaveBeenCalledTimes(2);
		expect(shell.getSnapshot().editor).toMatchObject({
			cardId: "current",
			front: "new front",
		});
		expect(notify).not.toHaveBeenCalled();
	});

	it("drops stale preparation errors and closes editor after a route change", async () => {
		const late = deferred<CardEditPreparation>();
		const { shell, notify } = mounted({
			language: "en",
			prepare: async (_deckId, cardId) =>
				cardId === "late" ? late.promise : Promise.reject(new Error("broken")),
		});

		await shell.openEditCard("deck.md", "broken");
		expect(notify).toHaveBeenCalledWith("Could not open the card editor: broken");

		const pending = shell.openEditCard("deck.md", "late");
		shell.show(routes.stats());
		late.reject(new Error("obsolete"));
		await pending;
		expect(notify).not.toHaveBeenCalledWith("Could not open the card editor: obsolete");
		expect(shell.getSnapshot()).toMatchObject({ editor: null, preparing: false });
	});

	it("normalizes create and edit writes, keeps failed editor for retry, and prevents concurrent saves", async () => {
		const write = deferred<CardChangeOutcome>();
		let attempt = 0;
		const { shell, change, notify } = mounted({
			language: "en",
			change: async () => {
				attempt += 1;
				if (attempt === 1)
					return { kind: "failed", retryable: true, message: "write failed" };
				if (attempt === 2) return { kind: "applied", cardIdentity: "new" };
				return write.promise;
			},
		});

		shell.openCreateCard(null);
		expect(notify).toHaveBeenCalledWith("No available deck to add cards to");

		shell.openCreateCard("fixed.md");
		const createId = shell.getSnapshot().editor!.id;
		await shell.saveCard(createId, draft);
		expect(change).toHaveBeenNthCalledWith(1, {
			kind: "add",
			deckId: "deck.md",
			content: { front: "front", back: "back", explanation: "note" },
		});
		expect(shell.getSnapshot().editor).toMatchObject({
			id: createId,
			saving: false,
			error: "write failed",
		});

		await shell.saveCard(createId, draft);
		expect(shell.getSnapshot().editor).toBeNull();
		expect(notify).toHaveBeenCalledWith("Card added");

		await shell.openEditCard("fixed.md", "card");
		const editId = shell.getSnapshot().editor!.id;
		const firstSave = shell.saveCard(editId, draft);
		const duplicateSave = shell.saveCard(editId, draft);
		shell.closeCardEditor(editId);
		expect(change).toHaveBeenCalledTimes(3);
		expect(shell.getSnapshot().editor).toMatchObject({ id: editId, saving: true });
		write.resolve({ kind: "applied" });
		await Promise.all([firstSave, duplicateSave]);
		expect(shell.getSnapshot().editor).toBeNull();
	});

	it("opens starter-deck create mode when no decks exist, validates deck name, and dispatches create-deck-add", async () => {
		const { shell, home, change, notify } = mounted({
			language: "en",
			starterTag: () => "#vocab",
			change: async () => ({ kind: "applied", cardIdentity: "new-id" }),
		});
		home.publish([]);

		// Explicit null still notifies noDecks.
		shell.openCreateCard(null);
		expect(shell.getSnapshot().editor).toBeNull();
		expect(notify).toHaveBeenCalledWith("No available deck to add cards to");
		notify.mockClear();

		// Empty-state undefined opens starter deck mode with starterTag.
		shell.openCreateCard();
		const editor = shell.getSnapshot().editor;
		expect(editor).toMatchObject({
			mode: "create",
			deckId: "",
			starterTag: "#vocab",
			error: null,
		});

		// Blank starterDeckName shows inline error without calling continuity.change.
		await shell.saveCard(editor!.id, {
			deckId: "",
			starterDeckName: "   ",
			front: "apple",
			back: "苹果",
		});
		expect(change).not.toHaveBeenCalled();
		expect(shell.getSnapshot().editor?.error).toBe("Enter a deck note name");

		// Valid starterDeckName dispatches create-deck-add and notifies cardAdded.
		await shell.saveCard(editor!.id, {
			deckId: "",
			starterDeckName: "  English Vocabulary  ",
			front: " apple ",
			back: " 苹果 ",
			explanation: " fruit ",
		});
		expect(change).toHaveBeenCalledExactlyOnceWith({
			kind: "create-deck-add",
			deckName: "English Vocabulary",
			tag: "#vocab",
			content: { front: "apple", back: "苹果", explanation: "fruit" },
		});
		expect(shell.getSnapshot().editor).toBeNull();
		expect(notify).toHaveBeenCalledWith("Card added");
	});

	it("routes deleteCard through the real confirmation state and aborts it on route or editor change", async () => {
		const { shell, change } = mounted({ language: "en" });

		// Decline deletion
		const declined = shell.deleteCard("deck.md", "card");
		const declineId = shell.getSnapshot().confirmation!.id;
		shell.respond(declineId, false);
		await declined;
		expect(change).not.toHaveBeenCalled();

		// Route change cancels pending delete confirmation
		const cancelledByRoute = shell.deleteCard("deck.md", "card");
		expect(shell.getSnapshot().confirmation).not.toBeNull();
		shell.show(routes.stats());
		await cancelledByRoute;
		expect(shell.getSnapshot().confirmation).toBeNull();
		expect(change).not.toHaveBeenCalled();

		// New editor cancels old delete confirmation
		const cancelledByCreate = shell.deleteCard("deck.md", "card");
		const oldId = shell.getSnapshot().confirmation!.id;
		shell.openCreateCard("deck.md");
		shell.respond(oldId, true);
		await cancelledByCreate;
		expect(change).not.toHaveBeenCalled();

		// Confirm deletion executes real delete
		const confirmed = shell.deleteCard("deck.md", "card");
		shell.respond(shell.getSnapshot().confirmation!.id, true);
		await confirmed;
		expect(change).toHaveBeenCalledExactlyOnceWith({
			kind: "delete",
			deckId: "deck.md",
			cardIdentity: "card",
		});
	});

	it("drives real migration confirmation from openEditCard and releases continuation if aborted", async () => {
		const { shell, home, change } = mounted({
			prepare: async () => ({ kind: "blocked", reason: "migration-required" }),
		});
		home.actImpl = async (action) =>
			action.kind === "request-migration"
				? {
						kind: "confirmation-required",
						continuation: "edit-mig",
						scope: { kind: "deck", deckId: "deck" },
						deckName: "Deck",
						sourceCount: 1,
						cardCount: 2,
					}
				: { kind: "applied" };

		const pending = shell.openEditCard("deck", "old");
		await flush();
		expect(shell.getSnapshot().confirmation).not.toBeNull();
		shell.openCreateCard("deck");
		await pending;
		expect(shell.getSnapshot().confirmation).toBeNull();
		expect(home.actions).toContainEqual({
			kind: "continue",
			ownerId: "view-a",
			continuation: "edit-mig",
			confirmed: false,
		});
		expect(change).not.toHaveBeenCalled();
	});

	it("releases exact migration continuation on teardown or accepted migration", async () => {
		const { shell, home, cleanup } = mounted();
		const prepared = deferred<DeckHomeOutcome>();
		home.actImpl = async (action) =>
			action.kind === "request-migration" ? prepared.promise : { kind: "applied" };
		const pending = shell.requestMigration();
		cleanup();
		prepared.resolve({
			kind: "confirmation-required",
			continuation: "teardown-cont",
			scope: { kind: "all" },
			sourceCount: 1,
			cardCount: 1,
		});
		await pending;
		expect(home.actions).toContainEqual({
			kind: "continue",
			ownerId: "view-a",
			continuation: "teardown-cont",
			confirmed: false,
		});
	});

	it("updates routeDeck on replacement and closes resting view, editor, and confirmation when its deck disappears", async () => {
		const { shell, home } = mounted({ language: "en" });
		home.actImpl = async () => ({
			kind: "navigation",
			destination: "word-list",
			deckId: "deck",
		});
		await shell.navigate("word-list", "deck");
		expect(shell.getSnapshot().routeDeck?.id).toBe("deck");

		const viewBefore = shell.getSnapshot().view;
		const updatedDeck = makeDeck("deck", "Renamed Deck");
		home.publish([updatedDeck]);
		expect(shell.getSnapshot().routeDeck).toBe(updatedDeck);
		expect(shell.getSnapshot().view).toBe(viewBefore);

		// Open an editor and delete confirmation, then delete the deck externally
		const deleting = shell.deleteCard("deck", "c1");
		expect(shell.getSnapshot().confirmation).not.toBeNull();
		home.publish([]);
		await deleting;

		expect(shell.getSnapshot()).toMatchObject({
			view: { type: "home" },
			routeDeck: null,
			confirmation: null,
			editor: null,
		});
	});
});

describe("FlashcardShell.resolveTransition", () => {
	const homePage: PageIdentity = { key: "home", depth: 0 };
	const statsPage: PageIdentity = { key: "stats", depth: 1 };
	const studySetupPage: PageIdentity = { key: "study-setup:deck", depth: 1 };
	const practiceSetupPage: PageIdentity = { key: "practice-setup:deck", depth: 1 };
	const wordListPage: PageIdentity = { key: "word-list:deck", depth: 1 };
	const activeStudyPage: PageIdentity = { key: "active:study", depth: 2 };
	const resultStudyPage: PageIdentity = { key: "result:study", depth: 2 };

	it("tracks replace, forward, backward, and idempotent same-page transitions", () => {
		const { shell } = mounted();
		expect(shell.resolveTransition(homePage)).toEqual({
			key: "home",
			depth: 0,
			direction: "replace",
		});
		expect(shell.resolveTransition(studySetupPage).direction).toBe("forward");
		expect(shell.resolveTransition(activeStudyPage).direction).toBe("forward");
		expect(shell.resolveTransition(resultStudyPage).direction).toBe("replace");
		expect(shell.resolveTransition(activeStudyPage).direction).toBe("replace");
		expect(shell.resolveTransition(statsPage).direction).toBe("backward");
		expect(shell.resolveTransition(practiceSetupPage).direction).toBe("replace");
		expect(shell.resolveTransition(wordListPage).direction).toBe("replace");
		const stable = shell.resolveTransition(wordListPage);
		expect(shell.resolveTransition({ ...wordListPage })).toBe(stable);
		expect(shell.resolveTransition(homePage).direction).toBe("backward");
	});
});
