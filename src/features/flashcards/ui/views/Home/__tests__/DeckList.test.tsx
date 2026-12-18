import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { KeyboardSensor, MouseSensor, TouchSensor } from "@dnd-kit/core";
import { Languages } from "lucide-react";
import type { DragEndEvent, DragStartEvent, DndContextProps } from "@dnd-kit/core";
import { rectSortingStrategy } from "@dnd-kit/sortable";
import type {
	DeckHome,
	DeckHomeDeckSnapshot,
	DeckHomeSettingsDraft,
	DeckHomeSnapshot,
} from "../../../../domain/decks/deckHome";
import { restoreDailyLearningActivity } from "../../../../domain/history/dailyLearningActivity";
import { DEFAULT_SETTINGS } from "../../../../../../core/host/settingsSlices";
import { FlashcardInput } from "../../../../../../core/ui/primitives/Input";
import { FlashcardMenu } from "../../../../../../core/ui/primitives/Menu";
import { DeckList } from "../DeckList";
import { DeckSettingsModal } from "../../DeckSettings";
import { createHomeViewState } from "../HomeRoute";
import { ReorderableList } from "../../../../../../core/ui/primitives/Sortable/Sortable";
import type { SortableInteraction } from "../../../../../../core/ui/primitives/Sortable/sortableInteraction";

// Exercise the component's events and emitted dnd-kit boundary in node. Sensor
// classes remain real; native DOM hit testing is outside this adapter test.
const hooks = vi.hoisted(() => ({ cursor: 0, state: [] as unknown[] }));
const translate = vi.hoisted(() => vi.fn((key: string) => key));
const drag = vi.hoisted(() => ({
	activeId: null as string | null,
	transforms: {} as Record<string, { x: number; y: number; scaleX: number; scaleY: number }>,
}));
vi.mock("obsidian", () => ({ Platform: { isMobile: false } }));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	useState: (initial: unknown) => {
		const index = hooks.cursor++;
		if (!(index in hooks.state)) hooks.state[index] = initial;
		return [
			hooks.state[index],
			(next: unknown) => {
				hooks.state[index] = typeof next === "function" ? next(hooks.state[index]) : next;
			},
		];
	},
	useMemo: (build: () => unknown) => build(),
	useId: () => "completed-decks",
	useRef: () => ({ current: null }),
	useCallback: (callback: unknown) => callback,
	useEffect: () => {},
	useLayoutEffect: () => {},
	useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
const sortingAdapter = vi.hoisted(() => ({ interaction: null as SortableInteraction | null }));
vi.mock("../../../../../../core/ui/primitives/Sortable/Sortable", async (original) => {
	const actual =
		await original<typeof import("../../../../../../core/ui/primitives/Sortable/Sortable")>();
	const { SortableInteraction } =
		await import("../../../../../../core/ui/primitives/Sortable/sortableInteraction");
	return {
		...actual,
		useSortableInteraction: (input: ConstructorParameters<typeof SortableInteraction>[0]) => {
			if (!sortingAdapter.interaction) {
				sortingAdapter.interaction = new SortableInteraction(input);
				sortingAdapter.interaction.mount();
			} else sortingAdapter.interaction.update(input);
			return {
				interaction: sortingAdapter.interaction,
				snapshot: sortingAdapter.interaction.getSnapshot(),
			};
		},
	};
});
vi.mock("@dnd-kit/sortable", async (original) => ({
	...(await original<typeof import("@dnd-kit/sortable")>()),
	useSortable: ({ id }: { id: string }) => ({
		attributes: {},
		listeners: {},
		setNodeRef: () => {},
		setActivatorNodeRef: () => {},
		isDragging: drag.activeId === id,
		transform: drag.transforms[id] ?? null,
	}),
}));
vi.mock("@dnd-kit/core", async (original) => ({
	...(await original<typeof import("@dnd-kit/core")>()),
	useSensor: (sensor: unknown, options: unknown) => ({ sensor, options }),
	useSensors: (...sensors: unknown[]) => sensors,
}));
vi.mock("../../../../strings/context", () => ({
	useFlashcardI18n: () => ({ language: "en", t: translate }),
}));
vi.mock("../../DeckSettings", () => ({ DeckSettingsModal: () => null }));
vi.mock("../LearningFootprint", () => ({ LearningFootprint: () => null }));

beforeEach(() => {
	translate.mockClear();
	hooks.cursor = 0;
	hooks.state = [];
	sortingAdapter.interaction = null;
	drag.activeId = null;
	drag.transforms = {};
	vi.stubGlobal("requestAnimationFrame", () => 1);
});
afterEach(() => vi.unstubAllGlobals());

interface ElementProps {
	children?: React.ReactNode;
	className?: string;
	style?: React.CSSProperties;
	onClick?: (event: { stopPropagation(): void }) => void;
	deck?: DeckHomeDeckSnapshot;
	isSettingsLocked?: boolean;
	isExporting?: boolean;
	isExportBusy?: boolean;
	onMenuOpenChange?: (deckId: string, open: boolean) => void;
	isMenuOpen?: boolean;
	"data-state"?: string;
	"aria-expanded"?: boolean;
	ariaExpanded?: boolean;
	"aria-label"?: string;
	title?: string;
	right?: React.ReactNode;
	badge?: React.ReactNode;
	"aria-controls"?: string;
	id?: string;
	hidden?: boolean;
	footprint?: unknown;
}

/** Flattens rendered text so an assertion can name a button by its label. */
function textOf(node: React.ReactNode): string {
	let text = "";
	function visit(children: React.ReactNode): void {
		React.Children.forEach(children, (child) => {
			if (typeof child === "string" || typeof child === "number") {
				text += String(child);
				return;
			}
			if (React.isValidElement<ElementProps>(child)) visit(child.props.children);
		});
	}
	visit(node);
	return text;
}

function findElement(
	node: React.ReactNode,
	predicate: (element: React.ReactElement<ElementProps>) => boolean,
): React.ReactElement<ElementProps> {
	let found: React.ReactElement<ElementProps> | undefined;
	function visit(children: React.ReactNode): void {
		React.Children.forEach(children, (child) => {
			if (found || !React.isValidElement<ElementProps>(child)) return;
			if (predicate(child)) found = child;
			else visit(child.props.children);
		});
	}
	visit(node);
	if (!found) throw new Error("Expected view element");
	return found;
}

interface DeckOverrides {
	id: string;
	totalCards: number;
	newCards: number;
	dueCards?: number;
	dailyNewCards?: number;
	dailyReviewCards?: number;
	studyCount?: number;
}

/** Two untouched decks by default; callers pass overrides for other states. */
function harness(decks?: DeckOverrides[]) {
	const act = vi.fn<DeckHome["act"]>(async () => ({ kind: "applied" }));
	const deckInputs: DeckOverrides[] = decks ?? [
		{ id: "first", totalCards: 1, newCards: 1 },
		{ id: "second", totalCards: 1, newCards: 1 },
	];
	const snapshot: DeckHomeSnapshot = {
		revision: 0,
		evaluatedAt: 0,
		categories: [],
		decks: deckInputs.map((input) => ({
			id: input.id,
			name: input.id,
			filePath: `${input.id}.md`,
			tag: "#cards",
			studyCount: input.studyCount ?? 0,
			stats: {
				totalCards: input.totalCards,
				newCards: input.newCards,
				dueCards: input.dueCards ?? 0,
				learningCards: 0,
				reviewCards: 0,
				relearningCards: 0,
			},
			effectiveStudySettings: {
				dailyNewCards: input.dailyNewCards ?? DEFAULT_SETTINGS.dailyNewCards,
				dailyReviewCards: input.dailyReviewCards ?? DEFAULT_SETTINGS.dailyReviewCards,
				studyOrder: DEFAULT_SETTINGS.studyOrder,
				fsrsParameters: DEFAULT_SETTINGS.fsrsParameters,
			},
			spelling: {
				enabled: false,
				ready: false,
				valid: true,
				canStart: false,
				hasStableIdentities: true,
				issueCount: 0,
				ignoredCardCount: 0,
			},
		})),
		studyHistory: [],
		spellingProgress: {},
		totals: {
			deckCount: deckInputs.length,
			totalCards: deckInputs.reduce((sum, deck) => sum + deck.totalCards, 0),
			newCards: deckInputs.reduce((sum, deck) => sum + deck.newCards, 0),
			dueCards: deckInputs.reduce((sum, deck) => sum + (deck.dueCards ?? 0), 0),
			studyCount: 0,
		},
		learningFootprint: restoreDailyLearningActivity(undefined).footprint(new Date(0)),
		challenge: { savedRoundId: null, eligibleCount: 0, lastMode: "random", round: null },
		migration: null,
		mutation: { kind: "idle" },
		export: { kind: "idle" },
		settingsDraft: null,
	};
	const props: React.ComponentProps<typeof DeckList> = {
		snapshot,
		home: { act } as unknown as DeckHome,
		ownerId: "view",
		onNavigate: vi.fn(),
		onRequestMigration: vi.fn(async () => false),
		onOpenSourceFile: vi.fn(),
		onOpenStats: vi.fn(),
		onOpenSettings: vi.fn(),
		onOpenAddCard: vi.fn(),
		shortcuts: [],
	};
	let tree: React.ReactNode;
	const component = (
		DeckList as unknown as {
			type: (input: React.ComponentProps<typeof DeckList>) => React.ReactNode;
		}
	).type;
	function render(): void {
		hooks.cursor = 0;
		tree = component(props);
	}
	function dnd(): DndContextProps {
		const list = findElement(
			tree,
			(element) => element.type === ReorderableList,
		) as React.ReactElement<React.ComponentProps<typeof ReorderableList>>;
		return ReorderableList(list.props).props as DndContextProps;
	}
	function findAll(
		node: React.ReactNode,
		predicate: (element: React.ReactElement<ElementProps>) => boolean,
	): React.ReactElement<ElementProps>[] {
		const found: React.ReactElement<ElementProps>[] = [];
		function visit(children: React.ReactNode): void {
			React.Children.forEach(children, (child) => {
				if (!React.isValidElement<ElementProps>(child)) return;
				if (predicate(child)) found.push(child);
				visit(child.props.children);
			});
		}
		visit(node);
		return found;
	}
	function setCardMenu(deckId: string, open: boolean): void {
		const card = findElement(tree, (element) => element.props.deck?.id === deckId);
		card.props.onMenuOpenChange!(deckId, open);
		render();
	}
	function openCardMenuIds(): string[] {
		return findAll(tree, (element) => element.props.isMenuOpen === true).map(
			(element) => element.props.deck!.id,
		);
	}
	function drop(): void {
		const props = dnd();
		props.onDragStart!({ active: { id: "first" } } as DragStartEvent);
		props.onDragEnd!({ active: { id: "first" }, over: { id: "second" } } as DragEndEvent);
		render();
	}
	function clickTreeButton(className: string): void {
		const button = findElement(
			tree,
			(element) =>
				element.type === "button" && element.props.className?.includes(className) === true,
		);
		button.props.onClick!({ stopPropagation: vi.fn() });
		render();
	}
	function deckIds(): string[] {
		return deckRows().map((deck) => deck.id);
	}
	function deckRows(): DeckHomeDeckSnapshot[] {
		return findAll(tree, (element) => element.props.deck !== undefined).map(
			(element) => element.props.deck!,
		);
	}
	render();
	return {
		act,
		props,
		render,
		dnd,
		drop,
		setCardMenu,
		openCardMenuIds,
		clickTreeButton,
		deckIds,
		deckRows,
		findAll,
		findElement: (
			node: React.ReactNode,
			predicate: (element: React.ReactElement<ElementProps>) => boolean,
		) => findElement(node, predicate),
		tree: () => tree,
	};
}

/** Renders one deck card and returns the `<article>` it produces. */
function renderDeckCard(
	element: React.ReactElement<ElementProps>,
): React.ReactElement<ElementProps> {
	const renderCard = (
		element.type as unknown as { type: (props: ElementProps) => React.ReactNode }
	).type;
	return renderCard(element.props) as React.ReactElement<ElementProps>;
}

function makeSettingsDraft(ownerId: string | null, deckId: string): DeckHomeSettingsDraft {
	return {
		ownerId,
		deckId,
		deckName: deckId,
		filePath: `${deckId}.md`,
		totalCards: 1,
		useCustom: false,
		dailyNewCards: DEFAULT_SETTINGS.dailyNewCards,
		dailyReviewCards: DEFAULT_SETTINGS.dailyReviewCards,
		studyOrder: DEFAULT_SETTINGS.studyOrder,
		requestRetention: DEFAULT_SETTINGS.fsrsParameters.requestRetention,
		maximumInterval: "36500",
		daysToComplete: "10",
		wordLearningEnabled: false,
		global: {
			dailyNewCards: DEFAULT_SETTINGS.dailyNewCards,
			dailyReviewCards: DEFAULT_SETTINGS.dailyReviewCards,
			studyOrder: DEFAULT_SETTINGS.studyOrder,
			fsrsParameters: DEFAULT_SETTINGS.fsrsParameters,
		},
		spelling: { canStart: false, hasStableIdentities: true, invalidCards: [] },
	};
}

describe("deck reorder availability", () => {
	it("keeps scale on the dragged deck when another deck enters its original position", () => {
		const h = harness();
		expect((h.dnd().children as React.ReactElement<{ strategy: unknown }>).props.strategy).toBe(
			rectSortingStrategy,
		);
		const cards = h.findAll(h.tree(), (element) => element.props.deck !== undefined);
		const [first, second] = cards;
		drag.activeId = first!.props.deck!.id;
		// Reproduce the geometry after pickup: the active row has visually shrunk.
		const rects = [
			{ left: 0, top: 0, width: 380, height: 95, right: 380, bottom: 95 },
			{ left: 0, top: 100, width: 400, height: 100, right: 400, bottom: 200 },
		];
		for (const overIndex of [0, 1, 0, 1]) {
			cards.forEach((card, index) => {
				drag.transforms[card.props.deck!.id] = rectSortingStrategy({
					activeIndex: 0,
					overIndex,
					index,
					rects,
					activeNodeRect: rects[0]!,
				})!;
			});
			const dragged = renderDeckCard(first!);
			const displaced = renderDeckCard(second!);
			expect(dragged.props.style?.transform).toContain("scaleX(0.95) scaleY(0.95)");
			expect(displaced.props.style?.transform).toContain("scaleX(1) scaleY(1)");
		}
		drag.activeId = null;
		drag.transforms = {};
		expect(renderDeckCard(first!).props.style?.transform).toBeUndefined();
	});

	it.each([
		["mouse", MouseSensor],
		["touch", TouchSensor],
		["keyboard", KeyboardSensor],
	] as const)(
		"disables %s while a card menu is open and restores it on close",
		(_name, sensor) => {
			const h = harness();
			expect(h.dnd().sensors?.some((entry) => entry.sensor === sensor)).toBe(true);
			h.setCardMenu("first", true);
			expect(h.dnd().sensors).toEqual([]);
			h.setCardMenu("first", false);
			expect(h.dnd().sensors?.some((entry) => entry.sensor === sensor)).toBe(true);
		},
	);

	it("keeps the action menu open for only one deck", () => {
		const h = harness();
		h.setCardMenu("first", true);
		expect(h.openCardMenuIds()).toEqual(["first"]);
		h.setCardMenu("second", true);
		expect(h.openCardMenuIds()).toEqual(["second"]);
		h.setCardMenu("first", false);
		expect(h.openCardMenuIds()).toEqual(["second"]);
		h.setCardMenu("second", false);
		expect(h.openCardMenuIds()).toEqual([]);
	});

	it.each(["applied", "failed"] as const)(
		"blocks all input methods until the reorder save settles (%s)",
		async (outcome) => {
			const h = harness();
			let settle!: () => void;
			h.act.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						settle = () =>
							resolve(
								outcome === "applied"
									? { kind: "applied" }
									: { kind: "failed", message: "save failed" },
							);
					}),
			);
			h.drop();
			expect(h.act).toHaveBeenCalledExactlyOnceWith({
				kind: "reorder",
				deckIds: ["second", "first"],
			});
			expect(h.dnd().sensors).toEqual([]);
			h.drop();
			expect(h.act).toHaveBeenCalledTimes(1);
			settle();
			await Promise.resolve();
			await Promise.resolve();
			h.render();
			expect(h.dnd().sensors?.map((entry) => entry.sensor)).toEqual([
				MouseSensor,
				TouchSensor,
				KeyboardSensor,
			]);
		},
	);

	it("ignores a pending sensor's late drop after the menu disables sorting", () => {
		const h = harness();
		const pending = h.dnd();
		pending.onDragStart!({ active: { id: "first" } } as DragStartEvent);
		h.setCardMenu("first", true);
		pending.onDragEnd!({ active: { id: "first" }, over: { id: "second" } } as DragEndEvent);
		expect(h.act).not.toHaveBeenCalled();
	});

	it("previews the working order and appends completed decks only in the owner's save", () => {
		const h = harness([
			{ id: "first", totalCards: 5, newCards: 5 },
			{ id: "finished", totalCards: 5, newCards: 0 },
			{ id: "second", totalCards: 5, newCards: 5 },
		]);
		h.drop();
		expect(h.deckIds()).toEqual(["second", "first"]);
		expect(h.act).toHaveBeenCalledExactlyOnceWith({
			kind: "reorder",
			deckIds: ["second", "first", "finished"],
		});
	});

	it("invalidates a pending gesture when the owner replaces the ordered deck IDs", () => {
		const h = harness();
		const pending = h.dnd();
		pending.onDragStart!({ active: { id: "first" } } as DragStartEvent);
		h.props.snapshot = { ...h.props.snapshot, decks: [...h.props.snapshot.decks].reverse() };
		h.render();
		pending.onDragEnd!({ active: { id: "first" }, over: { id: "second" } } as DragEndEvent);
		expect(h.act).not.toHaveBeenCalled();
	});

	it("shows the latest owner snapshot after a failed save, including newly added decks", async () => {
		const h = harness();
		let fail!: () => void;
		h.act.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					fail = () => resolve({ kind: "failed", message: "save failed" });
				}),
		);
		h.drop();
		h.props.snapshot = {
			...h.props.snapshot,
			decks: [{ ...h.props.snapshot.decks[0]!, id: "third" }, ...h.props.snapshot.decks],
		};
		h.render();
		expect(h.deckIds()).toEqual(["third", "first", "second"]);
		expect(h.dnd().sensors).toEqual([]);
		fail();
		await Promise.resolve();
		await Promise.resolve();
		h.render();
		expect(h.deckIds()).toEqual(["third", "first", "second"]);
		expect(h.dnd().sensors).toHaveLength(3);
	});
});

describe("deck row presentation state", () => {
	it("collapses categories independently and reorders within one while keeping the others", () => {
		const h = harness([
			{ id: "first", totalCards: 2, newCards: 2 },
			{ id: "third", totalCards: 3, newCards: 1, dueCards: 2 },
			{ id: "second", totalCards: 2, newCards: 2 },
		]);
		const [first, third, second] = h.props.snapshot.decks;
		h.props.snapshot = {
			...h.props.snapshot,
			categories: [
				{ name: "Reading", decks: [first!, second!] },
				{ name: "", decks: [third!] },
			],
		};
		h.render();
		expect(h.deckIds()).toEqual(["first", "second", "third"]);
		h.clickTreeButton("flashcard-category-toggle");
		expect(h.deckIds()).toEqual(["third"]);
		h.clickTreeButton("flashcard-category-toggle");
		h.drop();
		expect(h.act).toHaveBeenCalledWith({
			kind: "reorder",
			deckIds: ["second", "third", "first"],
		});
	});

	it("keeps the current recommendation rule and opens the recommended deck", () => {
		const h = harness([
			{ id: "fresh", totalCards: 100, newCards: 100 },
			{ id: "started", totalCards: 10, newCards: 6, studyCount: 1 },
		]);
		const title = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("resumeTitle") === true,
		);
		const button = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("resumeButton") === true,
		);

		expect(textOf(title.props.children)).toBe("started");
		expect(textOf(button.props.children)).toContain("home.openStudyPlan");
		expect((button.props as { shortcut?: string }).shortcut).toBe("↵");
		button.props.onClick!({ stopPropagation: vi.fn() });
		expect(h.props.onNavigate).toHaveBeenCalledWith("study", "started");
	});

	it("starts a fresh recommendation and has no dead action when all decks are learned", () => {
		const h = harness([{ id: "fresh", totalCards: 10, newCards: 10 }]);
		const title = () =>
			h.findElement(
				h.tree(),
				(element) => element.props.className?.includes("resumeTitle") === true,
			);
		const buttons = () =>
			h.findAll(
				h.tree(),
				(element) => element.props.className?.includes("resumeButton") === true,
			);

		expect(textOf(title().props.children)).toBe("fresh");
		expect(textOf(buttons()[0]!.props.children)).toContain("home.openStudyPlan");
		h.props.snapshot = {
			...h.props.snapshot,
			decks: [
				{
					...h.props.snapshot.decks[0]!,
					stats: {
						...h.props.snapshot.decks[0]!.stats,
						newCards: 0,
					},
				},
			],
			totals: { ...h.props.snapshot.totals, newCards: 0 },
		};
		h.render();
		expect(textOf(title().props.children)).toBe("home.allDoneHeading");
		expect(buttons()).toHaveLength(0);
	});

	it("shows the capped new and review plan in the hero and raw counts in the row", () => {
		const h = harness([
			{
				id: "started",
				totalCards: 2_384,
				newCards: 2_344,
				dueCards: 40,
				dailyNewCards: 12,
				dailyReviewCards: 8,
				studyCount: 2,
			},
		]);
		expect(translate).toHaveBeenCalledWith("home.todayPlan", {
			total: "20",
			newCards: "12",
			reviews: "8",
		});
		const card = h.findElement(h.tree(), (element) => element.props.deck?.id === "started");
		renderDeckCard(card);
		expect(translate).toHaveBeenCalledWith("home.remainingNewCount", { count: "2,344" });
		expect(translate).toHaveBeenCalledWith("home.dueReviewCount", { count: "40" });
	});

	it("recommends a finished deck with planned reviews, starts due completed group open, and lets users collapse it", () => {
		const h = harness([
			{ id: "new", totalCards: 10, newCards: 10 },
			{ id: "finished", totalCards: 7, newCards: 0, dueCards: 4, dailyReviewCards: 2 },
			{ id: "finished-too", totalCards: 5, newCards: 0, dueCards: 1 },
		]);
		const button = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("resumeButton") === true,
		);
		expect(textOf(button.props.children)).toContain("home.openStudyPlan");
		expect(textOf(button.props.children)).toContain("finished");
		expect(translate).toHaveBeenCalledWith("home.dueReviewCount", { count: "5" });
		expect(h.deckIds()).toEqual(["finished", "finished-too", "new"]);
		h.clickTreeButton("flashcard-completed-group-toggle");
		expect(h.deckIds()).toEqual(["new"]);
		button.props.onClick!({ stopPropagation: vi.fn() });
		expect(h.props.onNavigate).toHaveBeenCalledWith("study", "finished");
	});

	it.each([0, 3])("places the completed group according to its due count (%i)", (dueCards) => {
		const h = harness([
			{ id: "fresh", totalCards: 10, newCards: 10 },
			{ id: "finished", totalCards: 7, newCards: 0, dueCards },
			{ id: "started", totalCards: 10, newCards: 4 },
		]);
		if (dueCards === 0) {
			h.clickTreeButton("flashcard-completed-group-toggle");
		}
		expect(h.deckIds()).toEqual(
			dueCards ? ["started", "finished", "fresh"] : ["started", "fresh", "finished"],
		);
	});

	it("shows a single status heading and only one quantity for untouched decks", () => {
		const h = harness();
		expect(textOf(h.tree())).toContain("home.freshShelfTitle");
		const card = h.findElement(h.tree(), (element) => element.props.deck?.id === "first");
		const article = renderDeckCard(card);
		expect(
			h.findAll(
				article,
				(element) => element.props.className?.includes("flashcard-deck-meta") === true,
			),
		).toHaveLength(0);
		expect(textOf(article)).toContain("home.newShortLabel");
	});

	it("groups the recommendation and learning history before the complete deck list", () => {
		const h = harness();
		const body = h.findElement(
			h.tree(),
			(element) => element.props.className === "fc-page__body",
		);
		const sections = React.Children.toArray(
			body.props.children,
		) as React.ReactElement<ElementProps>[];

		expect(sections[0]!.props.className).toContain("overview");
		const overview = React.Children.toArray(
			sections[0]!.props.children,
		) as React.ReactElement<ElementProps>[];
		expect(overview[0]!.props.className).toContain("flashcard-home-hero");
		expect(overview[1]!.props.footprint).toBe(h.props.snapshot.learningFootprint);
		expect(sections[1]!.props.className).toContain("flashcard-home-workspace");
		expect(h.deckIds()).toEqual(["first", "second"]);
	});

	it("omits empty learning history in empty state and places it below empty state when prior history exists", () => {
		const h = harness([]);
		const body = () =>
			h.findElement(h.tree(), (element) => element.props.className === "fc-page__body");
		const sections = () =>
			React.Children.toArray(body().props.children) as React.ReactElement<ElementProps>[];

		expect(sections()).toHaveLength(1);
		expect(sections()[0]!.props.className).toContain("flashcard-empty");
		expect(textOf(h.tree())).toContain("home.copyExample");

		h.props.snapshot = {
			...h.props.snapshot,
			learningFootprint: {
				...h.props.snapshot.learningFootprint,
				bestStreak: 3,
			},
		};
		h.render();
		expect(sections()[0]!.props.className).toContain("flashcard-empty");
		expect(sections()[1]!.props.footprint).toBe(h.props.snapshot.learningFootprint);
	});

	it("keeps completed decks collapsed and connects the disclosure to its group", () => {
		const h = harness([
			{ id: "new", totalCards: 10, newCards: 10 },
			{ id: "finished", totalCards: 7, newCards: 0, studyCount: 1 },
		]);
		const toggle = () =>
			h.findElement(h.tree(), (element) => element.props["aria-controls"] !== undefined);
		const body = () =>
			h.findElement(
				h.tree(),
				(element) => element.props.id === toggle().props["aria-controls"],
			);

		expect(toggle().props["aria-expanded"]).toBe(false);
		expect(body().props.hidden).toBe(true);
		expect(h.deckIds()).toEqual(["new"]);
		expect(textOf(toggle().props.children)).toContain("home.completedGroupTitle");
		h.clickTreeButton("flashcard-completed-group-toggle");
		expect(toggle().props["aria-expanded"]).toBe(true);
		expect(body().props.hidden).toBe(false);
		expect(h.deckIds()).toEqual(["new", "finished"]);
		h.clickTreeButton("flashcard-completed-group-toggle");
		expect(toggle().props["aria-expanded"]).toBe(false);
		expect(body().props.hidden).toBe(true);
		expect(h.deckIds()).toEqual(["new"]);
		expect(h.act).not.toHaveBeenCalled();
	});

	it("marks an untouched deck as fresh and a partly learned deck as active, grouping active decks in the focus zone", () => {
		const h = harness([
			{ id: "untouched", totalCards: 10, newCards: 10 },
			{ id: "started", totalCards: 10, newCards: 7, studyCount: 2 },
		]);
		const states = h
			.findAll(h.tree(), (element) => element.props.deck !== undefined)
			.map((element) => [
				element.props.deck!.id,
				renderDeckCard(element).props["data-state"],
			]);
		expect(states).toEqual([
			["started", "active"],
			["untouched", "fresh"],
		]);
	});

	it("shows 复习 instead of 学习 for a deck with nothing left to learn", () => {
		const h = harness([{ id: "finished", totalCards: 7, newCards: 0, studyCount: 1 }]);
		// state="done" routes the deck into the collapsed group, so it is not in
		// the sortable list until that group is opened.
		h.clickTreeButton("flashcard-completed-group-toggle");
		const card = h.findElement(h.tree(), (element) => element.props.deck?.id === "finished");
		const article = renderDeckCard(card);
		expect(article.props["data-state"]).toBe("done");
		const study = findElement(
			article.props.children,
			(element) => element.props.className?.includes("flashcard-deck-action-study") === true,
		);
		expect(textOf(study.props.children)).toContain("home.review");
	});

	it("passes the settings lock and export target to the affected rows", () => {
		const h = harness();

		h.props.snapshot = {
			...h.props.snapshot,
			settingsDraft: makeSettingsDraft(null, "first"),
		};
		h.render();
		const locked = h.findAll(h.tree(), (element) => element.props.deck !== undefined);

		expect(locked[0]!.props.deck!.id).toBe("first");
		expect(locked[0]!.props.isSettingsLocked).toBe(false);
		expect(locked[1]!.props.isSettingsLocked).toBe(true);

		h.props.snapshot = {
			...h.props.snapshot,
			settingsDraft: null,
			export: { kind: "exporting", deckId: "second", phase: null, completed: 0, total: 1 },
		};
		h.render();
		const exporting = h.findAll(h.tree(), (element) => element.props.deck !== undefined);

		expect(exporting[0]!.props.isExporting).toBe(false);
		expect(exporting[0]!.props.isExportBusy).toBe(true);
		expect(exporting[1]!.props.isExporting).toBe(true);
	});

	it("delegates opening deck settings to DeckHome", () => {
		const h = harness();
		h.render();
		const card = h.findAll(h.tree(), (element) => element.props.deck !== undefined)[0]!;
		const onOpenSettings = (
			card.props as unknown as { onOpenSettings: (deckId: string) => void }
		).onOpenSettings;
		onOpenSettings("first");
		expect(h.act).toHaveBeenCalledWith({
			kind: "open-settings",
			ownerId: "view",
			deckId: "first",
		});
	});

	it("renders DeckSettingsModal with mutation saving state and routes modal actions through DeckHome", async () => {
		const h = harness();
		h.props.snapshot = {
			...h.props.snapshot,
			settingsDraft: makeSettingsDraft("view", "first"),
			mutation: { kind: "saving-settings", deckId: "first" },
		};
		h.render();

		const modal = h.findElement(
			h.tree(),
			(element) => element.type === DeckSettingsModal,
		) as React.ReactElement<{
			isSaving: boolean;
			onChange: (change: { field: "dailyNewCards"; value: number }) => void;
			onSave: () => Promise<void>;
			onClose: () => void;
		}>;
		expect(modal.props.isSaving).toBe(true);

		modal.props.onChange({ field: "dailyNewCards", value: 15 });
		expect(h.act).toHaveBeenCalledWith({
			kind: "change-settings",
			ownerId: "view",
			change: { field: "dailyNewCards", value: 15 },
		});

		await modal.props.onSave();
		expect(h.act).toHaveBeenCalledWith({ kind: "save-settings", ownerId: "view" });

		modal.props.onClose();
		expect(h.act).toHaveBeenCalledWith({ kind: "cancel-settings", ownerId: "view" });
	});
});

describe("mobile header collapse", () => {
	it("defaults to collapsed with aria-expanded false and toggles via the tools button without header onClick", () => {
		const h = harness();
		const getHeader = () =>
			h.findElement(
				h.tree(),
				(element) => element.props.className?.includes("homeHeader") === true,
			);

		const getToggle = () =>
			h.findElement(getHeader().props.badge, (element) => element.type === "button");

		const initialHeader = getHeader();
		expect(initialHeader.props.onClick).toBeUndefined();
		expect(getToggle().props["aria-expanded"]).toBe(false);
		expect(initialHeader.props.className).toContain("isCollapsed");

		getToggle().props.onClick!({ stopPropagation: vi.fn() });
		h.render();

		const expandedHeader = getHeader();
		expect(getToggle().props["aria-expanded"]).toBe(true);
		expect(expandedHeader.props.className).not.toContain("isCollapsed");

		getToggle().props.onClick!({ stopPropagation: vi.fn() });
		h.render();

		const collapsedAgain = getHeader();
		expect(getToggle().props["aria-expanded"]).toBe(false);
		expect(collapsedAgain.props.className).toContain("isCollapsed");
	});

	it("offers a labelled native toggle linked to the action tray", () => {
		const h = harness();
		const header = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("homeHeader") === true,
		);
		const toggle = h.findElement(header.props.badge, (element) => element.type === "button");
		const tray = h.findElement(
			header.props.right,
			(element) => element.props.className === "flashcard-header-actions",
		);
		expect(toggle.props["aria-label"]).toBe("home.expandTools");
		expect(toggle.props["aria-controls"]).toBe(tray.props.id);
		toggle.props.onClick!({ stopPropagation: vi.fn() });
		h.render();
		const expandedHeader = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("homeHeader") === true,
		);
		const expandedToggle = h.findElement(
			expandedHeader.props.badge,
			(element) => element.type === "button",
		);
		expect(expandedToggle.props["aria-expanded"]).toBe(true);
		expect(expandedToggle.props["aria-label"]).toBe("home.collapseTools");
	});
});

describe("landing page feature shortcuts", () => {
	it("groups workbench shortcuts into a labeled menu and opens the selected feature", () => {
		const h = harness();
		const openTranslation = vi.fn();
		const openDictionary = vi.fn();
		h.props.shortcuts = [
			{ id: "translation", title: "AI 翻译", icon: Languages, open: openTranslation },
			{ id: "dictionary", title: "英语字典", icon: Languages, open: openDictionary },
		];
		h.render();

		const header = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("homeHeader") === true,
		);
		const menu = h.findElement(
			header.props.right,
			(element) => element.type === FlashcardMenu,
		) as React.ReactElement<React.ComponentProps<typeof FlashcardMenu>>;
		expect(menu.props.triggerLabel).toBe("home.workbenchTools");
		expect(menu.props.items.map((item) => item.label)).toEqual(["AI 翻译", "英语字典"]);
		menu.props.items[0]!.onSelect();
		expect(openTranslation).toHaveBeenCalledTimes(1);
		expect(openDictionary).not.toHaveBeenCalled();
	});
});

describe("home p1 improvements", () => {
	it("disables reordering on single-item zones and blocks cross-zone drops when uncategorized", () => {
		const h = harness([
			{ id: "active-one", totalCards: 10, newCards: 5, studyCount: 1 },
			{ id: "fresh-one", totalCards: 10, newCards: 10 },
			{ id: "fresh-two", totalCards: 10, newCards: 10 },
		]);
		const cards = h.findAll(h.tree(), (element) => element.props.deck !== undefined);
		const byId = new Map(
			cards.map((card) => [
				card.props.deck!.id,
				card.props as unknown as Record<string, unknown>,
			]),
		);
		expect(byId.get("active-one")?.canReorder).toBe(false);
		expect(byId.get("fresh-one")?.canReorder).toBe(true);
		expect(byId.get("fresh-two")?.canReorder).toBe(true);

		const list = h.findElement(
			h.tree(),
			(element) => element.type === ReorderableList,
		) as React.ReactElement<React.ComponentProps<typeof ReorderableList>>;
		const canDrop = list.props.canDrop!;
		expect(canDrop("fresh-one", "fresh-two")).toBe(true);
		expect(canDrop("fresh-one", "active-one")).toBe(false);
	});

	it("reorders decks within a zone via menu move-up and move-down actions", () => {
		const h = harness([
			{ id: "active-one", totalCards: 10, newCards: 5, studyCount: 1 },
			{ id: "fresh-one", totalCards: 10, newCards: 10 },
			{ id: "fresh-two", totalCards: 10, newCards: 10 },
		]);
		const freshTwo = h.findElement(
			h.tree(),
			(element) => element.props.deck?.id === "fresh-two",
		);
		(freshTwo.props as unknown as { onMoveUp: (id: string) => void }).onMoveUp("fresh-two");
		expect(h.act).toHaveBeenCalledWith({
			kind: "reorder",
			deckIds: ["active-one", "fresh-two", "fresh-one"],
		});
	});

	it("switches the hero focus deck and marks the active row with isHeroDeck", () => {
		const h = harness([
			{ id: "alpha", totalCards: 10, newCards: 5, dueCards: 5, studyCount: 1 },
			{ id: "beta", totalCards: 10, newCards: 8, dueCards: 2, studyCount: 1 },
		]);
		const hero = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("flashcard-home-hero") === true,
		);
		const switcher = h.findElement(
			hero,
			(element) => element.type === FlashcardMenu,
		) as React.ReactElement<React.ComponentProps<typeof FlashcardMenu>>;
		expect(switcher.props.items.map((item) => item.key)).toEqual(["alpha", "beta"]);
		expect(switcher.props.items[0]!.shortcut).toBeUndefined();
		expect(String(switcher.props.items[0]!.meta)).toContain("home.recommendedBadge");
		switcher.props.items[1]!.onSelect();
		h.render();

		const title = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("resumeTitle") === true,
		);
		expect(textOf(title.props.children)).toBe("beta");
		const betaCard = h.findElement(h.tree(), (element) => element.props.deck?.id === "beta");
		expect((betaCard.props as unknown as { isHeroDeck?: boolean }).isHeroDeck).toBe(true);

		const heroAfter = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("flashcard-home-hero") === true,
		);
		const switcherAfter = h.findElement(
			heroAfter,
			(element) => element.type === FlashcardMenu,
		) as React.ReactElement<React.ComponentProps<typeof FlashcardMenu>>;
		const resetItem = switcherAfter.props.items.find((item) => item.key === "reset-auto-focus");
		expect(resetItem).toBeDefined();
		resetItem!.onSelect();
		h.render();
		const resetTitle = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("resumeTitle") === true,
		);
		expect(textOf(resetTitle.props.children)).toBe("alpha");
	});

	it("filters decks by search query and due-only toggle when library has more than 5 decks", () => {
		const h = harness([
			{ id: "d1", totalCards: 10, newCards: 10, dueCards: 0 },
			{ id: "d2", totalCards: 10, newCards: 10, dueCards: 3 },
			{ id: "d3", totalCards: 10, newCards: 10, dueCards: 0 },
			{ id: "d4", totalCards: 10, newCards: 10, dueCards: 0 },
			{ id: "d5", totalCards: 10, newCards: 10, dueCards: 0 },
			{ id: "target-deck", totalCards: 10, newCards: 10, dueCards: 2 },
		]);
		const searchInput = h.findElement(
			h.tree(),
			(element) => element.type === FlashcardInput,
		) as React.ReactElement<{ onChange: (event: { target: { value: string } }) => void }>;
		searchInput.props.onChange({ target: { value: "target" } });
		h.render();
		expect(h.deckIds()).toEqual(["target-deck"]);
		const filteredCard = h.findElement(
			h.tree(),
			(element) => element.props.deck?.id === "target-deck",
		);
		expect((filteredCard.props as unknown as { canReorder?: boolean }).canReorder).toBe(false);
	});

	it("shows configured flashcardTags and settings button in the empty state", () => {
		const h = harness([]);
		h.props.flashcardTags = ["#english", "#vocab"];
		h.render();
		expect(translate).toHaveBeenCalledWith("home.emptyHint", { tag: "#english / #vocab" });
		const settingsButtons = h.findAll(
			h.tree(),
			(element) =>
				element.type !== "div" &&
				textOf(element.props.children).includes("home.configureTags"),
		);
		expect(settingsButtons.length).toBeGreaterThan(0);
	});

	it("persists collapsed categories across Home remounts via homeViewState", () => {
		const viewState = createHomeViewState();
		viewState.collapsedCategories.add("Reading");
		const h = harness([
			{ id: "first", totalCards: 2, newCards: 2 },
			{ id: "second", totalCards: 2, newCards: 2 },
		]);
		const [first, second] = h.props.snapshot.decks;
		h.props.homeViewState = viewState;
		h.props.snapshot = {
			...h.props.snapshot,
			categories: [
				{ name: "Reading", decks: [first!] },
				{ name: "Speaking", decks: [second!] },
			],
		};
		// Re-run with fresh hook state to simulate remounting DeckList.
		hooks.cursor = 0;
		hooks.state = [];
		h.render();
		expect(h.deckIds()).toEqual(["second"]);
	});

	it("sets tabIndex -1 on root, omits uncategorized hero badge, and nests zone headings as h4 when categorized", () => {
		const h = harness([
			{ id: "first", totalCards: 2, newCards: 2 },
			{ id: "second", totalCards: 2, newCards: 2 },
		]);
		const [first, second] = h.props.snapshot.decks;
		h.props.snapshot = {
			...h.props.snapshot,
			categories: [
				{ name: "", decks: [first!] },
				{ name: "Reading", decks: [second!] },
			],
		};
		h.render();
		const root = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("flashcard-home") === true,
		) as React.ReactElement<{ tabIndex?: number }>;
		expect(root.props.tabIndex).toBe(-1);
		expect(
			h.findAll(
				h.tree(),
				(element) => element.props.className?.includes("heroCategory") === true,
			),
		).toHaveLength(0);
		expect(h.findAll(h.tree(), (element) => element.type === "h4").length).toBeGreaterThan(0);
	});

	it("uses neutral chip for due-only filter, announces filter count, and omits challenge when empty", () => {
		const h = harness([
			{ id: "due-deck", totalCards: 10, newCards: 10, dueCards: 2 },
			{ id: "calm-deck", totalCards: 10, newCards: 10, dueCards: 0 },
		]);
		const dueBtn = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("dueFilterBtn") === true,
		) as React.ReactElement<{ variant?: string; onClick?: () => void }>;
		expect(dueBtn.props.variant).toBe("neutral");
		dueBtn.props.onClick!();
		h.render();
		expect(h.deckIds()).toEqual(["due-deck"]);
		expect(translate).toHaveBeenCalledWith("home.filterMatchCount", {
			shown: "1",
			total: "2",
		});

		const empty = harness([]);
		empty.props.onOpenChallenge = vi.fn();
		empty.render();
		expect(
			empty.findAll(empty.tree(), (element) =>
				textOf(element.props.children).includes("challenge.title"),
			),
		).toHaveLength(0);
	});

	it("renders visible refresh banner, resume challenge label, and celebratory all-done next step", () => {
		const h = harness([{ id: "done-deck", totalCards: 5, newCards: 0, studyCount: 1 }]);
		h.props.onOpenChallenge = vi.fn();
		h.props.snapshot = {
			...h.props.snapshot,
			totals: { ...h.props.snapshot.totals, newCards: 0 },
			mutation: { kind: "refreshing" },
			challenge: {
				savedRoundId: "r1",
				eligibleCount: 5,
				lastMode: "random",
				round: {
					id: "r1",
					mode: "random",
					completedLevelCount: 2,
					totalLevels: 5,
					completedCardCount: 10,
					totalCards: 25,
				},
			},
		};
		h.render();
		expect(
			h.findAll(
				h.tree(),
				(element) => element.props.className?.includes("refreshBanner") === true,
			),
		).toHaveLength(1);
		expect(textOf(h.tree())).toContain("home.resumeChallenge");
		expect(
			h.findAll(
				h.tree(),
				(element) => element.props.className?.includes("allDoneAction") === true,
			),
		).toHaveLength(1);
		expect(
			h.findAll(
				h.tree(),
				(element) => element.props.className?.includes("flashcard-home-challenge") === true,
			),
		).toHaveLength(1);
	});

	it("renders static non-collapsible category headers while filtering and an inline error banner with retry/dismiss", () => {
		const h = harness([
			{ id: "due-deck", totalCards: 10, newCards: 10, dueCards: 2 },
			{ id: "calm-deck", totalCards: 10, newCards: 10, dueCards: 0 },
		]);
		const [dueDeck, calmDeck] = h.props.snapshot.decks;
		h.props.snapshot = {
			...h.props.snapshot,
			categories: [
				{ name: "Reading", decks: [dueDeck!] },
				{ name: "Other", decks: [calmDeck!] },
			],
			homeError: { operation: "refresh", message: "disk busy" },
		};
		h.render();

		const alert = h.findElement(
			h.tree(),
			(element) => (element.props as { role?: string }).role === "alert",
		);
		expect(textOf(alert.props.children)).toContain("home.errorRefresh");
		const retryBtn = h.findElement(
			alert,
			(element) =>
				element.props.onClick !== undefined &&
				textOf(element.props.children).includes("common.retry"),
		);
		retryBtn.props.onClick!({ stopPropagation: vi.fn() });
		expect(h.act).toHaveBeenCalledWith({ kind: "refresh" });
		const dismissBtn = h.findElement(
			alert,
			(element) => element.props["aria-label"] === "home.dismissError",
		);
		dismissBtn.props.onClick!({ stopPropagation: vi.fn() });
		expect(h.act).toHaveBeenCalledWith({ kind: "dismiss-home-error" });

		const dueBtn = h.findElement(
			h.tree(),
			(element) => element.props.className?.includes("dueFilterBtn") === true,
		) as React.ReactElement<{ onClick?: () => void }>;
		dueBtn.props.onClick!();
		h.render();
		expect(
			h.findAll(
				h.tree(),
				(element) =>
					element.props.className?.includes("flashcard-category-toggle") === true,
			),
		).toHaveLength(0);
		expect(
			h.findAll(
				h.tree(),
				(element) => element.props.className?.includes("categoryHeadStatic") === true,
			),
		).toHaveLength(1);
	});
});
