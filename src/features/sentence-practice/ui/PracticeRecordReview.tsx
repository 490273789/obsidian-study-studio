import type { ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import { FlashcardButton } from "../../../core/ui/primitives/Button/Button";
import { formatLocalDateTime } from "../domain/markdownLog";
import { computeRecordScoreTotals, type SentencePracticeRecord } from "../domain/types";
import type { SentencePracticeStrings } from "../strings/sentencePractice";
import { GradedItemCard } from "./GradedItemCard";
import styles from "./SentencePractice.module.scss";

interface PracticeRecordReviewProps {
	readonly record: SentencePracticeRecord;
	readonly strings: SentencePracticeStrings;
	readonly onAnotherRound?: () => void;
	readonly saving?: boolean;
	readonly children?: ReactNode;
}

export function PracticeRecordReview({
	record,
	strings,
	onAnotherRound,
	saving,
	children,
}: PracticeRecordReviewProps) {
	const isHistory = !onAnotherRound;
	const { totalScore, maxScore } = computeRecordScoreTotals(record);
	const counts = {
		correct: record.items.filter((i) => i.verdict === "correct").length,
		mostlyCorrect: record.items.filter((i) => i.verdict === "mostly-correct").length,
		needsWork: record.items.filter((i) => i.verdict === "needs-work").length,
		unanswered: record.items.filter((i) => i.verdict === "unanswered").length,
	};

	return (
		<section className={styles.stack}>
			{children}
			<div className="fc-hero">
				<div className={styles.heroLead}>
					<span className="fc-hero__label">{strings.result.averageScoreLabel}</span>
					<div className="fc-hero__num">
						<b>{record.averageScore.toFixed(1)}</b>
						<span>/ 10</span>
					</div>
					<div className={styles.metaRow}>
						{isHistory && (
							<span className={styles.metaPill}>
								{formatLocalDateTime(record.createdAt)}
							</span>
						)}
						<span className={styles.metaPill}>
							{strings.result.totalScore(totalScore, maxScore)}
						</span>
						<span className={styles.metaPill}>{strings.modes[record.mode]}</span>
						<span className={styles.metaPill}>
							{strings.difficulties[record.difficulty].badge}
						</span>
						{record.topic && <span className={styles.metaPill}>{record.topic}</span>}
					</div>
					{isHistory && record.targetWords.length > 0 && (
						<div className={styles.tokenPreview}>
							{record.targetWords.map((word) => (
								<span key={word} className={styles.targetWordPill}>
									{word}
								</span>
							))}
						</div>
					)}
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
				{onAnotherRound && (
					<div className="fc-hero__side">
						<FlashcardButton
							variant="primary"
							size="lg"
							icon={RotateCcw}
							disabled={saving}
							onClick={onAnotherRound}
						>
							{strings.result.anotherRound}
						</FlashcardButton>
					</div>
				)}
			</div>

			{(!isHistory || record.summary || record.weakPoints.length > 0) && (
				<div className={cls("fc-panel", styles.summaryPanel)}>
					{(!isHistory || record.summary) && (
						<div className={styles.detailRow}>
							<span className={styles.detailLabel}>
								{strings.result.summaryTitle}
							</span>
							<p className={styles.detailText}>{record.summary}</p>
						</div>
					)}
					{record.weakPoints.length > 0 && (
						<div className={styles.detailRow}>
							<span className={styles.detailLabel}>
								{strings.result.weakPointsTitle}
							</span>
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
			)}

			<div className={styles.questionList}>
				{record.items.map((item) => (
					<GradedItemCard key={item.index} item={item} strings={strings} />
				))}
			</div>
		</section>
	);
}
