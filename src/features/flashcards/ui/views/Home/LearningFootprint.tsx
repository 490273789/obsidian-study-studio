import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowUpRight, CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type {
	LearningFootprintDay,
	LearningFootprintSnapshot,
	LearningFootprintWeek,
} from "../../../domain/history/dailyLearningActivity";
import { cls } from "../../../../../core/shared/classNames";
import { formatCompactDuration } from "../../../strings";
import { useFlashcardI18n } from "../../../strings/context";
import styles from "./LearningFootprint.module.scss";

interface LearningFootprintProps {
	footprint: LearningFootprintSnapshot;
	className?: string;
	initialOpen?: boolean;
	initialExpanded?: boolean;
	onOpenChange?: (open: boolean) => void;
	onExpandedChange?: (expanded: boolean) => void;
	onOpenStats?: () => void;
}

const DAYS_PER_WEEK = 7;
/** Weeks shown before the learner asks for the full year. */
const RECENT_WEEKS = 14;
const HEAT_LEVEL_CLASSES = [undefined, styles.level1, styles.level2, styles.level3, styles.level4];

/**
 * The year grid is ~40% of the first screen and, for a new learner, it is 53
 * columns of empty cells. Collapsing to the recent window keeps the panel's
 * height in proportion to how much there is to say; expanding restores the full
 * grid from the same data.
 *
 * Streaks stay with the learning history so the home lead can focus on the
 * recommended deck.
 */
export const LearningFootprint = React.memo(function LearningFootprint({
	footprint,
	className,
	initialOpen = false,
	initialExpanded = false,
	onOpenChange,
	onExpandedChange,
	onOpenStats,
}: LearningFootprintProps) {
	const { t, language } = useFlashcardI18n();
	const titleId = useId();
	const panelBodyId = useId();
	const heatmapId = useId();
	const legendLabelId = useId();
	const gridLabelId = useId();
	const [isPanelOpen, setIsPanelOpen] = useState(initialOpen);
	const [isExpanded, setIsExpanded] = useState(initialExpanded);
	const scrollerRef = useRef<HTMLDivElement>(null);

	const recentSevenDays = useMemo(() => {
		const nonFuture: LearningFootprintDay[] = [];
		for (const week of footprint.weeks) {
			for (const day of week.days) {
				if (!day.future) nonFuture.push(day);
			}
		}
		return nonFuture.slice(-DAYS_PER_WEEK);
	}, [footprint.weeks]);

	const visibleWeeks = useMemo(
		() =>
			isExpanded
				? footprint.weeks
				: footprint.weeks.slice(Math.max(0, footprint.weeks.length - RECENT_WEEKS)),
		[footprint.weeks, isExpanded],
	);

	const days = useMemo(() => visibleWeeks.flatMap((week) => week.days), [visibleWeeks]);
	const todayIndex = Math.max(
		0,
		days.findIndex((day) => day.date === footprint.today.date),
	);
	const [activeDate, setActiveDate] = useState(footprint.today.date);
	const selectedIndex = days.findIndex((day) => day.date === activeDate);
	const activeIndex = selectedIndex >= 0 ? selectedIndex : todayIndex;
	const cellRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const activeDay = days[activeIndex] ?? days[todayIndex];

	// The window always opens on today, which is the last column.
	useEffect(() => {
		const scroller = scrollerRef.current;
		if (scroller && isPanelOpen) scroller.scrollLeft = scroller.scrollWidth;
	}, [isExpanded, isPanelOpen]);

	const moveFocus = (nextIndex: number) => {
		const bounded = Math.max(0, Math.min(todayIndex, nextIndex));
		setActiveDate(days[bounded]?.date ?? footprint.today.date);
		cellRefs.current[bounded]?.focus();
	};

	/** Answer counts and duration read as one line of text, not five tiles. */
	const summaryItems = [
		{ key: "study", label: t("footprint.studyAnswers"), value: footprint.today.answers.study },
		{
			key: "practice",
			label: t("footprint.practiceAnswers"),
			value: footprint.today.answers.practice,
		},
		{
			key: "spelling",
			label: t("footprint.spellingAnswers"),
			value: footprint.today.answers.spelling,
		},
		{
			key: "challenge",
			label: t("challenge.title"),
			value: footprint.today.answers.challenge,
		},
	];
	const todayAnswerCount = summaryItems.reduce((total, item) => total + item.value, 0);
	const activeSummaryItems = summaryItems.filter((item) => item.value > 0);
	const hasTodayActivity = todayAnswerCount > 0 || footprint.todayTotalSeconds > 0;
	const wordListSeconds = footprint.today.seconds["word-list"];
	const todayStatus =
		todayAnswerCount > 0
			? t("footprint.todayAnswers", {
					count: todayAnswerCount,
					duration: formatCompactDuration(language, footprint.todayTotalSeconds),
				})
			: footprint.todayTotalSeconds > 0
				? t("footprint.todayActivity", {
						duration: formatCompactDuration(language, footprint.todayTotalSeconds),
					})
				: t("footprint.todayNoActivity");

	const activeDayCount = useMemo(() => days.filter((day) => day.hasActivity).length, [days]);

	const monthLabels = useMemo(
		() => calculateHeatmapMonthLabels(visibleWeeks, language),
		[visibleWeeks, language],
	);

	const todayInProgress = recentSevenDays.some(
		(day) => day.date === footprint.today.date && day.hasActivity && day.level === 0,
	);

	return (
		<section className={cls(styles.panel, className)} aria-labelledby={titleId}>
			<header className={styles.header}>
				<h2 id={titleId} className={styles.title}>
					<button
						type="button"
						className={styles.panelToggle}
						aria-expanded={isPanelOpen}
						aria-controls={panelBodyId}
						onClick={() => {
							setIsPanelOpen((current) => {
								const next = !current;
								onOpenChange?.(next);
								return next;
							});
						}}
					>
						<span className={styles.toggleLead}>
							<CalendarDays size={16} aria-hidden="true" />
							<span>{t("footprint.title")}</span>
							<ChevronDown
								size={14}
								className={styles.toggleChevron}
								aria-hidden="true"
							/>
						</span>
						<span className={styles.todayStatus}>
							{recentSevenDays.length > 0 && (
								<span
									className={styles.recentStrip}
									title={
										todayInProgress ? t("footprint.todayInProgress") : undefined
									}
									aria-hidden="true"
								>
									{recentSevenDays.map((day) => (
										<span
											key={day.date}
											className={cls(
												styles.recentDot,
												HEAT_LEVEL_CLASSES[day.level],
												day.hasActivity &&
													day.level === 0 &&
													styles.inProgress,
											)}
										/>
									))}
								</span>
							)}
							<span>{todayStatus}</span>
							{footprint.currentStreak > 0 && (
								<span className={styles.headerStreak}>
									{t("footprint.currentStreak", {
										count: footprint.currentStreak,
									})}
								</span>
							)}
						</span>
					</button>
				</h2>
			</header>

			<div id={panelBodyId} className={styles.heatmapSection} hidden={!isPanelOpen}>
				<div className={styles.todayDetails}>
					<h3>{t("footprint.todayDetails")}</h3>
					<div className={styles.summary}>
						{hasTodayActivity ? (
							<>
								{activeSummaryItems.map((item) => (
									<span key={item.key} className={styles.summaryItem}>
										<span className={styles.summaryLabel}>{item.label}</span>
										<b className={styles.summaryValue}>{item.value}</b>
										<span className={styles.summaryLabel}>
											{t("footprint.times")}
										</span>
									</span>
								))}
								<span className={styles.summaryItem}>
									<span className={styles.summaryLabel}>
										{t("footprint.totalDuration")}
									</span>
									<b className={styles.summaryValue}>
										{formatCompactDuration(
											language,
											footprint.todayTotalSeconds,
										)}
									</b>
								</span>
								{wordListSeconds > 0 && (
									<span className={styles.summaryItem}>
										<span className={styles.summaryLabel}>
											{t("footprint.wordListLabel")}
										</span>
										<b className={styles.summaryValue}>
											{formatCompactDuration(language, wordListSeconds)}
										</b>
									</span>
								)}
							</>
						) : (
							<span className={styles.readyPrompt}>
								{t("footprint.todayReadyPrompt")}
							</span>
						)}
						{(footprint.currentStreak > 0 || footprint.bestStreak > 0) && (
							<span className={styles.streak}>
								{footprint.currentStreak > 0 && (
									<>
										{t("footprint.currentStreak", {
											count: footprint.currentStreak,
										})}
										<span className="fc-meta__dot" aria-hidden="true" />
									</>
								)}
								{t("footprint.bestStreak", { count: footprint.bestStreak })}
							</span>
						)}
					</div>
				</div>
				<div className={styles.heatmapHeading}>
					<div className={styles.rangeControls}>
						<span>
							{isExpanded
								? t("footprint.pastYear")
								: t("footprint.recentWindow", {
										weeks: visibleWeeks.length,
										days: activeDayCount,
									})}
						</span>
						<button
							type="button"
							className={styles.toggle}
							aria-expanded={isExpanded}
							aria-controls={heatmapId}
							onClick={() => {
								setIsExpanded((current) => {
									const next = !current;
									onExpandedChange?.(next);
									return next;
								});
							}}
						>
							{isExpanded ? t("footprint.collapseYear") : t("footprint.expandYear")}
							<ChevronDown size={13} aria-hidden="true" />
						</button>
						{onOpenStats && (
							<button
								type="button"
								className={styles.statsLink}
								onClick={onOpenStats}
							>
								<span>{t("footprint.viewDetailedStats")}</span>
								<ArrowUpRight size={13} aria-hidden="true" />
							</button>
						)}
					</div>
					<section className={styles.legend} aria-labelledby={legendLabelId}>
						<span id={legendLabelId} className={styles.visuallyHidden}>
							{t("footprint.legendLabel")}
						</span>
						<span className={styles.legendInProgress}>
							<span
								className={cls(styles.cell, styles.inProgress)}
								aria-hidden="true"
							/>
							<span>{t("footprint.inProgressLabel")}</span>
						</span>
						<span className={styles.legendDivider} aria-hidden="true" />
						<span>{t("footprint.less")}</span>
						{[0, 1, 2, 3, 4].map((level) => (
							<span
								key={level}
								className={cls(styles.cell, HEAT_LEVEL_CLASSES[level])}
								aria-hidden="true"
							/>
						))}
						<span>{t("footprint.more")}</span>
					</section>
				</div>

				<div
					id={heatmapId}
					className={cls(styles.heatmapLayout, !isExpanded && styles.recentLayout)}
				>
					<div className={styles.weekdays} aria-hidden="true">
						<span>{t("footprint.mondayShort")}</span>
						<span />
						<span>{t("footprint.wednesdayShort")}</span>
						<span />
						<span>{t("footprint.fridayShort")}</span>
						<span />
						<span />
					</div>
					<div ref={scrollerRef} className={styles.scroller}>
						<div
							className={styles.heatmapContent}
							style={
								{
									"--fc-heatmap-weeks": visibleWeeks.length,
								} as React.CSSProperties
							}
						>
							<div className={styles.months} aria-hidden="true">
								{monthLabels.map((label, index) => (
									<span key={index}>{label}</span>
								))}
							</div>
							<span id={gridLabelId} className={styles.visuallyHidden}>
								{isExpanded
									? t("footprint.gridLabel")
									: t("footprint.recentGridLabel", {
											weeks: visibleWeeks.length,
										})}
							</span>
							<section className={styles.grid} aria-labelledby={gridLabelId}>
								{visibleWeeks.map((week, weekIndex) => (
									<div
										key={week.days[0]?.date ?? weekIndex}
										className={styles.week}
									>
										{week.days.map((day, dayIndex) => {
											const index = weekIndex * DAYS_PER_WEEK + dayIndex;
											const isActive = index === activeIndex;
											return (
												<button
													key={day.date}
													ref={(node) => {
														cellRefs.current[index] = node;
													}}
													type="button"
													tabIndex={isActive ? 0 : -1}
													disabled={day.future}
													data-heatmap-day={day.date}
													aria-pressed={isActive}
													aria-current={isActive ? "date" : undefined}
													className={cls(
														styles.cell,
														HEAT_LEVEL_CLASSES[day.level],
														day.hasActivity &&
															day.level === 0 &&
															styles.inProgress,
														isActive && styles.activeCell,
													)}
													aria-label={getDayAriaLabel(day, language, t)}
													onFocus={() => setActiveDate(day.date)}
													onMouseEnter={() =>
														!day.future && setActiveDate(day.date)
													}
													onClick={() => setActiveDate(day.date)}
													onKeyDown={(event) => {
														if (event.key === "ArrowLeft")
															moveFocus(index - DAYS_PER_WEEK);
														else if (event.key === "ArrowRight")
															moveFocus(index + DAYS_PER_WEEK);
														else if (event.key === "ArrowUp")
															moveFocus(index - 1);
														else if (event.key === "ArrowDown")
															moveFocus(index + 1);
														else return;
														event.preventDefault();
													}}
												/>
											);
										})}
									</div>
								))}
							</section>
						</div>
					</div>
				</div>

				{activeDay && (
					<DayDetails
						day={activeDay}
						canPrev={activeIndex > 0}
						canNext={activeIndex < todayIndex}
						onPrev={() => moveFocus(activeIndex - 1)}
						onNext={() => moveFocus(activeIndex + 1)}
					/>
				)}
			</div>
		</section>
	);
});

function DayDetails({
	day,
	canPrev,
	canNext,
	onPrev,
	onNext,
}: {
	day: LearningFootprintDay;
	canPrev: boolean;
	canNext: boolean;
	onPrev: () => void;
	onNext: () => void;
}) {
	const { t, language } = useFlashcardI18n();
	const date = formatActivityDate(day.date, language);
	const totalSeconds = Object.values(day.activity.seconds).reduce((sum, value) => sum + value, 0);
	const wordListSeconds = day.activity.seconds["word-list"];
	const modeParts = [
		{ label: t("footprint.studyAnswers"), value: day.activity.completedAnswers.study },
		{ label: t("footprint.practiceAnswers"), value: day.activity.completedAnswers.practice },
		{ label: t("footprint.spellingAnswers"), value: day.activity.completedAnswers.spelling },
		{ label: t("challenge.title"), value: day.activity.completedAnswers.challenge },
	]
		.filter((part) => part.value > 0)
		.map((part) => `${part.label} ${part.value}`);
	const completedSummary =
		modeParts.length > 0
			? `${t("footprint.completedTotal", { count: day.completedAnswerCount })} · ${modeParts.join(" · ")}`
			: t("footprint.completedTotal", { count: day.completedAnswerCount });
	return (
		<div className={styles.details} aria-live="polite">
			<span className={styles.dayStepper}>
				<button
					type="button"
					className={styles.dayStepBtn}
					disabled={!canPrev}
					aria-label={t("footprint.prevDay")}
					onClick={onPrev}
				>
					<ChevronLeft size={14} aria-hidden="true" />
				</button>
				<strong>{date}</strong>
				<button
					type="button"
					className={styles.dayStepBtn}
					disabled={!canNext}
					aria-label={t("footprint.nextDay")}
					onClick={onNext}
				>
					<ChevronRight size={14} aria-hidden="true" />
				</button>
			</span>
			<span>
				{day.completedAnswerCount > 0
					? completedSummary
					: day.hasActivity
						? t("footprint.activeNotCompleted")
						: t("footprint.noActivity")}
			</span>
			{day.hasActivity && (
				<>
					<span className="fc-meta__dot" aria-hidden="true" />
					<span>
						{wordListSeconds > 0
							? t("footprint.dayDuration", {
									duration: formatCompactDuration(language, totalSeconds),
									wordList: formatCompactDuration(language, wordListSeconds),
								})
							: t("footprint.dayDurationOnly", {
									duration: formatCompactDuration(language, totalSeconds),
								})}
					</span>
				</>
			)}
		</div>
	);
}

/**
 * Formatters are cached per language: the heatmap asks for one per cell on every
 * render, and constructing an `Intl.DateTimeFormat` is far more expensive than
 * formatting with an existing one. Date keys are calendar dates, so parse and
 * format in UTC to keep them independent of the host time zone.
 */
const ACTIVITY_DATE_FORMATTERS: Partial<Record<"zh" | "en", Intl.DateTimeFormat>> = {};
const MONTH_LABEL_FORMATTERS: Partial<Record<"zh" | "en", Intl.DateTimeFormat>> = {};

function getActivityDateFormatter(language: "zh" | "en"): Intl.DateTimeFormat {
	return (ACTIVITY_DATE_FORMATTERS[language] ??= new Intl.DateTimeFormat(
		language === "zh" ? "zh-CN" : "en-US",
		{ month: "short", day: "numeric", weekday: "short", timeZone: "UTC" },
	));
}

function getMonthLabelFormatter(language: "zh" | "en"): Intl.DateTimeFormat {
	return (MONTH_LABEL_FORMATTERS[language] ??= new Intl.DateTimeFormat(
		language === "zh" ? "zh-CN" : "en-US",
		{ month: "short", timeZone: "UTC" },
	));
}

function formatActivityDate(dateKey: string, language: "zh" | "en"): string {
	return getActivityDateFormatter(language).format(new Date(`${dateKey}T00:00:00Z`));
}

function getDayAriaLabel(
	day: LearningFootprintDay,
	language: "zh" | "en",
	t: ReturnType<typeof useFlashcardI18n>["t"],
): string {
	return t("footprint.dayLabel", {
		date: formatActivityDate(day.date, language),
		count: day.completedAnswerCount,
	});
}

export function calculateHeatmapMonthLabels(
	weeks: readonly LearningFootprintWeek[],
	language: "zh" | "en",
): string[] {
	const first01WeekIndex = weeks.findIndex((w) =>
		w.days.some((d) => d.date.slice(8, 10) === "01"),
	);

	let lastMonthKey = "";
	let lastWeekWithLabel = -99;

	return weeks.map((week, weekIndex) => {
		const dayWithFirst = week.days.find((day) => day.date.slice(8, 10) === "01");
		let anchorDay = dayWithFirst;
		if (!anchorDay && weekIndex === 0 && first01WeekIndex >= 2) {
			anchorDay = week.days[0];
		}

		if (!anchorDay) return "";

		const monthKey = anchorDay.date.slice(0, 7);
		if (monthKey === lastMonthKey || weekIndex - lastWeekWithLabel < 2 || weekIndex >= 52) {
			return "";
		}

		lastMonthKey = monthKey;
		lastWeekWithLabel = weekIndex;

		const date = new Date(`${anchorDay.date}T00:00:00Z`);
		return getMonthLabelFormatter(language).format(date);
	});
}
