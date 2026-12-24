import React from "react";
import { createEmptyCard } from "ts-fsrs";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_SETTINGS } from "../../../../../../core/host/settingsSlices";
import type { Deck, DeckStats, StudySettings } from "../../../../../../core/shared/types";
import { restoreDailyLearningActivity } from "../../../../domain/history/dailyLearningActivity";
import {
	createDeckHome,
	type DeckHome,
	type DeckHomeRepository,
	type DeckHomeSettingsDraft,
	type DeckHomeSnapshot,
} from "../../../../domain/decks/deckHome";
import type { CardIdentityContinuity } from "../../../../domain/identity/cardIdentityContinuity";
import { FlashcardApp } from "../../../FlashcardApp";
import { CardView } from "../../Card";
import { HomeRoute } from "../../Home/HomeRoute";
import { DeckSettingsHost } from "../DeckSettingsHost";
import { DeckSettingsModal } from "../DeckSettingsModal";

interface HookSlot {
	hasValue: boolean;
	value: unknown;
	deps?: readonly unknown[];
	cleanup?: (() => void) | void;
}

interface HookContext {
	cursor: number;
	slots: HookSlot[];
	stores: Array<{
		subscribe: (listener: () => void) => () => void;
		read: () => unknown;
		unsubscribe?: () => void;
	}>;
	pendingEffects: Array<{
		slotIndex: number;
		effect: () => void | (() => void);
		deps?: readonly unknown[];
	}>;
}

function createHookContext(): HookContext {
	return { cursor: 0, slots: [], stores: [], pendingEffects: [] };
}

function sameDeps(a?: readonly unknown[], b?: readonly unknown[]): boolean {
	if (!a || !b) return a === b;
	if (a.length !== b.length) return false;
	return a.every((value, index) => Object.is(value, b[index]));
}

const runtime = vi.hoisted(() => ({
	active: null as HookContext | null,
	lifecycleMode: "home" as "home" | "study",
}));

vi.mock("react", async (original) => {
	const actual = await original<typeof import("react")>();
	function current(): HookContext {
		if (!runtime.active) throw new Error("No active hook context");
		return runtime.active;
	}
	function memoized(build: () => unknown, deps?: readonly unknown[]): unknown {
		const ctx = current();
		const slot = (ctx.slots[ctx.cursor++] ??= { hasValue: false, value: undefined });
		if (!slot.hasValue || !sameDeps(slot.deps, deps)) {
			slot.value = build();
			slot.deps = deps;
			slot.hasValue = true;
		}
		return slot.value;
	}
	function scheduleEffect(effect: () => void | (() => void), deps?: readonly unknown[]) {
		const ctx = current();
		const slotIndex = ctx.cursor++;
		const slot = (ctx.slots[slotIndex] ??= { hasValue: false, value: undefined });
		if (!slot.hasValue || !sameDeps(slot.deps, deps)) {
			ctx.pendingEffects.push({ slotIndex, effect, deps });
		}
	}
	return {
		...actual,
		useId: () => {
			const ctx = current();
			const slot = (ctx.slots[ctx.cursor++] ??= { hasValue: false, value: undefined });
			if (!slot.hasValue) {
				slot.value = "flashcard-view";
				slot.hasValue = true;
			}
			return slot.value as string;
		},
		useState: (initial: unknown) => {
			const ctx = current();
			const slot = (ctx.slots[ctx.cursor++] ??= { hasValue: false, value: undefined });
			if (!slot.hasValue) {
				slot.value = typeof initial === "function" ? (initial as () => unknown)() : initial;
				slot.hasValue = true;
			}
			return [
				slot.value,
				(next: unknown) => {
					slot.value =
						typeof next === "function"
							? (next as (current: unknown) => unknown)(slot.value)
							: next;
				},
			];
		},
		useMemo: memoized,
		useCallback: (callback: unknown, deps?: readonly unknown[]) =>
			memoized(() => callback, deps),
		useRef: (initial: unknown) => {
			const ctx = current();
			const slot = (ctx.slots[ctx.cursor++] ??= { hasValue: false, value: undefined });
			if (!slot.hasValue) {
				slot.value = { current: initial };
				slot.hasValue = true;
			}
			return slot.value;
		},
		useEffect: scheduleEffect,
		useLayoutEffect: scheduleEffect,
		useSyncExternalStore: (
			subscribe: (listener: () => void) => () => void,
			read: () => unknown,
		) => {
			const ctx = current();
			const slot = (ctx.slots[ctx.cursor++] ??= { hasValue: false, value: undefined });
			if (!slot.hasValue) {
				const unsubscribe = subscribe(() => {});
				slot.value = { subscribe, unsubscribe };
				slot.cleanup = unsubscribe;
				slot.hasValue = true;
			} else if ((slot.value as { subscribe: unknown }).subscribe !== subscribe) {
				if (typeof slot.cleanup === "function") slot.cleanup();
				const unsubscribe = subscribe(() => {});
				slot.value = { subscribe, unsubscribe };
				slot.cleanup = unsubscribe;
			}
			ctx.stores.push({
				subscribe,
				read,
				unsubscribe: slot.cleanup as (() => void) | undefined,
			});
			return read();
		},
	};
});

vi.mock("obsidian", () => ({
	App: class {},
	Component: class {},
	MarkdownRenderer: { render: vi.fn() },
	Menu: class {},
	Modal: class {},
	Notice: class {},
	Platform: { isDesktop: true },
	Setting: class {},
	TFile: class {},
	normalizePath: (path: string) => path,
}));

vi.mock("../DeckSettingsModal", () => ({
	DeckSettingsModal: () => null,
}));

vi.mock("../../../answerPresentationTransition", () => ({
	createAnswerPresentationTransition: () => ({
		setWordLearningDecks: vi.fn(),
		subscribe: vi.fn(() => () => {}),
		getSnapshot: () =>
			runtime.lifecycleMode === "study"
				? {
						lifecycle: {
							kind: "active",
							mode: "study",
							revision: 1,
							reference: { kind: "study", key: "study:1", revision: 1 },
							deckId: "notes/words.md",
							deckName: "Words",
						},
						activity: { kind: "idle" },
						presentedCard: {
							kind: "study",
							card: {
								identity: "card-1",
								currentDeckId: "notes/words.md",
								front: "front",
								back: "back",
								sourceFile: "notes/words.md",
								indexInFile: 0,
							},
							direction: "normal",
							encounterKey: "enc-1",
							presentationKey: "pres-1",
						},
						cardMotion: null,
						cardPresentation: {},
						spellingFeedback: null,
					}
				: {
						lifecycle: {
							kind: "idle",
							revision: 1,
							reference: { kind: "idle", key: "idle", revision: 1 },
							lastEnd: null,
						},
						activity: { kind: "idle" },
						presentedCard: null,
						cardMotion: null,
						cardPresentation: {},
						spellingFeedback: null,
					},
	}),
}));

function renderWithHooks<P>(ctx: HookContext, component: unknown, props: P): React.ReactNode {
	runtime.active = ctx;
	ctx.cursor = 0;
	ctx.stores = [];
	const fn =
		typeof component === "function"
			? (component as (props: P) => React.ReactNode)
			: (component as { type: (props: P) => React.ReactNode }).type;
	try {
		const tree = fn(props);
		for (const pending of ctx.pendingEffects.splice(0)) {
			const slot = ctx.slots[pending.slotIndex]!;
			if (typeof slot.cleanup === "function") slot.cleanup();
			slot.cleanup = pending.effect();
			slot.deps = pending.deps;
			slot.hasValue = true;
		}
		return tree;
	} finally {
		runtime.active = null;
	}
}

function unmountHooks(ctx: HookContext): void {
	for (const slot of ctx.slots) {
		if (slot && typeof slot.cleanup === "function") slot.cleanup();
	}
	ctx.cursor = 0;
	ctx.slots = [];
	ctx.stores = [];
	ctx.pendingEffects = [];
}

function findElement<P>(node: React.ReactNode, type: unknown): React.ReactElement<P> | null {
	let found: React.ReactElement<P> | null = null;
	function visit(children: React.ReactNode): void {
		React.Children.forEach(children, (child) => {
			if (found || !React.isValidElement<{ children?: React.ReactNode }>(child)) return;
			if (child.type === type) {
				found = child as React.ReactElement<P>;
				return;
			}
			visit(child.props.children);
		});
	}
	visit(node);
	return found;
}

function makeDeck(id = "notes/words.md"): Deck {
	return {
		id,
		name: "Words",
		filePath: id,
		tag: "#wordTag",
		cards: [
			{
				id: "card-1",
				front: "apple",
				back: "苹果",
				explanation: "",
				fsrsCard: createEmptyCard(new Date(0)),
				sourceFile: id,
				indexInFile: 0,
			},
		],
		studyCount: 0,
		lastStudied: null,
	};
}

function makeRealDeckHome(deck = makeDeck()) {
	const listeners = new Set<() => void>();
	let revision = 1;
	const studySettings: StudySettings = {
		dailyNewCards: DEFAULT_SETTINGS.dailyNewCards,
		dailyReviewCards: DEFAULT_SETTINGS.dailyReviewCards,
		studyOrder: DEFAULT_SETTINGS.studyOrder,
		fsrsParameters: { ...DEFAULT_SETTINGS.fsrsParameters },
	};
	const stats: DeckStats = {
		totalCards: deck.cards.length,
		newCards: deck.cards.length,
		dueCards: deck.cards.length,
		learningCards: 0,
		reviewCards: 0,
		relearningCards: 0,
	};
	const getAllDecks = vi.fn(() => [deck]);
	const saveSettingsPatch = vi.fn(async () => {});
	const repository: DeckHomeRepository = {
		getRevision: () => revision,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		getAllDecks,
		getChallengeProgress: () => null,
		getChallengeProgressRevision: () => 0,
		getDeck: (id) => (id === deck.id ? deck : undefined),
		recordWordListVisit: async () => {},
		getDeckStats: () => stats,
		getSettings: () => ({
			...studySettings,
			deckStudySettings: {},
			deckCategories: [],
			deckOrder: [],
			wordLearningDecks: {},
			flashcardTags: ["#wordTag"],
			language: "en",
			practicePerfectMessages: [],
			practiceErrorMessages: [],
		}),
		getEffectiveStudySettings: () => studySettings,
		getSpellingProgress: () => ({}),
		getStudyHistory: () => [],
		getLearningFootprint: (now) => restoreDailyLearningActivity(undefined).footprint(now),
		getNextDueTime: () => null,
	};
	const identity = {
		inspect: () => ({ migration: null }),
		hasPendingLegacyMigration: () => false,
		previewLegacyMigration: () => ({
			sourceCount: 0,
			cardCount: 0,
			deckIds: [],
		}),
	} as unknown as CardIdentityContinuity;
	const home = createDeckHome({
		repository,
		identity,
		saveSettingsPatch,
		report: () => {},
	});
	return {
		home,
		getAllDecks,
		saveSettingsPatch,
		notifyRepositoryRevision: () => {
			revision += 1;
			for (const listener of listeners) listener();
		},
	};
}

function makeDraft(ownerId: string | null, deckId = "notes/words.md"): DeckHomeSettingsDraft {
	return {
		ownerId,
		deckId,
		deckName: "Words",
		filePath: deckId,
		totalCards: 1,
		useCustom: false,
		dailyNewCards: DEFAULT_SETTINGS.dailyNewCards,
		dailyReviewCards: DEFAULT_SETTINGS.dailyReviewCards,
		studyOrder: DEFAULT_SETTINGS.studyOrder,
		requestRetention: DEFAULT_SETTINGS.fsrsParameters.requestRetention,
		maximumInterval: String(DEFAULT_SETTINGS.fsrsParameters.maximumInterval),
		daysToComplete: "1",
		wordLearningEnabled: false,
		global: {
			dailyNewCards: DEFAULT_SETTINGS.dailyNewCards,
			dailyReviewCards: DEFAULT_SETTINGS.dailyReviewCards,
			studyOrder: DEFAULT_SETTINGS.studyOrder,
			fsrsParameters: DEFAULT_SETTINGS.fsrsParameters,
		},
		spelling: {
			canStart: true,
			hasStableIdentities: true,
			invalidCards: [],
		},
	};
}

describe("DeckSettingsHost", () => {
	let hostCtx: HookContext;
	let appCtx: HookContext;

	beforeEach(() => {
		hostCtx = createHookContext();
		appCtx = createHookContext();
		runtime.lifecycleMode = "home";
	});

	it("renders DeckSettingsModal with saving and all migration phases, and routes modal actions through DeckHome", async () => {
		const act = vi.fn(async () => ({ kind: "applied" as const }));
		const onOpenSourceFile = vi.fn();
		const onRequestMigration = vi.fn(async () => true);
		const onDismissed = vi.fn();
		let snapshot = {
			mutation: { kind: "saving-settings", deckId: "notes/words.md" },
			settingsDraft: makeDraft("view-a"),
		} as unknown as DeckHomeSnapshot;
		const deckHome = {
			subscribe: () => () => {},
			getSnapshot: () => snapshot,
			act,
		} as unknown as DeckHome;

		const tree = renderWithHooks(hostCtx, DeckSettingsHost, {
			deckHome,
			ownerId: "view-a",
			onOpenSourceFile,
			onRequestMigration,
			onDismissed,
		});
		const modal = findElement<React.ComponentProps<typeof DeckSettingsModal>>(
			tree,
			DeckSettingsModal,
		)!;
		expect(modal).not.toBeNull();
		expect(modal.props.isSaving).toBe(true);
		expect(modal.props.isMigratingIdentity).toBe(false);
		expect(onDismissed).not.toHaveBeenCalled();

		modal.props.onChange({ field: "dailyNewCards", value: 15 });
		expect(act).toHaveBeenCalledWith({
			kind: "change-settings",
			ownerId: "view-a",
			change: { field: "dailyNewCards", value: 15 },
		});
		await modal.props.onSave();
		expect(act).toHaveBeenCalledWith({ kind: "save-settings", ownerId: "view-a" });
		modal.props.onOpenSourceFile();
		expect(onOpenSourceFile).toHaveBeenCalledWith("notes/words.md");
		await modal.props.onMigrateIdentity();
		expect(onRequestMigration).toHaveBeenCalledWith("notes/words.md");
		modal.props.onClose();
		expect(act).toHaveBeenCalledWith({ kind: "cancel-settings", ownerId: "view-a" });

		for (const kind of ["preparing-migration", "awaiting-confirmation", "migrating"] as const) {
			snapshot = {
				mutation: { kind },
				settingsDraft: makeDraft("view-a"),
			} as unknown as DeckHomeSnapshot;
			const next = renderWithHooks(hostCtx, DeckSettingsHost, {
				deckHome,
				ownerId: "view-a",
				onOpenSourceFile,
				onRequestMigration,
				onDismissed,
			});
			const nextModal = findElement<React.ComponentProps<typeof DeckSettingsModal>>(
				next,
				DeckSettingsModal,
			)!;
			expect(nextModal.props.isMigratingIdentity).toBe(true);
		}

		snapshot = {
			mutation: { kind: "idle" },
			settingsDraft: null,
		} as unknown as DeckHomeSnapshot;
		const dismissed = renderWithHooks(hostCtx, DeckSettingsHost, {
			deckHome,
			ownerId: "view-a",
			onOpenSourceFile,
			onRequestMigration,
			onDismissed,
		});
		expect(dismissed).toBeNull();
		expect(onDismissed).toHaveBeenCalledOnce();
		unmountHooks(hostCtx);
	});

	it("defers DeckHome rebuilds during study and mounts DeckSettingsHost only while open", async () => {
		runtime.lifecycleMode = "study";
		const { home, getAllDecks, notifyRepositoryRevision } = makeRealDeckHome();
		getAllDecks.mockClear();

		const appProps = {
			app: {},
			modalHost: {},
			sessionLifecycle: {
				subscribe: () => () => {},
				getSnapshot: () => ({
					kind: "active",
					mode: "study",
					revision: 1,
					reference: { kind: "study", key: "study:1", revision: 1 },
				}),
			},
			cardIdentityContinuity: {},
			pronunciationRuntime: {},
			deckHome: home,
			settings: { language: "en", wordLearningDecks: {} },
			shortcuts: [],
			onOpenSettings: vi.fn(),
		} as unknown as React.ComponentProps<typeof FlashcardApp>;

		// Study route renders without subscribing FlashcardApp to DeckHome.
		const studyTree = renderWithHooks(appCtx, FlashcardApp, appProps);
		expect(findElement(studyTree, DeckSettingsHost)).toBeNull();
		const cardView = findElement<{ onOpenDeckSettings?: (deckId: string) => void }>(
			studyTree,
			CardView,
		)!;
		expect(cardView).not.toBeNull();

		// Repository revisions from committed answers must not trigger DeckHome rebuilds.
		notifyRepositoryRevision();
		notifyRepositoryRevision();
		expect(getAllDecks).not.toHaveBeenCalled();

		// Opening a missing deck is rejected and does not mount DeckSettingsHost.
		cardView.props.onOpenDeckSettings?.("missing.md");
		await Promise.resolve();
		await Promise.resolve();
		expect(
			findElement(renderWithHooks(appCtx, FlashcardApp, appProps), DeckSettingsHost),
		).toBeNull();

		// Opening an existing deck mounts the single DeckSettingsHost and subscribes on demand.
		cardView.props.onOpenDeckSettings?.("notes/words.md");
		await Promise.resolve();
		await Promise.resolve();
		const withHost = renderWithHooks(appCtx, FlashcardApp, appProps);
		const hostEl = findElement<React.ComponentProps<typeof DeckSettingsHost>>(
			withHost,
			DeckSettingsHost,
		)!;
		expect(hostEl).not.toBeNull();
		expect(hostEl.props.ownerId).toBe("flashcard-view");

		const hostTree = renderWithHooks(hostCtx, DeckSettingsHost, hostEl.props);
		const modal = findElement<React.ComponentProps<typeof DeckSettingsModal>>(
			hostTree,
			DeckSettingsModal,
		)!;
		expect(modal).not.toBeNull();
		expect(modal.props.draft.deckId).toBe("notes/words.md");

		// Closing the modal clears the draft, unmounts DeckSettingsHost, and restores deferred rebuilds.
		modal.props.onClose();
		await Promise.resolve();
		expect(renderWithHooks(hostCtx, DeckSettingsHost, hostEl.props)).toBeNull();
		unmountHooks(hostCtx);

		const afterClose = renderWithHooks(appCtx, FlashcardApp, appProps);
		expect(findElement(afterClose, DeckSettingsHost)).toBeNull();

		getAllDecks.mockClear();
		notifyRepositoryRevision();
		expect(getAllDecks).not.toHaveBeenCalled();

		unmountHooks(appCtx);
		home.dispose();
	});

	it("opens the same DeckSettingsHost from HomeRoute and ignores stale dismiss after reopen", async () => {
		runtime.lifecycleMode = "home";
		const { home } = makeRealDeckHome();
		const appProps = {
			app: {},
			modalHost: {},
			sessionLifecycle: {
				subscribe: () => () => {},
				getSnapshot: () => ({
					kind: "idle",
					revision: 1,
					reference: { kind: "idle", key: "idle", revision: 1 },
					lastEnd: null,
				}),
			},
			cardIdentityContinuity: {},
			pronunciationRuntime: {},
			deckHome: home,
			settings: { language: "en", wordLearningDecks: {} },
			shortcuts: [],
			onOpenSettings: vi.fn(),
		} as unknown as React.ComponentProps<typeof FlashcardApp>;

		const homeTree = renderWithHooks(appCtx, FlashcardApp, appProps);
		expect(findElement(homeTree, DeckSettingsHost)).toBeNull();
		const homeRoute = findElement<{ onOpenDeckSettings?: (deckId: string) => void }>(
			homeTree,
			HomeRoute,
		)!;
		expect(homeRoute.props.onOpenDeckSettings).toBeTypeOf("function");

		// If another view owns the draft, this view's open attempt is rejected and host stays unmounted.
		await home.act({ kind: "open-settings", ownerId: "other-view", deckId: "notes/words.md" });
		homeRoute.props.onOpenDeckSettings?.("notes/words.md");
		await Promise.resolve();
		await Promise.resolve();
		expect(
			findElement(renderWithHooks(appCtx, FlashcardApp, appProps), DeckSettingsHost),
		).toBeNull();

		// Releasing the other view lets this view open the single host.
		await home.act({ kind: "cancel-settings", ownerId: "other-view" });
		homeRoute.props.onOpenDeckSettings?.("notes/words.md");
		await Promise.resolve();
		await Promise.resolve();
		const mountedHost = findElement<React.ComponentProps<typeof DeckSettingsHost>>(
			renderWithHooks(appCtx, FlashcardApp, appProps),
			DeckSettingsHost,
		)!;
		expect(mountedHost).not.toBeNull();

		// A stale onDismissed callback while this view still owns the draft must not close the host.
		mountedHost.props.onDismissed();
		expect(
			findElement(renderWithHooks(appCtx, FlashcardApp, appProps), DeckSettingsHost),
		).not.toBeNull();

		unmountHooks(appCtx);
		home.dispose();
	});
});
