import React from "react";
import {
	AlertTriangle,
	CheckCircle2,
	ExternalLink,
	LoaderCircle,
	RotateCcw,
	Settings,
} from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import { FlashcardButton } from "../../../core/ui/primitives/Button";
import type { SentencePracticeSaveState } from "../domain/runtime";
import {
	computeRecordScoreTotals,
	type SentencePracticeFailure,
	type SentencePracticeRecord,
} from "../domain/types";
import type { SentencePracticeStrings } from "../strings/sentencePractice";
import { GradedItemCard } from "./GradedItemCard";
import styles from "./SentencePractice.module.scss";

export interface PracticeResultPanelProps {
	readonly record: SentencePracticeRecord;
	readonly logFilePath: string;
	readonly saveState: SentencePracticeSaveState;
	readonly saveError: SentencePracticeFailure | null;
	readonly strings: SentencePracticeStrings;
	readonly formatFailure: (failure: SentencePracticeFailure) => string;
	readonly onRetrySave: () => void;
	readonly onAnotherRound: () => void;
	readonly onOpenLogFile: () => void;
	readonly onOpenSettings: () => void;
}

export const PracticeResultPanel: React.FC<PracticeResultPanelProps> = ({
	record,
	logFilePath,
	saveState,
	saveError,
	strings,
	formatFailure,
	onRetrySave,
	onAnotherRound,
	onOpenLogFile,
	onOpenSettings,
}) => {
	const { totalScore, maxScore } = computeRecordScoreTotals(record);
	const counts = {
		correct: record.items.filter((i) => i.verdict === "correct").length,
		mostlyCorrect: record.items.filter((i) => i.verdict === "mostly-correct").length,
		needsWork: record.items.filter((i) => i.verdict === "needs-work").length,
		unanswered: record.items.filter((i) => i.verdict === "unanswered").length,
	};

	return (
		<section className={styles.stack}>
			{saveState === "saving" && (
				<div className={styles.saveNotice}>
					<LoaderCircle size={15} className={styles.spin} aria-hidden="true" />
					<span>{strings.result.saving}</span>
				</div>
			)}

			{saveState === "saved" && (
				<div className={styles.saveNotice} data-tone="saved">
					<div className={styles.saveNoticeBody}>
						<CheckCircle2 size={15} aria-hidden="true" />
						<span>{strings.result.savedTo(logFilePath)}</span>
					</div>
					<FlashcardButton
						variant="ghost"
						size="sm"
						icon={ExternalLink}
						onClick={onOpenLogFile}
					>
						{strings.history.openNote}
					</FlashcardButton>
				</div>
			)}

			{saveState === "failed" && (
				<div className={styles.errorBanner} role="alert">
					<div className={styles.errorBannerBody}>
						<AlertTriangle size={16} aria-hidden="true" />
						<span>
							{strings.result.saveFailed}
							{saveError ? ` (${formatFailure(saveError)})` : ""}
						</span>
					</div>
					<div className={styles.inlineActions}>
						<FlashcardButton variant="secondary" size="sm" onClick={onRetrySave}>
							{strings.result.retrySave}
						</FlashcardButton>
						<FlashcardButton
							variant="ghost"
							size="sm"
							icon={Settings}
							onClick={onOpenSettings}
						>
							{strings.result.changePath}
						</FlashcardButton>
					</div>
				</div>
			)}

			<div className="fc-hero">
				<div className={styles.heroLead}>
					<span className="fc-hero__label">{strings.result.averageScoreLabel}</span>
					<div className="fc-hero__num">
						<b>{record.averageScore.toFixed(1)}</b>
						<span>/ 10</span>
					</div>
					<div className={styles.metaRow}>
						<span className={styles.metaPill}>
							{strings.result.totalScore(totalScore, maxScore)}
						</span>
						<span className={styles.metaPill}>{strings.modes[record.mode]}</span>
						<span className={styles.metaPill}>
							{strings.difficulties[record.difficulty].badge}
						</span>
						{record.topic && <span className={styles.metaPill}>{record.topic}</span>}
					</div>
					<div className={styles.breakdownRow}>
						{counts.correct > 0 && (
							<span className={styles.verdictBadge} data-verdict="correct">
								{strings.result.breakdown.correct(counts.correct)}
							</span>
						)}
						{counts.mostlyCorrect > 0 && (
							<span className={styles.verdictBadge} data-verdict="mostly-correct">
								{strings.result.breakdown.mostlyCorrect(counts.mostlyCorrect)}
							</span>
						)}
						{counts.needsWork > 0 && (
							<span className={styles.verdictBadge} data-verdict="needs-work">
								{strings.result.breakdown.needsWork(counts.needsWork)}
							</span>
						)}
						{counts.unanswered > 0 && (
							<span className={styles.verdictBadge} data-verdict="unanswered">
								{strings.result.breakdown.unanswered(counts.unanswered)}
							</span>
						)}
					</div>
				</div>

				<div className="fc-hero__side">
					<FlashcardButton
						variant="primary"
						size="lg"
						icon={RotateCcw}
						onClick={onAnotherRound}
					>
						{strings.result.anotherRound}
					</FlashcardButton>
				</div>
			</div>

			<div className={cls("fc-panel", styles.summaryPanel)}>
				<div className={styles.detailRow}>
					<span className={styles.detailLabel}>{strings.result.summaryTitle}</span>
					<p className={styles.detailText}>{record.summary}</p>
				</div>
				{record.weakPoints.length > 0 && (
					<div className={styles.detailRow}>
						<span className={styles.detailLabel}>{strings.result.weakPointsTitle}</span>
						<div className={styles.weakPointsRow}>
							{record.weakPoints.map((point, idx) => (
								<span key={idx} className={styles.weakPointChip}>
									{point}
								</span>
							))}
						</div>
					</div>
				)}
			</div>

			<div className={styles.questionList}>
				{record.items.map((item) => (
					<GradedItemCard key={item.index} item={item} strings={strings} />
				))}
			</div>
		</section>
	);
};
