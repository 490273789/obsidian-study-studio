import React from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { FlashcardApp } from "../../../FlashcardApp";
import type { DeckHomeSnapshot } from "../../../../domain/decks/deckHome";
import { HomeRoute } from "../../Home/HomeRoute";
import { WordListView } from "../WordListView";

// Exercise the real FlashcardApp / FlashcardShell / WordListView boundary in node
// while hooks are adapted to a persistent per-render slot table.
const hooks = vi.hoisted(() => ({
	cursor: 0,
	slots: [] as Array<{
		hasValue: boolean;
		value: unknown;
		deps?: readonly unknown[];
		cleanup?: (() => void) | void;
	}>,
	stores: [] as Array<{
		subscribe: (listener: () => void) => () => void;
		read: () => unknown;
	}>,
	pendingEffects: [] as Array<{
		slotIndex: number;
		effect: () => void | (() => void);
		deps?: readonly unknown[];
	}>,
}));

function sameDeps(a?: readonly unknown[], b?: readonly unknown[]): boolean {
	if (!a || !b) return a === b;
	if (a.length !== b.length) return false;
	return a.every((value, index) => Object.is(value, b[index]));
}

vi.mock("react", async (original) => {
	const actual = await original<typeof import("react")>();
	function memoized(build: () => unknown, deps?: readonly unknown[]): unknown {
		const slot = (hooks.slots[hooks.cursor++] ??= { hasValue: false, value: undefined });
		if (!slot.hasValue || !sameDeps(slot.deps, deps)) {
			slot.value = build();
			slot.deps = deps;
			slot.hasValue = true;
		}
		return slot.value;
	}
	return {
		...actual,
		useId: () => {
			const slot = (hooks.slots[hooks.cursor++] ??= { hasValue: false, value: undefined });
			if (!slot.hasValue) {
				slot.value = "flashcard-app";
				slot.hasValue = true;
			}
			return slot.value as string;
		},
		useState: (initial: unknown) => {
			const slot = (hooks.slots[hooks.cursor++] ??= { hasValue: false, value: undefined });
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
			const slot = (hooks.slots[hooks.cursor++] ??= { hasValue: false, value: undefined });
			if (!slot.hasValue) {
				slot.value = { current: initial };
				slot.hasValue = true;
			}
			return slot.value;
		},
		useLayoutEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => {
			const slotIndex = hooks.cursor++;
			const slot = (hooks.slots[slotIndex] ??= { hasValue: false, value: undefined });
			if (!slot.hasValue || !sameDeps(slot.deps, deps)) {
				hooks.pendingEffects.push({ slotIndex, effect, deps });
			}
		},
		useSyncExternalStore: (
			subscribe: (listener: () => void) => () => void,
			read: () => unknown,
		) => {
			hooks.cursor++;
			hooks.stores.push({ subscribe, read });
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

vi.mock("../../../answerPresentationTransition", () => ({
	createAnswerPresentationTransition: () => ({
		setWordLearningDecks: vi.fn(),
		subscribe: vi.fn(() => () => {}),
		getSnapshot: () => ({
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
		}),
	}),
}));

interface WordListProps {
	deck: { id: string };
	onBack: () => void;
	onRecordVisit?: (startTimeMs: number, endTimeMs: number) => void;
}

interface HomeRouteProps {
	onNavigate: (destination: "word-list", deckId: string) => void;
}

const DECK_A = { id: "notes/words.md", name: "Words" };
const DECK_B = { id: "notes/other.md", name: "Other" };

function snapshot(decks: (typeof DECK_A)[]): DeckHomeSnapshot {
	return {
		revision: 1,
		evaluatedAt: 0,
		decks: decks as unknown as DeckHomeSnapshot["decks"],
		studyHistory: [],
		challenge: { savedRoundId: null, eligibleCount: 0, lastMode: "random", round: null },
	} as unknown as DeckHomeSnapshot;
}

function makeDeckHome(decks: (typeof DECK_A)[]) {
	const act = vi.fn(async (action: { kind: string; destination?: string; deckId?: string }) =>
		action.kind === "navigate"
			? { kind: "navigation", destination: action.destination, deckId: action.deckId }
			: { kind: "applied" },
	);
	const subscribers = new Set<() => void>();
	const home = {
		getSnapshot: () => snapshot(decks),
		subscribe: (listener: () => void) => {
			subscribers.add(listener);
			return () => subscribers.delete(listener);
		},
		getDeck: (deckId: string) => decks.find((deck) => deck.id === deckId),
		act,
	} as unknown as React.ComponentProps<typeof FlashcardApp>["deckHome"];
	return {
		home,
		act,
		publish: () => {
			for (const listener of subscribers) listener();
		},
	};
}

function findElement<P>(node: React.ReactNode, type: unknown): React.ReactElement<P> {
	let found: React.ReactElement<P> | undefined;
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
	if (!found) throw new Error("Expected matching element in the rendered tree");
	return found;
}

function propsFor(deckHome: React.ComponentProps<typeof FlashcardApp>["deckHome"]) {
	return {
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
		deckHome,
		settings: { language: "en", wordLearningDecks: {} },
		onOpenSettings: vi.fn(),
	} as unknown as React.ComponentProps<typeof FlashcardApp>;
}

const renderApp = FlashcardApp as unknown as (
	props: React.ComponentProps<typeof FlashcardApp>,
) => React.ReactNode;

function render(props: React.ComponentProps<typeof FlashcardApp>): React.ReactNode {
	hooks.cursor = 0;
	hooks.stores = [];
	const tree = renderApp(props);
	for (const pending of hooks.pendingEffects.splice(0)) {
		const slot = hooks.slots[pending.slotIndex]!;
		if (typeof slot.cleanup === "function") slot.cleanup();
		slot.cleanup = pending.effect();
		slot.deps = pending.deps;
		slot.hasValue = true;
	}
	return tree;
}

async function openWordList(
	props: React.ComponentProps<typeof FlashcardApp>,
	deckId: string,
): Promise<React.ReactElement<WordListProps>> {
	const home = findElement<HomeRouteProps>(render(props), HomeRoute);
	home.props.onNavigate("word-list", deckId);
	for (let i = 0; i < 4; i++) await Promise.resolve();
	return findElement<WordListProps>(render(props), WordListView);
}

describe("FlashcardApp word-list visit recording", () => {
	beforeEach(() => {
		for (const slot of hooks.slots) {
			if (slot && typeof slot.cleanup === "function") slot.cleanup();
		}
		hooks.cursor = 0;
		hooks.slots = [];
		hooks.pendingEffects = [];
	});

	it("hands the memoized word list a stable visit callback across unrelated renders", async () => {
		const { home, act } = makeDeckHome([DECK_A]);
		const props = propsFor(home);

		const first = await openWordList(props, DECK_A.id);
		const second = findElement<WordListProps>(render(props), WordListView);
		expect(second.props.onRecordVisit).toBe(first.props.onRecordVisit);

		second.props.onRecordVisit?.(1_000, 2_000);
		expect(act).toHaveBeenCalledWith({
			kind: "record-word-list-visit",
			deckId: DECK_A.id,
			startTimeMs: 1_000,
			endTimeMs: 2_000,
		});
	});

	it("subscribes to deck replacements via FlashcardShell while the word list is open", async () => {
		const decks = [DECK_A];
		const { home, publish } = makeDeckHome(decks);
		const props = propsFor(home);
		const original = await openWordList(props, DECK_A.id);
		const store = hooks.stores.find(
			({ read }) => (read() as { routeDeck?: unknown } | undefined)?.routeDeck === DECK_A,
		);
		if (!store) throw new Error("Expected a FlashcardShell subscription to the word-list deck");
		const changed = vi.fn();
		const release = store.subscribe(changed);
		const updated = { ...DECK_A, name: "Renamed" };
		decks[0] = updated;
		publish();
		expect(changed).toHaveBeenCalledOnce();
		expect((store.read() as { routeDeck?: unknown }).routeDeck).toBe(updated);
		const next = findElement<WordListProps>(render(props), WordListView);
		expect(next.props.deck).toBe(updated);
		expect(next.props.onRecordVisit).toBe(original.props.onRecordVisit);
		release();
	});

	it("replaces the visit callback when the word-list deck changes", async () => {
		const { home, act } = makeDeckHome([DECK_A, DECK_B]);
		const props = propsFor(home);

		const first = await openWordList(props, DECK_A.id);
		first.props.onBack();
		const second = await openWordList(props, DECK_B.id);
		expect(second.props.onRecordVisit).not.toBe(first.props.onRecordVisit);

		second.props.onRecordVisit?.(3_000, 4_000);
		expect(act).toHaveBeenCalledWith({
			kind: "record-word-list-visit",
			deckId: DECK_B.id,
			startTimeMs: 3_000,
			endTimeMs: 4_000,
		});
	});
});
