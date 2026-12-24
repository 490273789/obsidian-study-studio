import React from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { StudyHistoryEntry } from "../../../../../core/shared/types";
import type { LearningFootprintSnapshot } from "../../../domain/history/dailyLearningActivity";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { FlashcardHeader } from "../../../../../core/ui/primitives/Header";
import { LearningFootprint } from "../Home/LearningFootprint";
import { StatsView, type StatsViewProps } from "../Stats/StatsView";

const mockState = vi.hoisted(() => ({
	nextState: null as unknown,
	setState: vi.fn(),
}));

vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	useMemo: (build: () => unknown) => build(),
	useEffect: () => {},
	useId: () => "stats-test",
	useRef: (initial: unknown) => ({ current: initial }),
	useState: (initial: unknown) => [
		mockState.nextState !== null ? mockState.nextState : initial,
		mockState.setState,
	],
}));

vi.mock("../../../strings/context", () => ({
	useFlashcardI18n: () => ({
		language: "zh",
		t: (key: string, vars?: Record<string, string | number>) => {
			if (vars?.days !== undefined) return `${key}:${vars.days}`;
			if (vars?.count !== undefined) return `${key}:${vars.count}`;
			if (vars?.name !== undefined) return `${key}:${vars.name}`;
			if (vars?.month !== undefined && vars?.day !== undefined) {
				return `${vars.month}月${vars.day}日`;
			}
			return key;
		},
	}),
}));

vi.mock("../../../../../core/ui/primitives/Header", () => ({
	FlashcardHeader: () => null,
}));

vi.mock("../../../../../core/ui/primitives/Button", () => ({
	FlashcardButton: () => null,
}));

vi.mock("../Home/LearningFootprint", () => ({
	LearningFootprint: () => null,
}));

type NodeProps = {
	children?: React.ReactNode;
	className?: string;
	title?: string;
	dateTime?: string;
	backVariant?: string;
	initialOpen?: boolean;
	"aria-label"?: string;
	"aria-pressed"?: boolean;
	onBack?: () => void;
	onClick?: () => void;
	onOpenStats?: () => void;
};

function elements(node: React.ReactNode): React.ReactElement<NodeProps>[] {
	const result: React.ReactElement<NodeProps>[] = [];
	React.Children.forEach(node, (child) => {
		if (!React.isValidElement<NodeProps>(child)) return;
		result.push(child);
		if (child.props.children) {
			result.push(...elements(child.props.children));
		}
	});
	return result;
}

function render(props: StatsViewProps): React.ReactNode {
	return (StatsView as unknown as { type: (p: StatsViewProps) => React.ReactNode }).type(props);
}

function makeFootprint(
	overrides: Partial<LearningFootprintSnapshot> = {},
): LearningFootprintSnapshot {
	return {
		today: {
			date: "2026-07-08",
			answers: { study: 5, practice: 0, spelling: 2, challenge: 0 },
			seconds: { study: 60, practice: 0, spelling: 30, challenge: 0, "word-list": 0 },
			completedAnswers: { study: 5, practice: 0, spelling: 2, challenge: 0 },
			completedSessions: { study: 1, practice: 0, spelling: 1, challenge: 0 },
		},
		todayTotalSeconds: 90,
		currentStreak: 4,
		bestStreak: 9,
		weeks: [],
		...overrides,
	};
}

describe("StatsView", () => {
	it("renders empty state with back CTA and omits overview when there is no history or footprint activity", () => {
		mockState.nextState = null;
		const onBack = vi.fn();
		const tree = render({ history: [], onBack });
		const allElements = elements(tree);

		const headerEl = allElements.find((el) => el.type === FlashcardHeader);
		expect(headerEl?.props.title).toBe("stats.title");
		expect(headerEl?.props.backVariant).toBe("back");
		expect(headerEl?.props.onBack).toBe(onBack);

		expect(
			allElements.some((el) => el.type === "h2" && el.props.children === "stats.noRecords"),
		).toBe(true);
		expect(allElements.some((el) => el.type === LearningFootprint)).toBe(false);

		const ctaButton = allElements.find((el) => el.type === FlashcardButton);
		expect(ctaButton).toBeDefined();
		expect(ctaButton?.props.children).toBe("stats.startStudying");
		ctaButton?.props.onClick?.();
		expect(onBack).toHaveBeenCalledTimes(1);
	});

	it("renders overview hero, embedded LearningFootprint, mode breakdown, filters, and clickable deck links", () => {
		mockState.nextState = null;
		const history: StudyHistoryEntry[] = [
			{
				date: "2026-07-08",
				timestamp: new Date("2026-07-08T09:05:00").getTime(),
				mode: "study",
				deckId: "deck-1",
				deckName: "Senior High School",
				cardCount: 20,
				duration: 120,
			},
			{
				date: "2026-07-08",
				timestamp: new Date("2026-07-08T09:05:00").getTime(),
				mode: "spelling",
				deckId: "deck-2",
				deckName: "FC-Writing",
				cardCount: 5,
				duration: 45,
			},
		];

		const onOpenDeck = vi.fn();
		const footprint = makeFootprint();
		const tree = render({
			history,
			footprint,
			evaluatedAt: new Date("2026-07-08T12:00:00").getTime(),
			decks: [{ id: "deck-1", name: "Senior High School" }],
			onOpenDeck,
			onBack: vi.fn(),
		});

		const allElements = elements(tree);

		const footprintEl = allElements.find((el) => el.type === LearningFootprint);
		expect(footprintEl?.props.initialOpen).toBe(true);
		expect(footprintEl?.props.onOpenStats).toBeUndefined();

		expect(allElements.some((el) => el.props.children === "stats.streakDays:4")).toBe(true);
		expect(allElements.some((el) => el.props.children === "stats.windowScope:20")).toBe(true);

		const deckLink = allElements.find(
			(el) =>
				el.type === "button" &&
				el.props["aria-label"] === "stats.openDeck:Senior High School",
		);
		expect(deckLink).toBeDefined();
		deckLink?.props.onClick?.();
		expect(onOpenDeck).toHaveBeenCalledWith("study", "deck-1");

		// Missing deck falls back to static text
		expect(
			allElements.some((el) => el.type === "span" && el.props.children === "FC-Writing"),
		).toBe(true);

		// Mode filter chips appear when >1 mode exists
		const filterChips = allElements.filter(
			(el) => el.type === "button" && el.props["aria-pressed"] !== undefined,
		);
		expect(filterChips.map((chip) => chip.props.children)).toEqual([
			"stats.filterAll",
			"stats.modeStudy",
			"stats.modeSpelling",
		]);
	});

	it("renders non-zero-padded dates, relative tags, semantic <time> elements, and ignores invalid timestamps cleanly", () => {
		mockState.nextState = null;
		const olderWeekday = new Intl.DateTimeFormat("zh-CN", {
			weekday: "short",
			timeZone: "UTC",
		}).format(new Date("2026-07-01T00:00:00Z"));

		const history: StudyHistoryEntry[] = [
			{
				date: "2026-07-08",
				timestamp: 0,
				mode: "challenge",
				deckId: "challenge",
				deckName: "Ignored Deck",
				cardCount: 12,
				duration: 90,
			},
			{
				date: "2026-07-07",
				timestamp: Number.POSITIVE_INFINITY,
				mode: "study",
				deckId: "deck-y",
				deckName: "Yesterday Deck",
				cardCount: 1,
				duration: 45,
			},
			{
				date: "2026-07-01",
				timestamp: new Date("2026-07-01T09:00:00").getTime(),
				mode: "word-list",
				deckId: "deck-old",
				deckName: "Older Deck",
				cardCount: 0,
				duration: 30,
			},
		];

		const tree = render({
			history,
			evaluatedAt: new Date("2026-07-08T12:00:00").getTime(),
			onBack: vi.fn(),
		});
		const allElements = elements(tree);

		expect(allElements.some((el) => el.type === "time" && el.props.children === "7月8日")).toBe(
			true,
		);
		expect(
			allElements.some(
				(el) =>
					el.props.children === "stats.today" &&
					Boolean(el.props.className?.includes("isToday")),
			),
		).toBe(true);
		expect(allElements.some((el) => el.type === "time" && el.props.children === "7月7日")).toBe(
			true,
		);
		expect(allElements.some((el) => el.props.children === "stats.yesterday")).toBe(true);
		expect(allElements.some((el) => el.type === "time" && el.props.children === "7月1日")).toBe(
			true,
		);
		expect(allElements.some((el) => el.props.children === olderWeekday)).toBe(true);
		expect(
			allElements.filter((el) => el.props.children === "challenge.title").length,
		).toBeGreaterThanOrEqual(2);
		expect(allElements.some((el) => el.props.children === "Ignored Deck")).toBe(false);
		expect(allElements.some((el) => el.props.children === "stats.cardOne")).toBe(true);
		expect(allElements.some((el) => el.props.children === "stats.wordListVisits:1")).toBe(true);
	});
});
