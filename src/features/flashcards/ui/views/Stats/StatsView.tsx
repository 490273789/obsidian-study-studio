import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
	ArrowUpRight,
	BookOpen,
	Calendar,
	ChartNoAxesColumn,
	GraduationCap,
	Keyboard,
	Sprout,
	Target,
	Trophy,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cls } from "../../../../../core/shared/classNames";
import type { Language, StudyHistoryEntry } from "../../../../../core/shared/types";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { FlashcardHeader } from "../../../../../core/ui/primitives/Header";
import type { DeckHomeDeckSnapshot, DeckHomeDestination } from "../../../domain/decks/deckHome";
import type { LearningFootprintSnapshot } from "../../../domain/history/dailyLearningActivity";
import {
	isValidLocalDateKey,
	MAX_STUDY_HISTORY_DAYS,
	summarizeStudyHistory,
	summarizeStudyModes,
} from "../../../domain/history/studyHistory";
import { useFlashcardI18n } from "../../../strings/context";
import { formatCompactDuration, type TranslationKey } from "../../../strings/index";
import { acceptsShortcutKey } from "../../shortcutSurface";
import { LearningFootprint } from "../Home/LearningFootprint";
import styles from "./Stats.module.scss";

interface ModePresentation {
	readonly icon: LucideIcon;
	readonly badgeClass: string;
	readonly segmentClass: string;
	readonly labelKey: Extract<
		TranslationKey,
		| "stats.modeStudy"
		| "stats.modePractice"
		| "stats.modeSpelling"
		| "challenge.title"
		| "stats.modeList"
	>;
}

const MODE_PRESENTATION: Record<StudyHistoryEntry["mode"], ModePresentation> = {
	study: {
		icon: GraduationCap,
		badgeClass: styles.modeStudy,
		segmentClass: styles.segmentStudy,
		labelKey: "stats.modeStudy",
	},
	practice: {
		icon: Target,
		badgeClass: styles.modePractice,
		segmentClass: styles.segmentPractice,
		labelKey: "stats.modePractice",
	},
	spelling: {
		icon: Keyboard,
		badgeClass: styles.modeSpelling,
		segmentClass: styles.segmentSpelling,
		labelKey: "stats.modeSpelling",
	},
	challenge: {
		icon: Trophy,
		badgeClass: styles.modeChallenge,
		segmentClass: styles.segmentChallenge,
		labelKey: "challenge.title",
	},
	"word-list": {
		icon: BookOpen,
		badgeClass: styles.modeList,
		segmentClass: styles.segmentList,
		labelKey: "stats.modeList",
	},
};

const WEEKDAY_FORMATTERS: Record<Language, Intl.DateTimeFormat> = {
	zh: new Intl.DateTimeFormat("zh-CN", { weekday: "short", timeZone: "UTC" }),
	en: new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }),
};

const TIME_FORMATTERS: Record<Language, Intl.DateTimeFormat> = {
	zh: new Intl.DateTimeFormat("zh-CN", {
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}),
	en: new Intl.DateTimeFormat("en-US", {
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}),
};

type ModeFilter = "all" | StudyHistoryEntry["mode"];

export interface StatsViewProps {
	history: ReadonlyArray<StudyHistoryEntry>;
	footprint?: LearningFootprintSnapshot;
	evaluatedAt?: number;
	decks?: ReadonlyArray<Pick<DeckHomeDeckSnapshot, "id" | "name">>;
	onOpenDeck?: (destination: DeckHomeDestination, deckId: string) => void;
	onBack: () => void;
}

function formatWeekday(dateStr: string, language: Language): string {
	if (!isValidLocalDateKey(dateStr)) return "";
	const parsed = new Date(`${dateStr}T00:00:00Z`);
	if (Number.isNaN(parsed.getTime())) return "";
	const formatter = WEEKDAY_FORMATTERS[language] ?? WEEKDAY_FORMATTERS.en;
	return formatter.format(parsed);
}

function formatSessionTime(timestamp: number, language: Language): string {
	if (!Number.isFinite(timestamp)) return "";
	const date = new Date(timestamp);
	if (Number.isNaN(date.getTime())) return "";
	const formatter = TIME_FORMATTERS[language] ?? TIME_FORMATTERS.en;
	return formatter.format(date);
}

function formatIsoTimestamp(timestamp: number): string | undefined {
	if (!Number.isFinite(timestamp)) return undefined;
	const date = new Date(timestamp);
	return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function stripLeadingZero(part: string): string {
	const numeric = Number(part);
	return Number.isFinite(numeric) && numeric > 0 ? String(numeric) : part;
}

function destinationForEntry(mode: StudyHistoryEntry["mode"]): DeckHomeDestination | null {
	if (mode === "study") return "study";
	if (mode === "practice") return "practice";
	if (mode === "spelling") return "spelling";
	if (mode === "word-list") return "word-list";
	return null;
}

function hasFootprintActivity(footprint?: LearningFootprintSnapshot): boolean {
	if (!footprint) return false;
	return (
		footprint.todayTotalSeconds > 0 ||
		footprint.currentStreak > 0 ||
		footprint.bestStreak > 0 ||
		footprint.weeks.some((week) => week.days.some((day) => day.hasActivity))
	);
}

function formatPluralCount(
	count: number,
	oneKey: TranslationKey,
	otherKey: TranslationKey,
	t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): string {
	return count === 1 ? t(oneKey) : t(otherKey, { count });
}

export const StatsView = React.memo(function StatsView({
	history,
	footprint,
	evaluatedAt,
	decks,
	onOpenDeck,
	onBack,
}: StatsViewProps) {
	const { t, language } = useFlashcardI18n();
	const rootRef = useRef<HTMLDivElement>(null);
	const baseId = useId();
	const overviewHeadingId = `${baseId}-overview`;
	const timelineHeadingId = `${baseId}-timeline`;
	const [modeFilter, setModeFilter] = useState<ModeFilter>("all");

	useEffect(() => {
		const root = rootRef.current;
		const ownerDocument = root?.ownerDocument;
		if (!root || !ownerDocument) return;
		if (root.isConnected && ownerDocument.activeElement === ownerDocument.body) {
			root.focus({ preventScroll: true });
		}
		const handleKeyDown = (event: KeyboardEvent) => {
			if (!acceptsShortcutKey(event, root)) return;
			if (event.code === "Escape") {
				event.preventDefault();
				onBack();
			}
		};
		ownerDocument.addEventListener("keydown", handleKeyDown);
		return () => ownerDocument.removeEventListener("keydown", handleKeyDown);
	}, [onBack]);

	const now = useMemo(
		() =>
			evaluatedAt !== undefined && Number.isFinite(evaluatedAt)
				? new Date(evaluatedAt)
				: undefined,
		[evaluatedAt],
	);
	const { dayGroups: allDayGroups, totals } = useMemo(
		() => summarizeStudyHistory(history, now),
		[history, now],
	);
	const modeSummaries = useMemo(() => summarizeStudyModes(history), [history]);
	const availableDeckIds = useMemo(() => new Set((decks ?? []).map((deck) => deck.id)), [decks]);

	const effectiveFilter: ModeFilter =
		modeFilter !== "all" && modeSummaries.some((item) => item.mode === modeFilter)
			? modeFilter
			: "all";

	const filteredHistory = useMemo(
		() =>
			effectiveFilter === "all"
				? history
				: history.filter((entry) => entry.mode === effectiveFilter),
		[effectiveFilter, history],
	);
	const { dayGroups } = useMemo(
		() => summarizeStudyHistory(filteredHistory, now),
		[filteredHistory, now],
	);

	const totalSessions = useMemo(
		() => modeSummaries.reduce((sum, item) => sum + item.sessions, 0),
		[modeSummaries],
	);
	const wordListSessions = useMemo(
		() => modeSummaries.find((item) => item.mode === "word-list")?.sessions ?? 0,
		[modeSummaries],
	);
	const totalDurationLabel = useMemo(
		() => formatCompactDuration(language, totals.duration),
		[language, totals.duration],
	);

	const footprintActive = hasFootprintActivity(footprint);
	const isCompletelyEmpty = allDayGroups.length === 0 && !footprintActive;

	const showStreakAsHero = Boolean(footprint && footprint.currentStreak > 0);
	const todayAnswers = footprint
		? footprint.today.answers.study +
			footprint.today.answers.practice +
			footprint.today.answers.spelling +
			footprint.today.answers.challenge
		: 0;
	const windowScopeText = t("stats.windowScope", { days: MAX_STUDY_HISTORY_DAYS });

	const secondaryMetrics = useMemo(() => {
		const items: Array<{ key: string; label: string; value: string }> = [];
		if (showStreakAsHero) {
			items.push({
				key: "duration",
				label: t("stats.totalDuration"),
				value: totalDurationLabel,
			});
		}
		items.push(
			{
				key: "cards",
				label: t("stats.totalCards"),
				value: String(totals.cards),
			},
			{
				key: "days",
				label: t("stats.totalDays"),
				value: String(allDayGroups.length),
			},
			{
				key: "records",
				label: t("stats.totalSessions"),
				value: String(totalSessions),
			},
		);
		if (footprint && footprint.bestStreak > 0) {
			items.push({
				key: "bestStreak",
				label: t("stats.bestStreak"),
				value: formatPluralCount(
					footprint.bestStreak,
					"stats.streakDayOne",
					"stats.streakDays",
					t,
				),
			});
		}
		return items;
	}, [
		allDayGroups.length,
		footprint,
		showStreakAsHero,
		t,
		totalDurationLabel,
		totalSessions,
		totals.cards,
	]);

	const modeTotalWeight = useMemo(() => {
		const durationTotal = modeSummaries.reduce((sum, item) => sum + item.duration, 0);
		return durationTotal > 0
			? { kind: "duration" as const, total: durationTotal }
			: { kind: "sessions" as const, total: totalSessions };
	}, [modeSummaries, totalSessions]);

	return (
		<div ref={rootRef} tabIndex={-1} className={cls("fc-page fc-page--fill", styles.page)}>
			<FlashcardHeader
				icon={ChartNoAxesColumn}
				title={t("stats.title")}
				backVariant="back"
				onBack={onBack}
			/>

			<div className={cls("fc-page__body", styles.body)}>
				{isCompletelyEmpty ? (
					<section className={styles.emptyState} aria-label={t("stats.noRecords")}>
						<div className={styles.emptyIcon} aria-hidden="true">
							<Sprout size={32} aria-hidden="true" />
						</div>
						<h2 className={styles.emptyTitle}>{t("stats.noRecords")}</h2>
						<p className={styles.emptyHint}>{t("stats.noRecordsHint")}</p>
						<FlashcardButton
							variant="primary"
							size="md"
							onClick={onBack}
							className={styles.emptyAction}
						>
							{t("stats.startStudying")}
						</FlashcardButton>
					</section>
				) : (
					<>
						<section className={styles.overview} aria-labelledby={overviewHeadingId}>
							<div className={styles.overviewTop}>
								<div className={styles.heroBlock}>
									<h2 id={overviewHeadingId} className={styles.heroLabel}>
										{showStreakAsHero
											? t("stats.currentStreak")
											: t("stats.totalDuration")}
									</h2>
									<div className={styles.heroValue}>
										{showStreakAsHero && footprint
											? formatPluralCount(
													footprint.currentStreak,
													"stats.streakDayOne",
													"stats.streakDays",
													t,
												)
											: totalDurationLabel}
									</div>
									{footprint &&
										(footprint.todayTotalSeconds > 0 || todayAnswers > 0) && (
											<p className={styles.heroSubtext}>
												{todayAnswers > 0
													? `${t("stats.todayAnswers", { count: todayAnswers })} · ${formatCompactDuration(language, footprint.todayTotalSeconds)}`
													: `${t("stats.todayActivity")} ${formatCompactDuration(language, footprint.todayTotalSeconds)}`}
											</p>
										)}
								</div>

								<div className={styles.metricsWrap}>
									<dl className={styles.metricsList}>
										{secondaryMetrics.map((metric) => (
											<div key={metric.key} className={styles.metricItem}>
												<dt className={styles.metricLabel}>
													{metric.label}
												</dt>
												<dd className={styles.metricValue}>
													{metric.value}
												</dd>
											</div>
										))}
									</dl>
									<p className={styles.scopeNote}>
										<span>
											{t("stats.windowHint", {
												days: MAX_STUDY_HISTORY_DAYS,
											})}
										</span>
										{wordListSessions > 0 && (
											<>
												<span className="fc-meta__dot" aria-hidden="true" />
												<span>
													{t("stats.wordListVisits", {
														count: wordListSessions,
													})}
												</span>
											</>
										)}
									</p>
								</div>
							</div>

							{modeSummaries.length > 0 && modeTotalWeight.total > 0 && (
								<div
									className={styles.modeBreakdown}
									aria-label={t("stats.modeBreakdown")}
								>
									<div className={styles.modeBar} aria-hidden="true">
										{modeSummaries.map((item) => {
											const presentation =
												MODE_PRESENTATION[item.mode] ??
												MODE_PRESENTATION.study;
											const weight =
												modeTotalWeight.kind === "duration"
													? item.duration
													: item.sessions;
											if (weight <= 0) return null;
											const percent = Math.max(
												3,
												(weight / modeTotalWeight.total) * 100,
											);
											return (
												<span
													key={item.mode}
													className={cls(
														styles.modeBarSegment,
														presentation.segmentClass,
													)}
													style={{ flexGrow: percent }}
												/>
											);
										})}
									</div>
									<ul className={styles.modeLegend}>
										{modeSummaries.map((item) => {
											const presentation =
												MODE_PRESENTATION[item.mode] ??
												MODE_PRESENTATION.study;
											return (
												<li
													key={item.mode}
													className={styles.modeLegendItem}
												>
													<span
														className={cls(
															styles.modeLegendDot,
															presentation.segmentClass,
														)}
														aria-hidden="true"
													/>
													<span className={styles.modeLegendLabel}>
														{t(presentation.labelKey)}
													</span>
													<span className={styles.modeLegendValue}>
														{item.duration > 0
															? formatCompactDuration(
																	language,
																	item.duration,
																)
															: formatPluralCount(
																	item.sessions,
																	"stats.recordOne",
																	"stats.records",
																	t,
																)}
													</span>
												</li>
											);
										})}
									</ul>
								</div>
							)}
						</section>

						{footprint && (
							<LearningFootprint
								footprint={footprint}
								initialOpen={true}
								className={styles.footprint}
							/>
						)}

						<section
							className={styles.timelineSection}
							aria-labelledby={timelineHeadingId}
						>
							<div className={styles.timelineHeader}>
								<div className={styles.timelineHeadingGroup}>
									<h2 id={timelineHeadingId} className={styles.timelineTitle}>
										{t("stats.timelineTitle")}
									</h2>
									<span className={styles.scopePill}>{windowScopeText}</span>
								</div>

								{(modeSummaries.length > 1 || effectiveFilter !== "all") && (
									<fieldset className={styles.filterGroup}>
										<legend className={styles.visuallyHidden}>
											{t("stats.filterLabel")}
										</legend>
										<button
											type="button"
											className={cls(
												styles.filterChip,
												effectiveFilter === "all" && styles.isActive,
											)}
											aria-pressed={effectiveFilter === "all"}
											onClick={() => setModeFilter("all")}
										>
											{t("stats.filterAll")}
										</button>
										{modeSummaries.map((item) => {
											const presentation =
												MODE_PRESENTATION[item.mode] ??
												MODE_PRESENTATION.study;
											const isActive = effectiveFilter === item.mode;
											return (
												<button
													key={item.mode}
													type="button"
													className={cls(
														styles.filterChip,
														isActive && styles.isActive,
													)}
													aria-pressed={isActive}
													onClick={() => setModeFilter(item.mode)}
												>
													{t(presentation.labelKey)}
												</button>
											);
										})}
									</fieldset>
								)}
							</div>

							{dayGroups.length === 0 ? (
								<div className={styles.timelineEmpty}>
									<p>{t("stats.filterEmpty")}</p>
									{effectiveFilter !== "all" ? (
										<FlashcardButton
											variant="secondary"
											size="sm"
											onClick={() => setModeFilter("all")}
										>
											{t("stats.resetFilter")}
										</FlashcardButton>
									) : (
										<FlashcardButton
											variant="secondary"
											size="sm"
											onClick={onBack}
										>
											{t("stats.startStudying")}
										</FlashcardButton>
									)}
								</div>
							) : (
								<div className={styles.dayList}>
									{dayGroups.map(
										({
											date,
											month,
											day,
											relativeDay,
											entries,
											totalDuration,
											totalCards,
										}) => {
											const dayHeadingId = `${baseId}-day-${date}`;
											const dateText = t("stats.monthDay", {
												month: stripLeadingZero(month),
												day: stripLeadingZero(day),
											});
											const isToday = relativeDay === "today";
											const tag =
												relativeDay === "today"
													? t("stats.today")
													: relativeDay === "yesterday"
														? t("stats.yesterday")
														: formatWeekday(date, language);
											const dayDurationLabel = formatCompactDuration(
												language,
												totalDuration,
											);

											return (
												<section
													key={date}
													className={styles.dayCard}
													aria-labelledby={dayHeadingId}
												>
													<header className={styles.dayHeader}>
														<h3
															id={dayHeadingId}
															className={styles.dayDateGroup}
														>
															<Calendar
																size={14}
																className={styles.dayCalendarIcon}
																aria-hidden="true"
															/>
															<time
																dateTime={date}
																className={styles.dayDateText}
															>
																{dateText}
															</time>
															{tag && (
																<span
																	className={cls(
																		styles.dayTag,
																		isToday && styles.isToday,
																	)}
																>
																	{tag}
																</span>
															)}
														</h3>
														<div
															className={cls(
																"fc-meta",
																styles.dayMeta,
															)}
														>
															<span className="fc-meta__text">
																{formatPluralCount(
																	entries.length,
																	"stats.recordOne",
																	"stats.records",
																	t,
																)}
															</span>
															<span
																className="fc-meta__dot"
																aria-hidden="true"
															/>
															<span className="fc-meta__text">
																{dayDurationLabel}
															</span>
															{totalCards > 0 && (
																<>
																	<span
																		className="fc-meta__dot"
																		aria-hidden="true"
																	/>
																	<span className="fc-meta__text">
																		{formatPluralCount(
																			totalCards,
																			"stats.cardOne",
																			"stats.cards",
																			t,
																		)}
																	</span>
																</>
															)}
														</div>
													</header>

													<ul className={styles.sessionList}>
														{entries.map((entry, index) => {
															const modePresentation =
																MODE_PRESENTATION[entry.mode] ??
																MODE_PRESENTATION.study;
															const ModeIcon = modePresentation.icon;
															const modeLabel = t(
																modePresentation.labelKey,
															);
															const deckTitle =
																entry.mode === "challenge"
																	? t("challenge.title")
																	: entry.deckName;
															const sessionTime = formatSessionTime(
																entry.timestamp,
																language,
															);
															const isoTime = formatIsoTimestamp(
																entry.timestamp,
															);
															const destination = destinationForEntry(
																entry.mode,
															);
															const canOpenDeck = Boolean(
																onOpenDeck &&
																destination &&
																availableDeckIds.has(entry.deckId),
															);

															return (
																<li
																	key={`${entry.timestamp}-${entry.deckId}-${entry.mode}-${index}`}
																	className={styles.sessionItem}
																>
																	<span
																		className={cls(
																			styles.modeBadge,
																			modePresentation.badgeClass,
																		)}
																	>
																		<ModeIcon
																			size={12}
																			aria-hidden="true"
																		/>
																		<span>{modeLabel}</span>
																	</span>

																	<div
																		className={
																			styles.sessionInfo
																		}
																	>
																		{canOpenDeck &&
																		destination ? (
																			<button
																				type="button"
																				className={
																					styles.sessionDeckLink
																				}
																				aria-label={t(
																					"stats.openDeck",
																					{
																						name: deckTitle,
																					},
																				)}
																				onClick={() =>
																					onOpenDeck?.(
																						destination,
																						entry.deckId,
																					)
																				}
																			>
																				<span>
																					{deckTitle}
																				</span>
																				<ArrowUpRight
																					size={13}
																					aria-hidden="true"
																				/>
																			</button>
																		) : (
																			<span
																				className={
																					styles.sessionDeck
																				}
																			>
																				{deckTitle}
																			</span>
																		)}
																		{sessionTime && (
																			<time
																				dateTime={isoTime}
																				className={
																					styles.sessionTime
																				}
																			>
																				{sessionTime}
																			</time>
																		)}
																	</div>

																	<div
																		className={
																			styles.sessionRight
																		}
																	>
																		<span
																			className={
																				styles.sessionCards
																			}
																		>
																			{entry.cardCount > 0
																				? formatPluralCount(
																						entry.cardCount,
																						"stats.cardShortOne",
																						"stats.cardShort",
																						t,
																					)
																				: ""}
																		</span>
																		<span
																			className={
																				styles.sessionDuration
																			}
																		>
																			{formatCompactDuration(
																				language,
																				Math.max(
																					0,
																					Number.isFinite(
																						entry.duration,
																					)
																						? entry.duration
																						: 0,
																				),
																			)}
																		</span>
																	</div>
																</li>
															);
														})}
													</ul>
												</section>
											);
										},
									)}
								</div>
							)}
						</section>
					</>
				)}
			</div>
		</div>
	);
});
