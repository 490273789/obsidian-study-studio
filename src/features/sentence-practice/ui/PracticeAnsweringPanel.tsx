import React from "react";
import { CheckCircle2, LoaderCircle, Send, Trash2, X } from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import { FlashcardButton } from "../../../core/ui/primitives/Button";
import { FlashcardCheckbox } from "../../../core/ui/primitives/Checkbox";
import { FlashcardTextarea } from "../../../core/ui/primitives/Input";
import type { SentencePracticePhase } from "../domain/runtime";
import type { SentencePracticeFailure, SentencePracticeSet } from "../domain/types";
import type { SentencePracticeStrings } from "../strings/sentencePractice";
import { AiErrorBanner } from "./AiErrorBanner";
import styles from "./SentencePractice.module.scss";

interface PracticeAnsweringPanelProps {
	readonly set: SentencePracticeSet;
	readonly answers: Readonly<Record<string, string>>;
	readonly answeredCount: number;
	readonly hideTargetWords: boolean;
	readonly phase: SentencePracticePhase;
	readonly error: SentencePracticeFailure | null;
	readonly strings: SentencePracticeStrings;
	readonly formatFailure: (failure: SentencePracticeFailure) => string;
	readonly onChangeAnswer: (questionId: string, text: string) => void;
	readonly onToggleHideTargetWords: (hidden: boolean) => void;
	readonly onSubmit: () => void;
	readonly onCancelGrade: () => void;
	readonly onRequestAbandon: () => void;
	readonly onOpenAiSettings: () => void;
}

export const PracticeAnsweringPanel: React.FC<PracticeAnsweringPanelProps> = ({
	set,
	answers,
	answeredCount,
	hideTargetWords,
	phase,
	error,
	strings,
	formatFailure,
	onChangeAnswer,
	onToggleHideTargetWords,
	onSubmit,
	onCancelGrade,
	onRequestAbandon,
	onOpenAiSettings,
}) => {
	const listRef = React.useRef<HTMLDivElement>(null);
	const isGrading = phase === "grading";
	const total = set.questions.length;
	const levelLabel = strings.difficulties[set.difficulty].badge;

	const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
		if (
			(event.ctrlKey || event.metaKey) &&
			event.key === "Enter" &&
			!event.nativeEvent.isComposing &&
			!isGrading
		) {
			event.preventDefault();
			onSubmit();
		}
	};

	return (
		<section className={styles.worksheet}>
			<div className={styles.worksheetScroll}>
				<div className={cls("fc-panel", styles.statusBar)}>
					<div className={styles.metaRow}>
						<span className={styles.metaPill}>{strings.modes[set.mode]}</span>
						<span className={styles.metaPill}>{levelLabel}</span>
						{set.topic && <span className={styles.metaPill}>{set.topic}</span>}
					</div>
					<div className={styles.statusActions}>
						{set.mode === "words" && (
							<FlashcardCheckbox
								checked={hideTargetWords}
								disabled={isGrading}
								label={strings.answering.hideTargetWords}
								onChange={(e) => onToggleHideTargetWords(e.target.checked)}
							/>
						)}
						<FlashcardButton
							variant="ghost"
							size="sm"
							icon={Trash2}
							disabled={isGrading}
							onClick={onRequestAbandon}
						>
							{strings.answering.abandon}
						</FlashcardButton>
					</div>
				</div>

				<div ref={listRef} className={styles.questionList}>
					{set.questions.map((question) => {
						const value = answers[question.id] ?? "";
						return (
							<article
								key={question.id}
								className={cls("fc-panel", styles.questionCard)}
							>
								<div className={styles.questionHeader}>
									<span className={styles.questionIndex}>{question.index}</span>
									{question.targetWord && (
										<span
											className={
												hideTargetWords
													? styles.targetWordHidden
													: styles.targetWordPill
											}
										>
											{hideTargetWords
												? strings.answering.targetWordHidden
												: strings.answering.targetWordBadge(
														question.targetWord,
													)}
										</span>
									)}
								</div>
								<p className={styles.promptText}>{question.promptZh}</p>
								<FlashcardTextarea
									rows={2}
									disabled={isGrading}
									value={value}
									placeholder={strings.answering.answerPlaceholder}
									onChange={(e) => onChangeAnswer(question.id, e.target.value)}
									onKeyDown={handleKeyDown}
									aria-label={`${question.index}. ${question.promptZh}`}
								/>
							</article>
						);
					})}
				</div>

				{error && (
					<AiErrorBanner
						error={error}
						message={formatFailure(error)}
						openAiSettingsLabel={strings.setup.openAiSettings}
						onOpenAiSettings={onOpenAiSettings}
					/>
				)}
			</div>
			<div className={styles.actionFooter}>
				<span className={styles.progressText}>
					<CheckCircle2 size={14} aria-hidden="true" />
					{strings.answering.progress(answeredCount, total)}
				</span>
				{!isGrading && answeredCount < total && (
					<FlashcardButton
						variant="ghost"
						size="sm"
						onClick={() => {
							const next = Array.from(
								listRef.current?.querySelectorAll("textarea") ?? [],
							).find((input) => !input.value.trim());
							next?.focus();
						}}
					>
						{strings.answering.jumpUnanswered}
					</FlashcardButton>
				)}
				<span className={styles.shortcutHint}>{strings.answering.shortcutHint}</span>
				{isGrading ? (
					<div className={styles.busyGroup}>
						<div className={styles.busyStatus}>
							<LoaderCircle size={16} className={styles.spin} aria-hidden="true" />
							<span>{strings.answering.grading}</span>
						</div>
						<FlashcardButton variant="secondary" icon={X} onClick={onCancelGrade}>
							{strings.answering.cancelGrade}
						</FlashcardButton>
					</div>
				) : (
					<FlashcardButton variant="primary" size="lg" icon={Send} onClick={onSubmit}>
						{error ? strings.answering.resubmit : strings.answering.submit}
					</FlashcardButton>
				)}
			</div>
		</section>
	);
};
