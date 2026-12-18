import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
	LearningFootprintDay,
	LearningFootprintSnapshot,
} from "../../../../domain/history/dailyLearningActivity";
import { createTranslator } from "../../../../strings";
import { LearningFootprint, calculateHeatmapMonthLabels } from "../LearningFootprint";

const locale = vi.hoisted(() => ({ language: "en" as "zh" | "en" }));
const hooks = vi.hoisted(() => ({ cursor: 0, id: 0, state: [] as unknown[] }));

// Inspect the real component's emitted accessibility props without a DOM reconciler.
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	useEffect: () => {},
	useId: () => `footprint-${hooks.id++}`,
	useMemo: (factory: () => unknown) => factory(),
	useRef: (current: unknown) => ({ current }),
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
}));
vi.mock("../../../../strings/context", async () => {
	const { createTranslator } = await import("../../../../strings");
	return {
		useFlashcardI18n: () => ({
			language: locale.language,
			t: createTranslator(locale.language),
		}),
	};
});

const NativeDate = Date;
const NativeDateTimeFormat = Intl.DateTimeFormat;

beforeEach(() => {
	hooks.cursor = 0;
	hooks.id = 0;
	hooks.state = [];
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function day(date: string): LearningFootprintDay {
	return {
		date,
		future: false,
		level: 0,
		completedAnswerCount: 0,
		hasActivity: false,
		activity: {
			date,
			answers: { study: 0, practice: 0, spelling: 0, challenge: 0 },
			completedAnswers: { study: 0, practice: 0, spelling: 0, challenge: 0 },
			completedSessions: { study: 0, practice: 0, spelling: 0, challenge: 0 },
			seconds: { study: 0, practice: 0, spelling: 0, challenge: 0, "word-list": 0 },
		},
	};
}

function renderFootprint(
	footprint: LearningFootprintSnapshot,
	extraProps: Partial<React.ComponentProps<typeof LearningFootprint>> = {},
): React.ReactNode {
	hooks.cursor = 0;
	hooks.id = 0;
	const component = LearningFootprint as unknown as {
		type: (props: React.ComponentProps<typeof LearningFootprint>) => React.ReactNode;
	};
	return component.type({ footprint, ...extraProps });
}

interface ElementProps {
	children?: React.ReactNode;
	id?: string;
	"aria-label"?: string;
	"aria-controls"?: string;
	"aria-expanded"?: boolean;
	hidden?: boolean;
	"data-heatmap-day"?: string;
	tabIndex?: number;
	onClick?: () => void;
	onKeyDown?: (event: { key: string; preventDefault(): void }) => void;
	ref?: (node: { focus(): void }) => void;
}

function visibleText(node: React.ReactNode): string {
	let result = "";
	function visit(children: React.ReactNode): void {
		React.Children.forEach(children, (child) => {
			if (typeof child === "string" || typeof child === "number") {
				result += String(child);
				return;
			}
			if (React.isValidElement<ElementProps>(child) && !child.props.hidden) {
				visit(child.props.children);
			}
		});
	}
	visit(node);
	return result;
}

function elements(node: React.ReactNode): React.ReactElement<ElementProps>[] {
	const result: React.ReactElement<ElementProps>[] = [];
	function visit(node: React.ReactNode): void {
		React.Children.forEach(node, (child) => {
			if (!React.isValidElement<ElementProps>(child)) return;
			result.push(child);
			visit(child.props.children);
		});
	}
	visit(node);
	return result;
}

function ariaLabels(footprint: LearningFootprintSnapshot): string[] {
	return elements(renderFootprint(footprint))
		.filter((element) => element.props["data-heatmap-day"] !== undefined)
		.map((element) => element.props["aria-label"]!);
}

describe("learning footprint calendar dates", () => {
	it.each([
		{ language: "en" as const, dates: ["Thu, Oct 1", "Sun, Nov 1"], months: ["Oct", "Nov"] },
		{
			language: "zh" as const,
			dates: ["10月1日周四", "11月1日周日"],
			months: ["10月", "11月"],
		},
	])(
		"keeps $language dates and months stable after a time zone change",
		({ language, dates, months }) => {
			locale.language = language;
			const zone = { name: "America/Los_Angeles", offset: "-07:00" };
			// Vitest workers do not reliably apply process.env.TZ changes. Model just
			// the two host seams instead: zone-less ISO parsing and Intl's default zone.
			// Native Date and Intl still perform all date arithmetic and localization.
			vi.stubGlobal(
				"Date",
				new Proxy(NativeDate, {
					construct(target, args) {
						const value = args[0];
						if (
							typeof value === "string" &&
							/^\d{4}-\d{2}-\d{2}T00:00:00$/.test(value)
						) {
							return new target(`${value}${zone.offset}`);
						}
						return Reflect.construct(target, args);
					},
				}),
			);
			const formatter = vi
				.spyOn(Intl, "DateTimeFormat")
				.mockImplementation(function (locales, options) {
					return new NativeDateTimeFormat(locales, {
						...options,
						timeZone: options?.timeZone ?? zone.name,
					});
				});
			const days = [day("2026-10-01"), day("2026-11-01")];
			const footprint: LearningFootprintSnapshot = {
				today: days[1]!.activity,
				todayTotalSeconds: 0,
				currentStreak: 0,
				bestStreak: 0,
				weeks: [{ days: [days[0]!] }, { days: [] }, { days: [days[1]!] }],
			};
			const expectedLabels = dates.map((date) =>
				createTranslator(language)("footprint.dayLabel", { date, count: 0 }),
			);
			expect(ariaLabels(footprint)).toEqual(expectedLabels);
			expect(calculateHeatmapMonthLabels(footprint.weeks, language)).toEqual([
				months[0],
				"",
				months[1],
			]);
			expect(formatter).toHaveBeenCalledTimes(2);

			zone.name = "Asia/Shanghai";
			zone.offset = "+08:00";
			expect.soft(ariaLabels(footprint)).toEqual(expectedLabels);
			expect(calculateHeatmapMonthLabels(footprint.weeks, language)).toEqual([
				months[0],
				"",
				months[1],
			]);
			// A host zone change must not require per-cell formatter reconstruction.
			expect(formatter).toHaveBeenCalledTimes(2);
		},
	);
});

describe("learning footprint window disclosure", () => {
	function harness() {
		const days = Array.from({ length: 16 * 7 }, (_, index) =>
			day(new NativeDate(Date.UTC(2026, 0, 5 + index)).toISOString().slice(0, 10)),
		);
		let footprint: LearningFootprintSnapshot = {
			today: days.slice(-1)[0]!.activity,
			todayTotalSeconds: 0,
			currentStreak: 0,
			bestStreak: 0,
			weeks: Array.from({ length: 16 }, (_, index) => ({
				days: days.slice(index * 7, index * 7 + 7),
			})),
		};
		let tree: React.ReactNode;
		const render = () => {
			tree = renderFootprint(footprint);
		};
		const cells = () =>
			elements(tree).filter((element) => element.props["data-heatmap-day"] !== undefined);
		const panelToggle = () =>
			elements(tree).find(
				(element) =>
					element.props["aria-expanded"] !== undefined &&
					(element.props as { className?: string }).className?.includes("panelToggle"),
			)!;
		const toggle = () =>
			elements(tree).find(
				(element) =>
					element.props["aria-expanded"] !== undefined &&
					(element.props as { className?: string }).className?.includes("toggle") &&
					!(element.props as { className?: string }).className?.includes("panelToggle"),
			)!;
		const selectedDate = () =>
			cells().find((cell) => cell.props.tabIndex === 0)?.props["data-heatmap-day"];
		render();
		return {
			days,
			render,
			cells,
			toggle,
			panelToggle,
			selectedDate,
			tree: () => tree,
			setFootprint: (next: LearningFootprintSnapshot) => {
				footprint = next;
				render();
			},
			footprint: () => footprint,
		};
	}

	it("starts collapsed and keeps today's details available after expanding", () => {
		locale.language = "zh";
		const h = harness();
		const body = () =>
			elements(h.tree()).find(
				(element) => element.props.id === h.panelToggle().props["aria-controls"],
			)!;
		expect(h.panelToggle().props["aria-label"]).toBeUndefined();
		expect(h.panelToggle().props["aria-expanded"]).toBe(false);
		expect(body().props.hidden).toBe(true);
		expect(visibleText(h.tree())).toContain("今天还没有学习记录");
		expect(visibleText(h.tree())).not.toContain("总时长");
		h.panelToggle().props.onClick!();
		h.render();
		expect(h.panelToggle().props["aria-expanded"]).toBe(true);
		expect(body().props.hidden).toBe(false);
		expect(visibleText(h.tree())).toContain("今日明细");
		expect(visibleText(h.tree())).toContain("今日尚未开始");
		expect(visibleText(h.tree())).not.toContain("学习0次");
		h.toggle().props.onClick!();
		h.render();
		const selected = h.days.slice(-8)[0]!.date;
		h.cells().find((cell) => cell.props["data-heatmap-day"] === selected)!.props.onClick!();
		h.render();
		h.panelToggle().props.onClick!();
		h.render();
		expect(h.panelToggle().props["aria-expanded"]).toBe(false);
		expect(body().props.hidden).toBe(true);
		const header = elements(h.tree()).find((element) => element.type === "header")!;
		expect(elements(header).some((element) => element.type === "h2")).toBe(true);
		expect(visibleText(header)).toContain("今天还没有学习记录");
		expect(visibleText(header)).not.toContain("总时长");
		h.panelToggle().props.onClick!();
		h.render();
		expect(body().props.hidden).toBe(false);
		expect(h.toggle().props["aria-expanded"]).toBe(true);
		expect(h.selectedDate()).toBe(selected);
	});

	it("summarizes answers or word-list-only activity without showing zero counters", () => {
		locale.language = "zh";
		const h = harness();
		const base = h.footprint();
		h.setFootprint({
			...base,
			today: {
				...base.today,
				answers: { ...base.today.answers, study: 3 },
				seconds: { ...base.today.seconds, study: 60 },
			},
			todayTotalSeconds: 60,
			currentStreak: 2,
		});
		expect(visibleText(h.tree())).toContain("今日作答 3 次 · 总时长 1分钟");
		expect(visibleText(h.tree())).toContain("连续 2 天");
		expect(visibleText(h.tree())).not.toContain("练习 0 次");

		h.setFootprint({
			...base,
			today: {
				...base.today,
				seconds: { ...base.today.seconds, "word-list": 120 },
			},
			todayTotalSeconds: 120,
		});
		expect(visibleText(h.tree())).toContain("今日活动 2分钟");
		expect(visibleText(h.tree())).not.toContain("作答 0 次");
	});

	it("expands the recent 14 weeks without changing the selected date", () => {
		const h = harness();
		h.panelToggle().props.onClick!();
		h.render();
		expect(h.cells()).toHaveLength(14 * 7);
		expect(h.toggle().props["aria-expanded"]).toBe(false);
		expect(
			elements(h.tree()).some(
				(element) => element.props.id === h.toggle().props["aria-controls"],
			),
		).toBe(true);
		const selected = h.days.slice(-8)[0]!.date;
		h.cells().find((cell) => cell.props["data-heatmap-day"] === selected)!.props.onClick!();
		h.render();
		h.toggle().props.onClick!();
		h.render();
		expect(h.toggle().props["aria-expanded"]).toBe(true);
		expect(h.cells()).toHaveLength(16 * 7);
		expect(h.selectedDate()).toBe(selected);
		h.toggle().props.onClick!();
		h.render();
		expect(h.cells()).toHaveLength(14 * 7);
		expect(h.selectedDate()).toBe(selected);
	});

	it("keeps arrow-key focus navigation and clamps it at today", () => {
		const h = harness();
		h.panelToggle().props.onClick!();
		h.render();
		const previousWeek = h.cells().slice(-8)[0]!;
		const focus = vi.fn();
		previousWeek.props.ref!({ focus });
		const preventDefault = vi.fn();
		h.cells().slice(-1)[0]!.props.onKeyDown!({ key: "ArrowLeft", preventDefault });
		h.render();
		expect(h.selectedDate()).toBe(h.days.slice(-8)[0]!.date);
		expect(focus).toHaveBeenCalledOnce();
		expect(preventDefault).toHaveBeenCalledOnce();
		h.cells().slice(-8)[0]!.props.onKeyDown!({ key: "ArrowRight", preventDefault });
		h.render();
		h.cells().slice(-1)[0]!.props.onKeyDown!({ key: "ArrowRight", preventDefault });
		h.render();
		expect(h.selectedDate()).toBe(h.days.slice(-1)[0]!.date);
	});

	it("restores initial open/expanded state and notifies persistence callbacks without polluting heatmap cell queries", () => {
		const days = Array.from({ length: 16 * 7 }, (_, index) =>
			day(new NativeDate(Date.UTC(2026, 0, 5 + index)).toISOString().slice(0, 10)),
		);
		const footprint: LearningFootprintSnapshot = {
			today: days.slice(-1)[0]!.activity,
			todayTotalSeconds: 0,
			currentStreak: 3,
			bestStreak: 5,
			weeks: Array.from({ length: 16 }, (_, index) => ({
				days: days.slice(index * 7, index * 7 + 7),
			})),
		};
		const onOpenChange = vi.fn();
		const onExpandedChange = vi.fn();
		const tree = renderFootprint(footprint, {
			initialOpen: true,
			initialExpanded: true,
			onOpenChange,
			onExpandedChange,
		});
		const panelToggle = elements(tree).find(
			(element) =>
				element.props["aria-expanded"] !== undefined &&
				(element.props as { className?: string }).className?.includes("panelToggle"),
		)!;
		const yearToggle = elements(tree).find(
			(element) =>
				element.props["aria-expanded"] !== undefined &&
				(element.props as { className?: string }).className?.includes("toggle") &&
				!(element.props as { className?: string }).className?.includes("panelToggle"),
		)!;
		expect(panelToggle.props["aria-expanded"]).toBe(true);
		expect(yearToggle.props["aria-expanded"]).toBe(true);
		expect(
			elements(tree).filter((element) => element.props["data-heatmap-day"] !== undefined),
		).toHaveLength(16 * 7);
		panelToggle.props.onClick!();
		yearToggle.props.onClick!();
		expect(onOpenChange).toHaveBeenCalledWith(false);
		expect(onExpandedChange).toHaveBeenCalledWith(false);
	});

	it("marks partial-activity days as inProgress and supports prev/next day stepper buttons", () => {
		locale.language = "zh";
		const days = Array.from({ length: 14 * 7 }, (_, index) =>
			day(new NativeDate(Date.UTC(2026, 0, 5 + index)).toISOString().slice(0, 10)),
		);
		const lastIndex = days.length - 1;
		const todayDay: LearningFootprintDay = {
			...days[lastIndex]!,
			hasActivity: true,
			level: 0,
		};
		days[lastIndex] = todayDay;
		const footprint: LearningFootprintSnapshot = {
			today: {
				...todayDay.activity,
				answers: { ...todayDay.activity.answers, study: 3 },
			},
			todayTotalSeconds: 67,
			currentStreak: 0,
			bestStreak: 0,
			weeks: Array.from({ length: 14 }, (_, index) => ({
				days: days.slice(index * 7, index * 7 + 7),
			})),
		};
		let tree = renderFootprint(footprint, { initialOpen: true });
		expect(
			elements(tree).filter((element) =>
				(element.props as { className?: string }).className?.includes("inProgress"),
			).length,
		).toBeGreaterThanOrEqual(2);

		const dayDetailsEl = elements(tree).find((element) => typeof element.type === "function")!;
		const dayDetailsTree = (dayDetailsEl.type as (props: unknown) => React.ReactNode)(
			dayDetailsEl.props,
		);
		const prevBtn = elements(dayDetailsTree).find(
			(element) => element.props["aria-label"] === "前一天",
		)!;
		prevBtn.props.onClick!();
		tree = renderFootprint(footprint, { initialOpen: true });
		const selected = elements(tree).find(
			(element) =>
				element.props["data-heatmap-day"] !== undefined && element.props.tabIndex === 0,
		);
		expect(selected?.props["data-heatmap-day"]).toBe(days.slice(-2)[0]!.date);
	});

	it("exposes dynamic grid labels, active cell state, omits zero modes in day details, and links to stats", () => {
		locale.language = "zh";
		const days = Array.from({ length: 16 * 7 }, (_, index) =>
			day(new NativeDate(Date.UTC(2026, 0, 5 + index)).toISOString().slice(0, 10)),
		);
		const lastIndex = days.length - 1;
		const activeDay: LearningFootprintDay = {
			...days[lastIndex]!,
			hasActivity: true,
			level: 4,
			completedAnswerCount: 15,
			activity: {
				...days[lastIndex]!.activity,
				answers: { study: 15, practice: 0, spelling: 0, challenge: 0 },
				completedAnswers: { study: 15, practice: 0, spelling: 0, challenge: 0 },
				seconds: { study: 180, practice: 0, spelling: 0, challenge: 0, "word-list": 0 },
			},
		};
		days[lastIndex] = activeDay;
		const onOpenStats = vi.fn();
		const footprint: LearningFootprintSnapshot = {
			today: activeDay.activity,
			todayTotalSeconds: 180,
			currentStreak: 4,
			bestStreak: 6,
			weeks: Array.from({ length: 16 }, (_, index) => ({
				days: days.slice(index * 7, index * 7 + 7),
			})),
		};
		const tree = renderFootprint(footprint, { initialOpen: true, onOpenStats });
		const text = visibleText(tree);
		expect(text).toContain("近 14 周的学习热力图");
		expect(text).toContain("详细统计");
		const activeCell = elements(tree).find(
			(element) =>
				element.props["data-heatmap-day"] === activeDay.date &&
				(element.props as { "aria-pressed"?: boolean })["aria-pressed"] === true,
		);
		expect(activeCell).toBeDefined();
		expect((activeCell!.props as { "aria-current"?: string })["aria-current"]).toBe("date");

		const dayDetailsEl = elements(tree).find((element) => typeof element.type === "function")!;
		const dayDetailsTree = (dayDetailsEl.type as (props: unknown) => React.ReactNode)(
			dayDetailsEl.props,
		);
		const detailText = visibleText(dayDetailsTree);
		expect(detailText).toContain("完成作答 15 次");
		expect(detailText).toContain("学习 15");
		expect(detailText).not.toContain("练习 0");
		expect(detailText).not.toContain("词汇列表 0秒");

		const statsBtn = elements(tree).find(
			(element) =>
				element.type === "button" &&
				(element.props as { className?: string }).className?.includes("statsLink"),
		)!;
		statsBtn.props.onClick!();
		expect(onOpenStats).toHaveBeenCalledOnce();
	});
});
