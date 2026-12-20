import React from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, LoaderCircle, Settings } from "lucide-react";
import { FlashcardButton } from "../../../core/ui/primitives/Button/Button";
import type { SentencePracticeSaveState } from "../domain/runtime";
import type { SentencePracticeFailure, SentencePracticeRecord } from "../domain/types";
import type { SentencePracticeStrings } from "../strings/sentencePractice";
import { PracticeRecordReview } from "./PracticeRecordReview";
import styles from "./SentencePractice.module.scss";

interface PracticeResultPanelProps {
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
	return (
		<PracticeRecordReview
			record={record}
			strings={strings}
			onAnotherRound={onAnotherRound}
			saving={saveState === "saving"}
		>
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
		</PracticeRecordReview>
	);
};
