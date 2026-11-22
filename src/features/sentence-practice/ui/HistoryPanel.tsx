import React, { useMemo } from "react";
import {
	AlertTriangle,
	ChevronDown,
	ChevronUp,
	ExternalLink,
	FileText,
	LoaderCircle,
	RefreshCw,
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
import { GradedItemCard } from "./GradedItemCard";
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
	readonly onToggleExpand: (recordId: string) => void;
	readonly onRequestDelete: (recordId: string) => void;
}

export const HistoryPanel: React.FC<HistoryPanelProps> = ({
	history,
	strings,
	formatFailure,
	onRefresh,
	onOpenLogFile,
	onChangeFilter,
	onToggleExpand,
	onRequestDelete,
}) => {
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

	return (
		<section className={styles.stack}>
			<div className={cls("fc-panel", styles.historyToolbar)}>
				<div className={styles.historyPathInfo}>
					<FileText size={15} aria-hidden="true" />
					<span className={styles.historyPathLabel}>{strings.history.pathLabel}</span>
					<code className={styles.historyPathCode}>{history.path}</code>
				</div>
				<div className={styles.inlineActions}>
					<FlashcardButton
						variant="ghost"
						size="sm"
						icon={ExternalLink}
						onClick={onOpenLogFile}
					>
						{strings.history.openNote}
					</FlashcardButton>
					<FlashcardButton
						variant="secondary"
						size="sm"
						icon={RefreshCw}
						disabled={history.status === "loading"}
						onClick={onRefresh}
					>
						{strings.history.refresh}
					</FlashcardButton>
				</div>
			</div>

			{history.records.length > 0 && (
				<div className={styles.filterBar}>
					<FlashcardSelect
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
						aria-label={strings.history.filterDifficultyAll}
						value={String(history.filterDifficulty)}
						onChange={(e) => {
							const val = e.target.value;
							onChangeFilter({
								difficulty:
									val === "all" ? "all" : (Number(val) as SentenceDifficulty),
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
				</div>
			)}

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

			{history.status === "loading" && history.records.length === 0 && (
				<div className={styles.emptyPanel}>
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
				</div>
			)}

			<div className={styles.questionList}>
				{filteredRecords.map((record) => {
					const expanded = history.expandedRecordId === record.id;
					const deleting = history.deletingRecordId === record.id;
					const { totalScore, maxScore } = computeRecordScoreTotals(record);
					const contextPreview =
						record.mode === "words" ? record.targetWords.join(", ") : record.topic;
					return (
						<article key={record.id} className={cls("fc-panel", styles.historyCard)}>
							<div className={styles.historyCardHeader}>
								<button
									type="button"
									className={styles.historyToggle}
									aria-expanded={expanded}
									onClick={() => onToggleExpand(record.id)}
								>
									<div className={styles.historyMainMeta}>
										<span className={styles.historyDate}>
											{formatLocalDateTime(record.createdAt)}
										</span>
										<span className={styles.metaPill}>
											{strings.modes[record.mode]}
										</span>
										<span className={styles.metaPill}>
											{strings.difficulties[record.difficulty].badge}
										</span>
										<span className={styles.metaPill}>
											{strings.history.questionCount(record.items.length)}
										</span>
										<span className={styles.metaPill}>
											{strings.result.totalScore(totalScore, maxScore)}
										</span>
									</div>
									{contextPreview && (
										<span className={styles.historyContext}>
											{contextPreview}
										</span>
									)}
								</button>

								<div className={styles.historyActions}>
									<span className={styles.scoreText}>
										{record.averageScore.toFixed(1)}/10
									</span>
									<FlashcardButton
										preset="icon"
										size="sm"
										icon={expanded ? ChevronUp : ChevronDown}
										onClick={() => onToggleExpand(record.id)}
										title={
											expanded
												? strings.history.collapse
												: strings.history.expand
										}
										aria-label={
											expanded
												? strings.history.collapse
												: strings.history.expand
										}
									/>
									<FlashcardButton
										preset="icon"
										size="sm"
										icon={Trash2}
										disabled={Boolean(history.deletingRecordId)}
										onClick={() => onRequestDelete(record.id)}
										title={strings.history.deleteRecord}
										aria-label={strings.history.deleteRecord}
									/>
								</div>
							</div>

							{expanded && (
								<div className={styles.historyCardBody}>
									<div className={styles.detailRow}>
										<span className={styles.detailLabel}>
											{strings.result.summaryTitle}
										</span>
										<p className={styles.detailText}>{record.summary}</p>
									</div>

									{record.weakPoints.length > 0 && (
										<div className={styles.weakPointsRow}>
											{record.weakPoints.map((point, idx) => (
												<span key={idx} className={styles.weakPointChip}>
													{point}
												</span>
											))}
										</div>
									)}

									<div className={styles.questionList}>
										{record.items.map((item) => (
											<GradedItemCard
												key={item.index}
												item={item}
												strings={strings}
											/>
										))}
									</div>

									{deleting && (
										<div className={styles.busyStatus}>
											<LoaderCircle
												size={14}
												className={styles.spin}
												aria-hidden="true"
											/>
										</div>
									)}
								</div>
							)}
						</article>
					);
				})}
			</div>
		</section>
	);
};
