import React, { useMemo } from "react";
import {
	AlertTriangle,
	ChevronRight,
	FileText,
	History,
	LoaderCircle,
	RefreshCw,
	RotateCcw,
	Trash2,
} from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import { FlashcardButton } from "../../../core/ui/primitives/Button";
import { FlashcardSelect } from "../../../core/ui/primitives/Select";
import { formatLocalDateTime } from "../domain/markdownLog";
import type { SentencePracticeHistorySnapshot } from "../domain/runtime";
import {
	computeRecordScoreTotals,
	DIFFICULTY_LEVEL_VALUES,
	type SentenceDifficulty,
	type SentencePracticeFailure,
	type SentencePracticeMode,
} from "../domain/types";
import type { SentencePracticeStrings } from "../strings/sentencePractice";
import styles from "./SentencePractice.module.scss";

export interface HistoryPanelProps {
	readonly history: SentencePracticeHistorySnapshot;
	readonly strings: SentencePracticeStrings;
	readonly formatFailure: (failure: SentencePracticeFailure) => string;
	readonly onRefresh: () => void;
	readonly onOpenLogFile: () => void;
	readonly onChangeFilter: (filter: {
		readonly mode?: "all" | SentencePracticeMode;
		readonly difficulty?: "all" | SentenceDifficulty;
	}) => void;
	readonly onSelectRecord: (recordId: string) => void;
	readonly onRequestDelete: (recordId: string) => void;
}

function scoreTone(score: number): "high" | "mid" | "low" {
	if (score >= 8.5) return "high";
	if (score >= 6) return "mid";
	return "low";
}

export const HistoryPanel: React.FC<HistoryPanelProps> = ({
	history,
	strings,
	formatFailure,
	onRefresh,
	onOpenLogFile,
	onChangeFilter,
	onSelectRecord,
	onRequestDelete,
}) => {
	const hasActiveFilters = history.filterMode !== "all" || history.filterDifficulty !== "all";

	const filteredRecords = useMemo(() => {
		return history.records.filter((record) => {
			if (history.filterMode !== "all" && record.mode !== history.filterMode) {
				return false;
			}
			if (
				history.filterDifficulty !== "all" &&
				record.difficulty !== history.filterDifficulty
			) {
				return false;
			}
			return true;
		});
	}, [history.records, history.filterMode, history.filterDifficulty]);

	const countText =
		history.records.length > 0 && hasActiveFilters
			? strings.history.filteredCount(filteredRecords.length, history.records.length)
			: String(history.records.length);

	return (
		<section className={styles.historySection} aria-label={strings.history.sectionTitle}>
			<header className={styles.historyHeader}>
				<div className={styles.historyHeaderLead}>
					<History size={15} className={styles.historyHeaderIcon} aria-hidden="true" />
					<h2 className={styles.historyHeading}>{strings.history.sectionTitle}</h2>
					{history.status === "ready" && (
						<span className={styles.historyCount}>{countText}</span>
					)}
					<button
						type="button"
						className={styles.historyPathBtn}
						onClick={onOpenLogFile}
						title={`${strings.history.openNote}: ${history.path}`}
					>
						<FileText size={13} aria-hidden="true" />
						<span className={styles.historyPathText}>{history.path}</span>
					</button>
				</div>

				<div className={styles.historyHeaderControls}>
					{history.records.length > 0 && (
						<>
							<FlashcardSelect
								wrapperClassName={styles.filterSelect}
								aria-label={strings.history.filterModeAll}
								value={history.filterMode}
								onChange={(e) =>
									onChangeFilter({
										mode: e.target.value as "all" | SentencePracticeMode,
									})
								}
							>
								<option value="all">{strings.history.filterModeAll}</option>
								<option value="free">{strings.modes.free}</option>
								<option value="words">{strings.modes.words}</option>
							</FlashcardSelect>

							<FlashcardSelect
								wrapperClassName={styles.filterSelect}
								aria-label={strings.history.filterDifficultyAll}
								value={String(history.filterDifficulty)}
								onChange={(e) => {
									const val = e.target.value;
									onChangeFilter({
										difficulty:
											val === "all"
												? "all"
												: (Number(val) as SentenceDifficulty),
									});
								}}
							>
								<option value="all">{strings.history.filterDifficultyAll}</option>
								{DIFFICULTY_LEVEL_VALUES.map((level) => (
									<option key={level} value={String(level)}>
										{strings.difficulties[level].title}
									</option>
								))}
							</FlashcardSelect>

							{hasActiveFilters && (
								<FlashcardButton
									variant="ghost"
									size="sm"
									icon={RotateCcw}
									onClick={() =>
										onChangeFilter({ mode: "all", difficulty: "all" })
									}
								>
									{strings.history.resetFilters}
								</FlashcardButton>
							)}
						</>
					)}

					<FlashcardButton
						preset="icon"
						size="sm"
						icon={RefreshCw}
						iconClassName={history.status === "loading" ? styles.spin : undefined}
						disabled={history.status === "loading"}
						onClick={onRefresh}
						title={strings.history.refresh}
						aria-label={strings.history.refresh}
					/>
				</div>
			</header>

			{history.malformedCount > 0 && (
				<output className={styles.warningBanner}>
					<AlertTriangle size={15} aria-hidden="true" />
					<span>{strings.history.malformedWarning(history.malformedCount)}</span>
				</output>
			)}

			{history.error && (
				<div className={styles.errorBanner} role="alert">
					<div className={styles.errorBannerBody}>
						<AlertTriangle size={16} aria-hidden="true" />
						<span>{formatFailure(history.error)}</span>
					</div>
				</div>
			)}

			<div className={styles.historyScroll}>
				{history.status === "loading" && history.records.length === 0 && (
					<div className={cls("fc-panel", styles.emptyPanel)}>
						<LoaderCircle size={18} className={styles.spin} aria-hidden="true" />
						<span>{strings.history.loading}</span>
					</div>
				)}

				{history.status === "ready" && history.records.length === 0 && (
					<div className={cls("fc-panel", styles.emptyPanel)}>
						<p>
							{history.fileExists
								? strings.history.emptyNoRecords
								: strings.history.emptyNoFile}
						</p>
					</div>
				)}

				{history.records.length > 0 && filteredRecords.length === 0 && (
					<div className={cls("fc-panel", styles.emptyPanel)}>
						<p>{strings.history.emptyFiltered}</p>
						{hasActiveFilters && (
							<FlashcardButton
								variant="secondary"
								size="sm"
								icon={RotateCcw}
								onClick={() => onChangeFilter({ mode: "all", difficulty: "all" })}
							>
								{strings.history.resetFilters}
							</FlashcardButton>
						)}
					</div>
				)}

				{filteredRecords.length > 0 && (
					<div className={cls("fc-panel", styles.historyListSurface)}>
						<ul className={styles.historyList}>
							{filteredRecords.map((record) => {
								const deleting = history.deletingRecordId === record.id;
								const { totalScore, maxScore } = computeRecordScoreTotals(record);
								const rowTitle =
									record.mode === "words"
										? record.targetWords.join(", ")
										: record.topic ||
											record.items[0]?.promptZh ||
											strings.history.untitledFree;
								const tone = scoreTone(record.averageScore);
								const ratioPercent = Math.max(
									0,
									Math.min(100, Math.round((record.averageScore / 10) * 100)),
								);

								return (
									<li key={record.id} className={styles.historyRow}>
										<button
											type="button"
											className={styles.historyRowMain}
											onClick={() => onSelectRecord(record.id)}
											aria-label={`${rowTitle} (${record.averageScore.toFixed(1)}/10)`}
										>
											<div className={styles.historyRowInfo}>
												<span className={styles.historyRowTitle}>
													{rowTitle}
												</span>
												<div
													className={cls(
														"fc-meta",
														styles.historyRowMeta,
													)}
												>
													<span className="fc-meta__text">
														{formatLocalDateTime(record.createdAt)}
													</span>
													<span
														className="fc-meta__dot"
														aria-hidden="true"
													/>
													<span className="fc-meta__text">
														{strings.modes[record.mode]}
													</span>
													<span
														className="fc-meta__dot"
														aria-hidden="true"
													/>
													<span className="fc-meta__text">
														{
															strings.difficulties[record.difficulty]
																.badge
														}
													</span>
													<span
														className="fc-meta__dot"
														aria-hidden="true"
													/>
													<span className="fc-meta__text">
														{strings.history.questionCount(
															record.items.length,
														)}
													</span>
													<span
														className="fc-meta__dot"
														aria-hidden="true"
													/>
													<span className="fc-meta__text">
														{strings.result.totalScore(
															totalScore,
															maxScore,
														)}
													</span>
												</div>
											</div>

											<div className={styles.historyRowScore}>
												<div
													className={styles.historyScoreValue}
													data-tone={tone}
												>
													<b>{record.averageScore.toFixed(1)}</b>
													<span>/10</span>
												</div>
												<span
													className={cls("fc-meter", styles.historyMeter)}
													data-tone={tone === "high" ? "done" : undefined}
													aria-hidden="true"
												>
													<i style={{ width: `${ratioPercent}%` }} />
												</span>
											</div>

											<ChevronRight
												size={16}
												className={styles.historyRowChevron}
												aria-hidden="true"
											/>
										</button>

										<div className={styles.historyRowActions}>
											<FlashcardButton
												preset="icon"
												size="sm"
												icon={deleting ? LoaderCircle : Trash2}
												iconClassName={deleting ? styles.spin : undefined}
												disabled={Boolean(history.deletingRecordId)}
												onClick={() => onRequestDelete(record.id)}
												title={strings.history.deleteRecord}
												aria-label={strings.history.deleteRecord}
											/>
										</div>
									</li>
								);
							})}
						</ul>
					</div>
				)}
			</div>
		</section>
	);
};
