import React, { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import { FlashcardButton } from "../../../core/ui/primitives/Button";
import type { GradedSentenceItem } from "../domain/types";
import type { SentencePracticeStrings } from "../strings/sentencePractice";
import styles from "./SentencePractice.module.scss";

export interface GradedItemCardProps {
	readonly item: GradedSentenceItem;
	readonly strings: SentencePracticeStrings;
}

export const GradedItemCard: React.FC<GradedItemCardProps> = ({ item, strings }) => {
	const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

	useEffect(() => {
		if (copiedIndex === null) return;
		const timer = setTimeout(() => setCopiedIndex(null), 1600);
		return () => clearTimeout(timer);
	}, [copiedIndex]);

	const handleCopy = async (text: string, idx: number): Promise<void> => {
		try {
			await navigator.clipboard?.writeText(text);
			setCopiedIndex(idx);
		} catch {
			// Ignore clipboard failures in restricted environments.
		}
	};

	const verdictLabel = strings.verdicts[item.verdict];

	return (
		<article className={cls("fc-panel", styles.gradedCard)}>
			<header className={styles.gradedCardHeader}>
				<div className={styles.gradedCardTitleGroup}>
					<span className={styles.questionIndex}>{item.index}</span>
					{item.targetWord && (
						<span className={styles.targetWordPill}>{item.targetWord}</span>
					)}
				</div>
				<div className={styles.gradedCardScoreGroup}>
					<span className={styles.scoreText}>{item.score}/10</span>
					<span className={styles.verdictBadge} data-verdict={item.verdict}>
						{verdictLabel}
					</span>
				</div>
			</header>

			<div className={styles.gradedCardBody}>
				<p className={styles.promptText}>{item.promptZh}</p>

				<div className={styles.detailRow}>
					<span className={styles.detailLabel}>{strings.result.yourAnswer}</span>
					<div className={styles.answerBox}>
						<p className={item.userAnswer ? styles.detailText : styles.detailTextMuted}>
							{item.userAnswer || strings.result.unansweredText}
						</p>
					</div>
				</div>

				<div className={styles.detailRow}>
					<span className={styles.detailLabel}>{strings.result.feedback}</span>
					<p className={styles.detailText}>{item.feedback}</p>
				</div>

				{item.targetWordFeedback && (
					<div className={styles.detailRow}>
						<span className={styles.detailLabel}>
							{strings.result.targetWordFeedback}
						</span>
						<p className={styles.detailText}>{item.targetWordFeedback}</p>
					</div>
				)}

				<div className={styles.detailRow}>
					<span className={styles.detailLabel}>{strings.result.referenceAnswers}</span>
					<ul className={styles.referenceList}>
						{item.referenceAnswers.map((ref, idx) => (
							<li key={idx} className={styles.referenceItem}>
								<span className={styles.referenceText}>{ref}</span>
								<FlashcardButton
									preset="icon"
									size="sm"
									icon={copiedIndex === idx ? Check : Copy}
									onClick={() => void handleCopy(ref, idx)}
									title={
										copiedIndex === idx
											? strings.result.copied
											: strings.result.copyAnswer
									}
									aria-label={
										copiedIndex === idx
											? strings.result.copied
											: strings.result.copyAnswer
									}
								/>
							</li>
						))}
					</ul>
				</div>
			</div>
		</article>
	);
};
