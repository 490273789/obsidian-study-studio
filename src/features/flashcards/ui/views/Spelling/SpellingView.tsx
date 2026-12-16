import type { CardMotion } from "../../answerPresentationTransition";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- Feedback status regions contain structured block-level diff content. */
import React, { useCallback, useEffect, useRef, useState, useId } from "react";
import { Check, CornerDownLeft, Lightbulb, X } from "lucide-react";
import { cls } from "../../../../../core/shared/classNames";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { FlashcardInput } from "../../../../../core/ui/primitives/Input";
import type {
	ActiveSpellingSnapshot,
	SpellingLifecycleFeedback,
} from "../../../domain/sessions/sessionLifecycle";
import type { SpellingDiffSegment } from "../../../domain/cards/spellingWord";
import { useFlashcardI18n } from "../../../strings/context";
import type {
	AnswerPresentationTransition,
	PresentedCard,
} from "../../answerPresentationTransition";
import { useSessionInputVisibility } from "../../hooks/useSessionInputVisibility";
import { SessionLayout } from "../../primitives/SessionLayout/SessionLayout";
import { SessionToolbar } from "../../primitives/SessionToolbar";
import { PronunciationButton } from "../../primitives/PronunciationButton";
import { CardExplanationPanel } from "../../presentation/CardPanels";
import { CardSurface } from "../../presentation/CardSurface";
import { useCardPresentationDependencies } from "../../presentation/context";
import styles from "./Spelling.module.scss";

const DIFF_CLASSES: Record<SpellingDiffSegment["kind"], string> = {
	correct: styles.diffCorrect,
	incorrect: styles.diffIncorrect,
	extra: styles.diffExtra,
	missing: styles.diffMissing,
};

interface SpellingViewProps {
	session: ActiveSpellingSnapshot;
	transition: AnswerPresentationTransition;
	isTransitioning: boolean;
	cardMotion?: CardMotion;
	feedback: Readonly<SpellingLifecycleFeedback> | null;
	onEditCard: (deckId: string, cardId: string) => void;
	onDeleteCard: (deckId: string, cardId: string) => void;
	onClose: () => void;
	presentedCard: PresentedCard;
}

function renderDiff(
	diff: readonly SpellingDiffSegment[],
	submittedInput: string,
	t: ReturnType<typeof useFlashcardI18n>["t"],
) {
	if (diff.length === 0 || submittedInput.trim().length === 0) {
		return (
			<span className={styles.emptyAnswer}>
				{submittedInput.trim() ? submittedInput : t("spelling.noAnswer")}
			</span>
		);
	}

	const hasAnyCorrect = diff.some((s) => s.kind === "correct");
	if (!hasAnyCorrect) {
		return (
			<span className={styles.diffIncorrect} title={t("spelling.diffIncorrect")}>
				{submittedInput}
			</span>
		);
	}

	return diff.map((segment, index) => {
		if (segment.kind === "missing") {
			const label = t("spelling.diffMissing", { letters: segment.value });
			return (
				<span
					key={`missing-${index}`}
					className={styles.diffMissing}
					title={label}
					aria-label={label}
				>
					‸
				</span>
			);
		}
		return (
			<span
				key={`${segment.kind}-${index}`}
				className={DIFF_CLASSES[segment.kind]}
				title={
					segment.expected
						? t("spelling.diffExpected", { letters: segment.expected })
						: undefined
				}
			>
				{segment.value || " "}
			</span>
		);
	});
}

export const SpellingView = React.memo(function SpellingView(props: SpellingViewProps) {
	return <SpellingQuestion key={props.presentedCard.presentationKey} {...props} />;
});

const SpellingQuestion = React.memo(function SpellingQuestion({
	session,
	transition,
	isTransitioning,
	cardMotion,
	feedback,
	onEditCard,
	onDeleteCard,
	onClose,
	presentedCard,
}: SpellingViewProps) {
	const { t } = useFlashcardI18n();
	const { pronunciationRuntime } = useCardPresentationDependencies();
	const [input, setInput] = useState("");
	const inputRef = useRef<HTMLInputElement>(null);
	const feedbackId = useId();
	const viewRef = useRef<HTMLDivElement>(null);
	const currentCard = session.currentCard;

	const { keepInputVisible, handleInputBlur, captureReturn } = useSessionInputVisibility(
		inputRef,
		viewRef,
		presentedCard.presentationKey,
	);

	useEffect(() => {
		pronunciationRuntime.stop();
		return () => pronunciationRuntime.stop();
	}, [pronunciationRuntime]);

	const submit = useCallback(
		async (submittedInput: string, allowEmpty = false) => {
			if (!currentCard) return;
			if (!allowEmpty && submittedInput.trim().length === 0) return;
			const inputReturn = captureReturn();
			const outcome = await transition.act({
				kind: "spelling-answer",
				reference: session.reference,
				input: submittedInput,
			});
			if (outcome.kind !== "applied" || !outcome.feedback) return;

			if (
				outcome.feedback.kind === "retrieval-incorrect" ||
				outcome.feedback.kind === "correction-incorrect"
			) {
				if (inputReturn.isCurrent()) {
					setInput("");
					inputReturn.focus();
				}
			}
		},
		[captureReturn, currentCard, transition, session.reference],
	);

	if (!currentCard) {
		return <div className="flashcard-complete">{t("common.loading")}</div>;
	}

	const completed = session.progress.completed;
	const total = session.progress.total;
	const progressPercent = session.progress.percent;
	const isCorrection = session.phase === "correction";
	const isCorrectFeedback =
		feedback?.kind === "retrieval-correct" || feedback?.kind === "correction-correct";

	return (
		<SessionLayout
			rootRef={viewRef}
			busy={isTransitioning}
			className={styles.spellingView}
			motion={cardMotion}
			header={
				<SessionToolbar
					mode={t("spelling.title")}
					busy={isTransitioning}
					deckName={session.originDeck.name}
					progress={`${completed}/${total}`}
					progressPercent={progressPercent}
					startTime={session.startTime}
					onEdit={() => onEditCard(currentCard.currentDeckId, currentCard.identity)}
					onDelete={() => onDeleteCard(currentCard.currentDeckId, currentCard.identity)}
					onClose={onClose}
					editTitle={t("cardEditor.editCurrentTitle")}
					deleteTitle={t("cardEditor.deleteCurrentTitle")}
					closeTitle={t("spelling.exitTitle")}
				/>
			}
			footer={
				<>
					{!isCorrection && (
						<FlashcardButton
							data-session-input-action=""
							variant="secondary"
							size="lg"
							icon={Lightbulb}
							onClick={() => void submit("", true)}
							disabled={isTransitioning}
						>
							{t("spelling.dontKnow")}
						</FlashcardButton>
					)}
					<FlashcardButton
						data-session-input-action=""
						variant="primary"
						size="lg"
						icon={CornerDownLeft}
						onClick={() => void submit(input)}
						disabled={isTransitioning || input.trim().length === 0}
					>
						{isCorrection ? t("spelling.confirmCorrection") : t("spelling.submit")}
					</FlashcardButton>
				</>
			}
		>
			<CardSurface
				presented={presentedCard}
				answerVisible={false}
				sessionDeckName={session.originDeck.name}
			>
				{feedback &&
					(feedback.kind === "retrieval-incorrect" ||
						feedback.kind === "correction-incorrect") && (
						<div
							id={feedbackId}
							role="status"
							className={cls(styles.feedback, styles.isWrong)}
						>
							<div className={styles.feedbackHeader}>
								<span className={styles.feedbackBadge}>
									<X size={14} aria-hidden="true" />
									{feedback.kind === "retrieval-incorrect"
										? t("spelling.incorrect")
										: t("spelling.correctionIncorrect")}
								</span>
							</div>

							<div className={styles.targetSection}>
								<div className={styles.targetRow}>
									<span className={styles.targetLabel}>
										{t("spelling.correctAnswer")}
									</span>
									<strong className={styles.targetWord}>
										{feedback.expectedAnswer}
									</strong>
									<PronunciationButton
										text={feedback.expectedAnswer}
										shortcut={null}
										runtime={pronunciationRuntime}
									/>
									<button
										type="button"
										className={styles.fillButton}
										onClick={() => {
											setInput(feedback.expectedAnswer);
											inputRef.current?.focus();
										}}
										title={t("spelling.fillAnswerTitle")}
									>
										{t("spelling.fillAnswer")}
									</button>
								</div>
							</div>

							<div className={styles.inputComparison}>
								<span className={styles.inputComparisonLabel}>
									{t("spelling.yourInput")}
								</span>
								<div className={styles.diff} aria-label={t("spelling.yourInput")}>
									{renderDiff(feedback.diff, feedback.submittedInput, t)}
								</div>
							</div>
						</div>
					)}

				{isCorrectFeedback && (
					<div
						id={feedbackId}
						role="status"
						className={cls(styles.feedback, styles.isCorrect)}
					>
						<Check size={20} aria-hidden="true" />
						<span>{t("spelling.correct")}</span>
						<strong>{feedback.expectedAnswer}</strong>
					</div>
				)}

				{isCorrection && currentCard.explanation && (
					<CardExplanationPanel
						sourcePath={currentCard.sourceFile}
						block={{
							label: "common.explanation",
							content: currentCard.explanation,
							pronunciationWord: feedback?.expectedAnswer || currentCard.front,
						}}
					/>
				)}

				<label className={styles.inputGroup}>
					<span>
						{isCorrection
							? t("spelling.retypeInstruction")
							: t("spelling.inputInstruction")}
					</span>
					<FlashcardInput
						ref={inputRef}
						type="text"
						variant="quiz"
						value={input}
						onChange={(event) => setInput(event.target.value)}
						onFocus={keepInputVisible}
						onBlur={handleInputBlur}
						onKeyDown={(event) => {
							if (
								event.key === "Escape" &&
								!event.nativeEvent.isComposing &&
								!event.repeat
							) {
								event.preventDefault();
								onClose();
								return;
							}
							if (
								(event.ctrlKey || event.metaKey) &&
								event.key.toLowerCase() === "p" &&
								!event.repeat
							) {
								event.preventDefault();
								const wordToSpeak = feedback?.expectedAnswer || currentCard.front;
								if (wordToSpeak) {
									void pronunciationRuntime.speak(wordToSpeak, "manual");
								}
								return;
							}
							if (
								event.key === "Enter" &&
								!event.nativeEvent.isComposing &&
								!event.repeat
							) {
								event.preventDefault();
								void submit(input);
							}
						}}
						disabled={isTransitioning}
						spellCheck={false}
						autoComplete="off"
						autoCapitalize="none"
						autoCorrect="off"
						enterKeyHint="done"
						aria-label={t(
							isCorrection
								? "spelling.retypeInstruction"
								: "spelling.inputInstruction",
						)}
						aria-describedby={feedback ? feedbackId : undefined}
						aria-invalid={isCorrection || undefined}
					/>
				</label>
			</CardSurface>
		</SessionLayout>
	);
});
