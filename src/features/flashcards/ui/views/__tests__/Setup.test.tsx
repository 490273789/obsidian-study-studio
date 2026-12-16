import React from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Deck, StudyDayInfo } from "../../../../../core/shared/types";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { FlashcardInput } from "../../../../../core/ui/primitives/Input";
import { SetupSelector } from "../../../../../core/ui/primitives/SetupSelector";
import type {
	StudySetupPlan,
	PracticeSetupPlan,
	SpellingSetupPlan,
} from "../../../domain/sessions/sessionPlanner";
import { createMemoryPracticePreferenceStore } from "../../../domain/sessions/practiceSetupSession";
import { SetupPage } from "../../primitives/SetupPage/SetupPage";
import { StudySetup, StudyPlan, StudyDayRow } from "../Study/StudySetup";
import { PracticeSetup } from "../Practice/PracticeSetup";

// Exercise React adapter events in node and commit layout effects after rendering.
const hooks = vi.hoisted(() => ({
	cursor: 0,
	state: [] as unknown[],
	layoutEffects: [] as Array<() => void>,
}));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	useState: (initial: unknown) => {
		const index = hooks.cursor++;
		if (!(index in hooks.state))
			hooks.state[index] = typeof initial === "function" ? initial() : initial;
		return [
			hooks.state[index],
			(next: unknown) => {
				hooks.state[index] = typeof next === "function" ? next(hooks.state[index]) : next;
			},
		];
	},
	useMemo: (build: () => unknown) => build(),
	useCallback: (callback: unknown) => callback,
	useId: () => "study-plan",
	useEffect: () => {},
	useLayoutEffect: (effect: () => void) => hooks.layoutEffects.push(effect),
	useRef: () => ({ current: null }),
	useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("../../../strings/context", () => ({
	useFlashcardI18n: () => ({ language: "en", t: (key: string) => key }),
}));

beforeEach(() => {
	hooks.cursor = 0;
	hooks.state = [];
	hooks.layoutEffects = [];
});

type NodeProps = {
	children?: React.ReactNode;
	detail?: React.ReactNode;
	role?: string;
	"aria-expanded"?: boolean;
	"aria-controls"?: string;
	"aria-label"?: string;
	id?: string;
	hidden?: boolean;
	onClick?: () => void;
	day?: StudyDayInfo;
};
function elements(node: React.ReactNode): React.ReactElement<NodeProps>[] {
	const result: React.ReactElement<NodeProps>[] = [];
	React.Children.forEach(node, (child) => {
		if (!React.isValidElement<NodeProps>(child)) return;
		result.push(child, ...elements(child.props.children), ...elements(child.props.detail));
	});
	return result;
}
function find<P>(node: React.ReactNode, type: unknown, index = 0): P {
	const matches = elements(node).filter((element) => element.type === type);
	if (!matches[index]) throw new Error("Expected setup element");
	return matches[index].props as P;
}
function renderMemo<P>(component: unknown, props: P): React.ReactNode {
	hooks.cursor = 0;
	const tree = (component as { type: (props: P) => React.ReactNode }).type(props);
	for (const effect of hooks.layoutEffects.splice(0)) effect();
	return tree;
}
const deck: Deck = {
	id: "deck",
	name: "Deck",
	tag: "#words",
	filePath: "deck.md",
	cards: [],
	studyCount: 0,
	lastStudied: null,
};
const nonEmptyDeck: Deck = {
	...deck,
	cards: [
		{
			id: "c1",
			front: "apple",
			back: "苹果",
			fsrsCard: {} as Deck["cards"][number]["fsrsCard"],
			sourceFile: "deck.md",
			indexInFile: 0,
		},
		{
			id: "c2",
			front: "banana",
			back: "香蕉",
			fsrsCard: {} as Deck["cards"][number]["fsrsCard"],
			sourceFile: "deck.md",
			indexInFile: 1,
		},
	],
};
function day(dayIndex: number, status: "done" | "today" | "future"): StudyDayInfo {
	return {
		dayIndex,
		startCardIndex: dayIndex * 30,
		endCardIndex: (dayIndex + 1) * 30,
		totalCards: 30,
		studiedCards: status === "done" ? 30 : 0,
		isCompleted: status === "done",
		isCurrent: status === "today",
		isLocked: status === "future",
	};
}
const studyPlan: StudySetupPlan = {
	dayList: [day(0, "done"), day(1, "today"), day(2, "future")],
	todayNewCount: 30,
	todayReviewCount: 5,
	completedDays: 1,
	allCompleted: false,
	hasAnythingToStudy: true,
	todayTotal: 35,
	defaultStudyOrder: "sequential",
};
const practicePlan: PracticeSetupPlan = {
	maxQuestions: 100,
	maxRangeStart: 100,
	defaultQuestionCount: 50,
	initialQuestionCount: 50,
	initialRangeStart: 1,
	initialRangeEnd: 50,
	initialSelectionMode: "random",
};
const spellingPlan: SpellingSetupPlan = {
	maxQuestions: 100,
	stats: { total: 100, unpracticed: 75 },
	defaultCount: 20,
	initialQuestionCount: 20,
	initialRangeStart: 1,
	initialRangeEnd: 20,
	initialSelectionMode: "smart",
};
type PageProps = React.ComponentProps<typeof SetupPage>;
type SelectorProps = { onChange: (value: string) => void };
type InputProps = {
	value: string | number;
	onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
	onBlur: () => void;
};
function change(input: InputProps, value: string): void {
	input.onChange({ target: { value } } as React.ChangeEvent<HTMLInputElement>);
}

describe("study plan disclosure and day actions", () => {
	it("always shows today, and connects the two collapsed groups to their regions", () => {
		const props = {
			deckId: deck.id,
			plan: studyPlan,
			direction: "normal" as const,
			spellingEnabled: true,
			onStartSession: vi.fn(),
		};
		const render = () => {
			hooks.cursor = 0;
			return StudyPlan(props);
		};
		let tree = render();
		const toggles = () => elements(tree).filter((element) => element.props["aria-controls"]);
		expect(toggles()).toHaveLength(2);
		expect(
			elements(tree)
				.filter((element) => element.type === StudyDayRow)
				.map((element) => element.props.day?.dayIndex),
		).toEqual([1]);
		for (const toggle of toggles()) {
			expect(toggle.props["aria-expanded"]).toBe(false);
			expect(
				elements(tree).find((element) => element.props.id === toggle.props["aria-controls"])
					?.props.hidden,
			).toBe(true);
		}
		toggles()[0]!.props.onClick!();
		tree = render();
		expect(toggles()[0]!.props["aria-expanded"]).toBe(true);
		expect(
			elements(tree)
				.filter((element) => element.type === StudyDayRow)
				.map((element) => element.props.day?.dayIndex)
				.sort((left, right) => left! - right!),
		).toEqual([0, 1]);
		toggles()[1]!.props.onClick!();
		tree = render();
		expect(elements(tree).filter((element) => element.type === StudyDayRow)).toHaveLength(3);
		expect(props.onStartSession).not.toHaveBeenCalled();
	});
	it("keeps completed-day review and spelling requests, day aria-labels, and no future-day actions", () => {
		const onStartSession = vi.fn();
		const props = {
			deckId: deck.id,
			day: day(0, "done"),
			direction: "reversed" as const,
			spellingEnabled: true,
			onStartSession,
		};
		const tree = renderMemo(StudyDayRow, props);
		const reviewBtn = find<{ onClick: () => void; "aria-label"?: string }>(
			tree,
			FlashcardButton,
			0,
		);
		const spellingBtn = find<{ onClick: () => void; "aria-label"?: string }>(
			tree,
			FlashcardButton,
			1,
		);
		expect(reviewBtn["aria-label"]).toBe("study.reviewDayAria");
		expect(spellingBtn["aria-label"]).toBe("study.spellingDayAria");
		reviewBtn.onClick();
		spellingBtn.onClick();
		expect(onStartSession.mock.calls.map(([request]) => request)).toEqual([
			{
				mode: "practice",
				deckId: "deck",
				direction: "reversed",
				selection: { kind: "study-day", dayIndex: 0, studyOrder: "random" },
			},
			{ mode: "spelling", deckId: "deck", selection: { kind: "study-day", dayIndex: 0 } },
		]);
		expect(
			elements(renderMemo(StudyDayRow, { ...props, day: day(2, "future") })).filter(
				(element) => element.type === FlashcardButton,
			),
		).toHaveLength(0);
		expect(
			elements(renderMemo(StudyDayRow, { ...props, spellingEnabled: false })).filter(
				(element) => element.type === FlashcardButton,
			),
		).toHaveLength(1);
	});
	it("supports a completely learned plan and an empty plan", () => {
		const props = {
			deckId: deck.id,
			plan: { ...studyPlan, dayList: [day(0, "done")], allCompleted: true },
			direction: "normal" as const,
			spellingEnabled: false,
			onStartSession: vi.fn(),
		};
		hooks.cursor = 0;
		const tree = StudyPlan(props);
		expect(elements(tree).filter((element) => element.props["aria-controls"])).toHaveLength(1);
		hooks.cursor = 0;
		expect(StudyPlan({ ...props, plan: { ...props.plan, dayList: [] } })).toBeNull();
	});
});

describe("setup selections and start requests", () => {
	it("updates study preferences, respects studyOrder when due, and avoids invalid start on 0-due completed decks", () => {
		const onOpenPractice = vi.fn();
		const onOpenAddCard = vi.fn();
		const props = {
			deck: nonEmptyDeck,
			plan: studyPlan,
			spellingEnabled: true,
			onStartSession: vi.fn(),
			onOpenPractice,
			onOpenAddCard,
			onBack: vi.fn(),
		};
		let tree = renderMemo(StudySetup, props);
		expect(find<PageProps>(tree, SetupPage).count).toBe(35);
		find<SelectorProps>(tree, SetupSelector, 0).onChange("random");
		find<SelectorProps>(tree, SetupSelector, 1).onChange("reversed");
		tree = renderMemo(StudySetup, props);
		find<PageProps>(tree, SetupPage).onStart();
		expect(props.onStartSession).toHaveBeenLastCalledWith({
			mode: "study",
			deckId: "deck",
			studyOrder: "random",
			direction: "reversed",
		});

		// When all new cards are done AND reviews are due, respect selected studyOrder
		find<SelectorProps>(tree, SetupSelector, 0).onChange("sequential");
		tree = renderMemo(StudySetup, {
			...props,
			plan: { ...studyPlan, hasAnythingToStudy: true, allCompleted: true },
		});
		expect(find<PageProps>(tree, SetupPage).disabled).toBe(false);
		find<PageProps>(tree, SetupPage).onStart();
		expect(props.onStartSession).toHaveBeenLastCalledWith({
			mode: "study",
			deckId: "deck",
			studyOrder: "sequential",
			direction: "reversed",
		});

		// When all new cards are done and 0 reviews are due, offer practice fallback without starting study
		props.onStartSession.mockClear();
		tree = renderMemo(StudySetup, {
			...props,
			plan: { ...studyPlan, hasAnythingToStudy: false, allCompleted: true, todayTotal: 0 },
		});
		expect(find<PageProps>(tree, SetupPage).disabled).toBe(false);
		find<PageProps>(tree, SetupPage).onStart();
		expect(props.onStartSession).not.toHaveBeenCalled();
		expect(onOpenPractice).toHaveBeenCalledOnce();

		// Empty deck hides selectors and offers add-card recovery when provided, or disables without callback
		tree = renderMemo(StudySetup, {
			...props,
			deck,
			plan: { ...studyPlan, dayList: [], hasAnythingToStudy: false, todayTotal: 0 },
		});
		expect(elements(tree).filter((el) => el.type === SetupSelector)).toHaveLength(0);
		find<PageProps>(tree, SetupPage).onStart();
		expect(onOpenAddCard).toHaveBeenCalledOnce();

		tree = renderMemo(StudySetup, {
			...props,
			deck,
			onOpenAddCard: undefined,
			plan: { ...studyPlan, dayList: [], hasAnythingToStudy: false, todayTotal: 0 },
		});
		expect(find<PageProps>(tree, SetupPage).disabled).toBe(true);
		find<PageProps>(tree, SetupPage).onStart();
		expect(props.onStartSession).not.toHaveBeenCalled();
	});
	it("wires flip, custom count, validated range, and spelling controls through PracticeSetup to onStartSession", () => {
		const props = {
			deck: nonEmptyDeck,
			plan: practicePlan,
			spellingPlan,
			preferenceStore: createMemoryPracticePreferenceStore(),
			onStartSession: vi.fn(),
			onBack: vi.fn(),
		};
		let tree = renderMemo(PracticeSetup, props);
		const render = () => {
			tree = renderMemo(PracticeSetup, props);
		};
		expect(find<PageProps>(tree, SetupPage).countLabel).toBe("setup.questions");
		// Custom input is collapsed initially until Custom chip is clicked
		expect(elements(tree).filter((el) => el.type === FlashcardInput)).toHaveLength(0);

		// Open Custom chip, test validation disables Start on out-of-range, then pick preset 20
		find<{ onClick: () => void }>(tree, FlashcardButton, 3).onClick();
		render();
		change(find<InputProps>(tree, FlashcardInput, 0), "250");
		render();
		expect(find<PageProps>(tree, SetupPage).disabled).toBe(true);
		expect(elements(tree).some((el) => el.props.role === "alert")).toBe(true);

		find<{ onClick: () => void }>(tree, FlashcardButton, 0).onClick();
		render();
		expect(find<PageProps>(tree, SetupPage).count).toBe(20);
		expect(find<PageProps>(tree, SetupPage).disabled).toBe(false);

		// Range mode: invalid range disables Start; valid range previews words and starts
		find<SelectorProps>(tree, SetupSelector, 1).onChange("range");
		find<SelectorProps>(tree, SetupSelector, 2).onChange("reversed");
		render();
		change(find<InputProps>(tree, FlashcardInput, 0), "10");
		change(find<InputProps>(tree, FlashcardInput, 1), "200");
		render();
		expect(find<PageProps>(tree, SetupPage).disabled).toBe(true);
		expect(elements(tree).some((el) => el.props.role === "alert")).toBe(true);

		change(find<InputProps>(tree, FlashcardInput, 0), "1");
		change(find<InputProps>(tree, FlashcardInput, 1), "2");
		render();
		expect(find<PageProps>(tree, SetupPage).disabled).toBe(false);
		find<PageProps>(tree, SetupPage).onStart();
		expect(props.onStartSession).toHaveBeenLastCalledWith({
			mode: "practice",
			deckId: "deck",
			direction: "reversed",
			selection: { kind: "range", startIndex: 1, endIndex: 2 },
		});

		// Switch to spelling -> smart quick count -> range -> start
		find<SelectorProps>(tree, SetupSelector, 0).onChange("spelling");
		render();
		expect(find<PageProps>(tree, SetupPage).countLabel).toBe("setup.words");
		expect(find<PageProps>(tree, SetupPage).count).toBe(20);
		find<{ onClick: () => void }>(tree, FlashcardButton, 2).onClick();
		render();
		expect(find<PageProps>(tree, SetupPage).count).toBe(50);
		find<PageProps>(tree, SetupPage).onStart();
		expect(props.onStartSession).toHaveBeenLastCalledWith({
			mode: "spelling",
			deckId: "deck",
			selection: { kind: "smart", questionCount: 50 },
		});

		find<SelectorProps>(tree, SetupSelector, 1).onChange("range");
		render();
		change(find<InputProps>(tree, FlashcardInput, 0), "5");
		change(find<InputProps>(tree, FlashcardInput, 1), "25");
		render();
		find<PageProps>(tree, SetupPage).onStart();
		expect(props.onStartSession).toHaveBeenLastCalledWith({
			mode: "spelling",
			deckId: "deck",
			selection: { kind: "range", startIndex: 5, endIndex: 25 },
		});
	});
	it("applies live practice limits to the existing setup before starting", () => {
		const props = {
			deck: nonEmptyDeck,
			plan: practicePlan,
			preferenceStore: createMemoryPracticePreferenceStore(),
			onStartSession: vi.fn(),
			onBack: vi.fn(),
		};
		let tree = renderMemo(PracticeSetup, props);
		find<SelectorProps>(tree, SetupSelector, 1).onChange("reversed");
		const updatedProps = {
			...props,
			plan: { ...practicePlan, maxQuestions: 10, maxRangeStart: 10 },
		};
		void renderMemo(PracticeSetup, updatedProps);
		tree = renderMemo(PracticeSetup, updatedProps);
		expect(find<PageProps>(tree, SetupPage).count).toBe(10);
		find<PageProps>(tree, SetupPage).onStart();
		expect(props.onStartSession).toHaveBeenCalledWith({
			mode: "practice",
			deckId: deck.id,
			direction: "reversed",
			selection: { kind: "random", questionCount: 10 },
		});
	});
	it("disables empty practice setup and hides configuration controls", () => {
		const onStartSession = vi.fn();
		const emptyTree = renderMemo(PracticeSetup, {
			deck,
			plan: { ...practicePlan, maxQuestions: 0, initialQuestionCount: 0 },
			preferenceStore: createMemoryPracticePreferenceStore(),
			onStartSession,
			onBack: vi.fn(),
		});
		const page = find<PageProps>(emptyTree, SetupPage);
		expect(page.disabled).toBe(true);
		expect(elements(emptyTree).filter((el) => el.type === SetupSelector)).toHaveLength(0);
		page.onStart();
		expect(onStartSession).not.toHaveBeenCalled();
	});
	it("falls back to flip and shows inline spelling unavailable reason", () => {
		const fallbackTree = renderMemo(PracticeSetup, {
			deck: nonEmptyDeck,
			plan: practicePlan,
			spellingPlan: { ...spellingPlan, maxQuestions: 0 },
			spellingSnapshot: {
				enabled: false,
				ready: false,
				valid: false,
				canStart: false,
				hasStableIdentities: false,
				issueCount: 1,
				ignoredCardCount: 0,
			},
			initialKind: "spelling",
			preferenceStore: createMemoryPracticePreferenceStore(),
			onStartSession: vi.fn(),
			onBack: vi.fn(),
		});
		expect(find<PageProps>(fallbackTree, SetupPage).countLabel).toBe("setup.questions");
		const typeSelector = find<{
			options: Array<{ value: string; disabled?: boolean }>;
		}>(fallbackTree, SetupSelector, 0);
		const spellingOption = typeSelector.options.find((opt) => opt.value === "spelling");
		expect(spellingOption?.disabled).toBe(true);
		expect(
			elements(fallbackTree).some(
				(el) => el.type === "p" && el.props.children === "practice.spellingUnavailable",
			),
		).toBe(true);
	});
});
