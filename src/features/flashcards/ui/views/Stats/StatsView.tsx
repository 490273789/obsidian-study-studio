import React, { useMemo } from "react";
import {
	BookOpen,
	Calendar,
	CalendarDays,
	ChartNoAxesColumn,
	Clock3,
	GraduationCap,
	Keyboard,
	Layers,
	Sparkles,
	Sprout,
	Target,
	Trophy,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cls } from "../../../../../core/shared/classNames";
import type { Language, StudyHistoryEntry } from "../../../../../core/shared/types";
import { FlashcardHeader } from "../../../../../core/ui/primitives/Header";
import { StatCards } from "../../../../../core/ui/primitives/StatCards";
import { summarizeStudyHistory } from "../../../domain/history/studyHistory";
import { useFlashcardI18n } from "../../../strings/context";
import { formatCompactDuration, type TranslationKey } from "../../../strings/index";
import styles from "./Stats.module.scss";

interface ModePresentation {
	readonly icon: LucideIcon;
	readonly styleClass: string;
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
	study: { icon: GraduationCap, styleClass: styles.modeStudy, labelKey: "stats.modeStudy" },
	practice: { icon: Target, styleClass: styles.modePractice, labelKey: "stats.modePractice" },
	spelling: { icon: Keyboard, styleClass: styles.modeSpelling, labelKey: "stats.modeSpelling" },
	challenge: { icon: Trophy, styleClass: styles.modeChallenge, labelKey: "challenge.title" },
	"word-list": { icon: BookOpen, styleClass: styles.modeList, labelKey: "stats.modeList" },
};

const WEEKDAY_FORMATTERS: Record<Language, Intl.DateTimeFormat> = {
	zh: new Intl.DateTimeFormat("zh-CN", { weekday: "short" }),
	en: new Intl.DateTimeFormat("en-US", { weekday: "short" }),
};

interface StatsViewProps {
	history: ReadonlyArray<StudyHistoryEntry>;
	onBack: () => void;
}

function formatWeekday(dateStr: string, language: Language): string {
	const formatter = WEEKDAY_FORMATTERS[language] ?? WEEKDAY_FORMATTERS.en;
	return formatter.format(new Date(`${dateStr}T00:00:00`));
}

function formatSessionTime(timestamp: number, language: Language): string {
	if (!timestamp || isNaN(timestamp)) return "";
	const date = new Date(timestamp);
	return date.toLocaleTimeString(language === "zh" ? "zh-CN" : "en-US", {
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
}

export const StatsView = React.memo(function StatsView({ history, onBack }: StatsViewProps) {
	const { t, language } = useFlashcardI18n();
	const { dayGroups, totals } = useMemo(() => summarizeStudyHistory(history), [history]);
	const totalDurationLabel = useMemo(
		() => formatCompactDuration(language, totals.duration),
		[language, totals.duration],
	);

	const statCardItems = useMemo(
		() => [
			{
				key: "duration",
				icon: Clock3,
				value: totalDurationLabel,
				label: t("stats.totalDuration"),
				tone: "purple" as const,
			},
			{
				key: "cards",
				icon: Layers,
				value: totals.cards,
				label: t("stats.totalCards"),
				tone: "green" as const,
			},
			{
				key: "days",
				icon: CalendarDays,
				value: `${dayGroups.length}`,
				label: t("stats.totalDays"),
				tone: "blue" as const,
			},
			{
				key: "records",
				icon: Sparkles,
				value: `${history.length}`,
				label: t("stats.totalSessions"),
				tone: "orange" as const,
			},
		],
		[dayGroups.length, history.length, t, totalDurationLabel, totals.cards],
	);

	return (
		<div className="fc-page fc-page--fill">
			<FlashcardHeader icon={ChartNoAxesColumn} title={t("stats.title")} onBack={onBack} />

			<div className={cls("fc-page__body", styles.body)}>
				{/* Top Stats Overview */}
				<section className={styles.summarySection}>
					<StatCards items={statCardItems} columns={4} />
				</section>

				{/* Timeline / Days List */}
				{dayGroups.length === 0 ? (
					<div className={styles.emptyState}>
						<div className={styles.emptyIcon}>
							<Sprout size={32} />
						</div>
						<h3 className={styles.emptyTitle}>{t("stats.noRecords")}</h3>
						<p className={styles.emptyHint}>{t("stats.noRecordsHint")}</p>
					</div>
				) : (
					<div className={styles.timelineSection}>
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
								const dateText = t("stats.monthDay", { month, day });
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
									<section key={date} className={styles.dayCard}>
										<header className={styles.dayHeader}>
											<div className={styles.dayDateGroup}>
												<Calendar
													size={14}
													className={styles.dayCalendarIcon}
													aria-hidden="true"
												/>
												<span className={styles.dayDateText}>
													{dateText}
												</span>
												<span
													className={cls(
														styles.dayTag,
														isToday && styles.isToday,
													)}
												>
													{tag}
												</span>
											</div>
											<div className={cls("fc-meta", styles.dayMeta)}>
												<span className="fc-meta__text">
													{t("stats.records", {
														count: entries.length,
													})}
												</span>
												<span className="fc-meta__dot" aria-hidden="true" />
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
															{t("stats.cards", {
																count: totalCards,
															})}
														</span>
													</>
												)}
											</div>
										</header>

										<div className={styles.sessionList}>
											{entries.map((entry) => {
												const modePresentation =
													MODE_PRESENTATION[entry.mode] ??
													MODE_PRESENTATION.study;
												const ModeIcon = modePresentation.icon;
												const modeLabel = t(modePresentation.labelKey);
												const deckTitle =
													entry.mode === "challenge"
														? t("challenge.title")
														: entry.deckName;
												const sessionTime = formatSessionTime(
													entry.timestamp,
													language,
												);

												return (
													<div
														key={`${entry.timestamp}-${entry.deckId}-${entry.mode}`}
														className={styles.sessionItem}
													>
														<div className={styles.sessionMain}>
															<span
																className={cls(
																	styles.modeBadge,
																	modePresentation.styleClass,
																)}
															>
																<ModeIcon
																	size={12}
																	aria-hidden="true"
																/>
																<span>{modeLabel}</span>
															</span>
															<div className={styles.sessionInfo}>
																<span
																	className={styles.sessionDeck}
																	title={deckTitle}
																>
																	{deckTitle}
																</span>
																{sessionTime && (
																	<span
																		className={
																			styles.sessionTime
																		}
																	>
																		{sessionTime}
																	</span>
																)}
															</div>
														</div>

														<div className={styles.sessionRight}>
															{entry.cardCount > 0 && (
																<span
																	className={styles.sessionCards}
																>
																	<Layers
																		size={12}
																		aria-hidden="true"
																	/>
																	<span>
																		{t("stats.cards", {
																			count: entry.cardCount,
																		})}
																	</span>
																</span>
															)}
															<span
																className={styles.sessionDuration}
															>
																<Clock3
																	size={12}
																	aria-hidden="true"
																/>
																<span>
																	{formatCompactDuration(
																		language,
																		entry.duration,
																	)}
																</span>
															</span>
														</div>
													</div>
												);
											})}
										</div>
									</section>
								);
							},
						)}
					</div>
				)}
			</div>
		</div>
	);
});
