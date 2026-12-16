import type { CardMotion } from "../../answerPresentationTransition";
import { memo, useCallback, useRef, useState } from "react";
import { Check, CornerDownLeft, Lightbulb, X } from "lucide-react";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { FlashcardInput } from "../../../../../core/ui/primitives/Input";
import { useCardPresentationShortcuts } from "../../cardPresentationShortcuts";
import type { ActiveChallengeSnapshot } from "../../../domain/sessions/sessionLifecycle";
import { useFlashcardI18n } from "../../../strings/context";
import type {
	AnswerPresentationTransition,
	CardPresentationSnapshot,
	PresentedCard,
} from "../../answerPresentationTransition";
import { useSessionInputVisibility } from "../../hooks/useSessionInputVisibility";
import { SessionLayout } from "../../primitives/SessionLayout/SessionLayout";
import { SessionToolbar } from "../../primitives/SessionToolbar";
import { sessionSurfaceFooter } from "../../primitives/SessionSurfaceFooter";
import { CardSurface } from "../../presentation/CardSurface";
import styles from "./Challenge.module.scss";

interface ChallengeViewProps {
	session: ActiveChallengeSnapshot;
	transition: AnswerPresentationTransition;
	isTransitioning: boolean;
	cardMotion?: CardMotion;
	cardPresentation: CardPresentationSnapshot;
	onClose: () => void;
	presentedCard: PresentedCard;
}

export const ChallengeView = memo(function ChallengeView(props: ChallengeViewProps) {
	return <ChallengeQuestion key={props.presentedCard.presentationKey} {...props} />;
});

const ChallengeQuestion = memo(function ChallengeQuestion({
	session,
	transition,
	isTransitioning,
	cardMotion,
	cardPresentation,
	onClose,
	presentedCard,
}: ChallengeViewProps) {
	const { t } = useFlashcardI18n();
	const [input, setInput] = useState("");
	const inputRef = useRef<HTMLInputElement>(null);
	const viewRef = useRef<HTMLDivElement>(null);
	const isSpelling = session.questionMode === "spelling";
	const feedback = session.feedback;
	const isFeedback = session.phase === "feedback";
	const showAnswer = isFeedback || (!isSpelling && cardPresentation.answerVisible);

	const { keepInputVisible, handleInputBlur } = useSessionInputVisibility(
		inputRef,
		viewRef,
		presentedCard.presentationKey,
		isSpelling && !isFeedback,
	);

	const answer = useCallback(
		async (correct: boolean) => {
			if (isFeedback) return;
			await transition.act({
				kind: "challenge-answer",
				reference: session.reference,
				correct,
			});
		},
		[isFeedback, transition, session.reference],
	);

	const submitSpelling = useCallback(
		async (value: string, reveal = false) => {
			if (isFeedback || (!reveal && !value.trim())) return;
			await (reveal
				? transition.act({ kind: "challenge-reveal", reference: session.reference })
				: transition.act({
						kind: "challenge-answer",
						reference: session.reference,
						input: value,
					}));
		},
		[isFeedback, transition, session.reference],
	);

	const continueAfterFeedback = useCallback(async () => {
		if (!isFeedback) return;
		await transition.act({ kind: "challenge-continue", reference: session.reference });
	}, [isFeedback, transition, session.reference]);

	const shortcutRootRef = useCardPresentationShortcuts(transition, { onClose });

	const attachRoot = useCallback(
		(node: HTMLDivElement | null) => {
			viewRef.current = node;
			shortcutRootRef(node);
		},
		[shortcutRootRef],
	);

	return (
		<SessionLayout
			rootRef={attachRoot}
			busy={isTransitioning}
			className={styles.view}
			motion={cardMotion}
			header={
				<SessionToolbar
					mode={t("challenge.level", { current: session.roundProgress.level })}
					deckName={t("challenge.title")}
					progress={t("challenge.levelProgress", {
						passed: session.roundProgress.passedInLevel,
						total: session.roundProgress.currentLevelTotal,
					})}
					progressPercent={
						session.roundProgress.currentLevelTotal > 0
							? (session.roundProgress.passedInLevel /
									session.roundProgress.currentLevelTotal) *
								100
							: 0
					}
					startTime={session.startTime}
					showTimer={true}
					busy={isTransitioning}
					onClose={onClose}
					closeTitle={t("challenge.exitTitle")}
					metrics={
						<>
							<span>
								{t("challenge.roundProgress", {
									passed: session.roundProgress.completedAcrossRound,
									total: session.roundProgress.totalAcrossRound,
								})}
							</span>
							<span>
								{t("challenge.source", { deckName: session.sourceDeck.name })}
							</span>
							{session.removedCardCount > 0 && (
								<output>
									{t("challenge.removedCards", {
										count: session.removedCardCount,
									})}
								</output>
							)}
						</>
					}
				/>
			}
			footer={
				<>
					{isFeedback ? (
						<FlashcardButton
							variant="primary"
							size="lg"
							onClick={() => void continueAfterFeedback()}
							data-session-input-action=""
							disabled={isTransitioning}
						>
							{t("challenge.continueAnswer")}
						</FlashcardButton>
					) : isSpelling ? (
						<>
							<FlashcardButton
								variant="secondary"
								size="lg"
								icon={Lightbulb}
								onClick={() => void submitSpelling("", true)}
								data-session-input-action=""
								disabled={isTransitioning}
							>
								{t("challenge.dontKnow")}
							</FlashcardButton>
							<FlashcardButton
								variant="primary"
								size="lg"
								icon={CornerDownLeft}
								onClick={() => void submitSpelling(input)}
								data-session-input-action=""
								disabled={isTransitioning || input.trim().length === 0}
							>
								{t("challenge.submit")}
							</FlashcardButton>
						</>
					) : (
						sessionSurfaceFooter({
							busy: isTransitioning,
							answerVisible: showAnswer,
							onReveal: () => {
								void transition.act({
									kind: "card-reveal",
									reference: session.reference,
								});
							},
							revealLabel: t("challenge.showAnswer"),
							shortcutLabel: t("common.space"),
							children: (
								<div className={styles.answerButtons}>
									<FlashcardButton
										className={styles.btnWrong}
										size="lg"
										disabled={isTransitioning}
										onClick={() => void answer(false)}
									>
										<span className={styles.btnIcon} aria-hidden="true">
											<X size={18} aria-hidden="true" />
										</span>
										<span className="flashcard-practice-btn-label">
											{t("challenge.wrong")}
										</span>
										<span className="flashcard-shortcut">
											{t("challenge.wrongShortcut")}
										</span>
									</FlashcardButton>
									<FlashcardButton
										className={styles.btnCorrect}
										size="lg"
										disabled={isTransitioning}
										onClick={() => void answer(true)}
									>
										<span className={styles.btnIcon} aria-hidden="true">
											<Check size={18} aria-hidden="true" />
										</span>
										<span className="flashcard-practice-btn-label">
											{t("challenge.correct")}
										</span>
										<span className="flashcard-shortcut">
											{t("challenge.correctShortcut")}
										</span>
									</FlashcardButton>
								</div>
							),
						})
					)}
				</>
			}
		>
			<CardSurface
				presented={presentedCard}
				answerVisible={showAnswer}
				sessionDeckName={session.sourceDeck.name}
			>
				{isFeedback && feedback && (
					<output className={styles.feedback}>
						<X size={18} aria-hidden="true" />
						{t("challenge.queuedAgain")}
					</output>
				)}
				{isSpelling && !isFeedback && (
					<label className={styles.inputGroup}>
						<span>{t("spelling.inputInstruction")}</span>
						<FlashcardInput
							ref={inputRef}
							variant="quiz"
							value={input}
							onFocus={keepInputVisible}
							onBlur={handleInputBlur}
							onChange={(event) => setInput(event.target.value)}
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
									event.key === "Enter" &&
									!event.nativeEvent.isComposing &&
									!event.repeat
								) {
									event.preventDefault();
									void submitSpelling(input);
								}
							}}
							disabled={isTransitioning}
							spellCheck={false}
							autoComplete="off"
							autoCapitalize="none"
							autoCorrect="off"
							aria-label={t("spelling.inputInstruction")}
							enterKeyHint="done"
						/>
					</label>
				)}
			</CardSurface>
		</SessionLayout>
	);
});
