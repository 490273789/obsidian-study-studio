import type { CardMotion } from "../../answerPresentationTransition";
import React from "react";
import { Check, Loader2, RotateCcw, X } from "lucide-react";
import { Notice } from "obsidian";
import { cls } from "../../../../../core/shared/classNames";
import type { ActivePracticeSnapshot } from "../../../domain/sessions/sessionLifecycle";
import type {
	AnswerPresentationTransition,
	CardPresentationSnapshot,
	PresentedCard,
} from "../../answerPresentationTransition";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { CardSurface } from "../../presentation/CardSurface";
import styles from "./Practice.module.scss";
import { SessionLayout } from "../../primitives/SessionLayout/SessionLayout";
import { autoPronunciationControl, SessionToolbar } from "../../primitives/SessionToolbar";
import { sessionSurfaceFooter } from "../../primitives/SessionSurfaceFooter";
import { useCardPresentationShortcuts } from "../../cardPresentationShortcuts";
import { useFlashcardI18n } from "../../../strings/context";

interface PracticeViewProps {
	session: ActivePracticeSnapshot;
	transition: AnswerPresentationTransition;
	isTransitioning: boolean;
	cardMotion?: CardMotion;
	onEditCard: (deckId: string, cardId: string) => void;
	onDeleteCard: (deckId: string, cardId: string) => void;
	onClose: () => void;
	cardPresentation: CardPresentationSnapshot;
	presentedCard: PresentedCard;
}

export const PracticeView = React.memo(function PracticeView({
	session,
	transition,
	isTransitioning,
	cardMotion,
	onEditCard,
	onDeleteCard,
	onClose,
	cardPresentation,
	presentedCard,
}: PracticeViewProps) {
	const { t } = useFlashcardI18n();
	const { answerVisible: showAnswer, pronunciationWord } = cardPresentation;

	const handleReveal = () => {
		void transition.act({ kind: "card-reveal", reference: session.reference });
	};

	const handleAnswer = (correct: boolean) => {
		void transition.act({
			kind: "practice-answer",
			reference: session.reference,
			correct,
		});
	};

	const handlePrevious = async () => {
		const outcome = await transition.act({
			kind: "practice-previous",
			reference: session.reference,
		});
		if (outcome.kind === "applied") {
			new Notice(t("study.undone"));
		}
	};

	const handleToggleAutoPronunciation = () => {
		void transition.act({
			kind: "card-toggle-auto-pronunciation",
			reference: session.reference,
		});
	};

	const currentCard = session.currentCard;

	const shortcutRootRef = useCardPresentationShortcuts(transition, { onClose });

	if (!currentCard) {
		return (
			<div className="flashcard-complete">
				<div className="flashcard-complete-icon">
					<Loader2 size={28} className="spinning" aria-hidden="true" />
				</div>
				<div>{t("common.loading")}</div>
			</div>
		);
	}

	const progress = session.progress.label;
	const progressPercent = session.progress.percent;
	return (
		<SessionLayout
			rootRef={shortcutRootRef}
			busy={isTransitioning}
			motion={cardMotion}
			header={
				<SessionToolbar
					mode={t("practice.title")}
					busy={isTransitioning}
					deckName={session.originDeck.name}
					progress={progress}
					progressPercent={progressPercent}
					onEdit={() => onEditCard(currentCard.currentDeckId, currentCard.identity)}
					onDelete={() => onDeleteCard(currentCard.currentDeckId, currentCard.identity)}
					onClose={onClose}
					editTitle={t("cardEditor.editCurrentTitle")}
					deleteTitle={t("cardEditor.deleteCurrentTitle")}
					closeTitle={t("practice.exitTitle")}
					autoPronunciation={autoPronunciationControl(
						cardPresentation,
						handleToggleAutoPronunciation,
						t("pronunciation.autoEnable"),
						t("pronunciation.autoDisable"),
					)}
				/>
			}
			footer={sessionSurfaceFooter({
				busy: isTransitioning,
				answerVisible: showAnswer,
				onReveal: handleReveal,
				revealLabel: t("common.showAnswer"),
				shortcutLabel: t("common.space"),
				children: (
					<div
						className={cls(
							"flashcard-practice-response-controls",
							styles.responseControls,
						)}
					>
						<FlashcardButton
							preset="prev"
							icon={RotateCcw}
							iconSize={18}
							onClick={handlePrevious}
							disabled={!session.canPrevious || isTransitioning}
							title={`${t("common.undo")} (Z / Backspace)`}
							aria-label={`${t("common.undo")} (Z / Backspace)`}
						/>
						<div
							className={cls(
								"flashcard-practice-answer-buttons",
								styles.answerButtons,
							)}
						>
							<FlashcardButton
								className={styles.btnWrong}
								size="lg"
								disabled={isTransitioning}
								onClick={() => handleAnswer(false)}
							>
								<span className={styles.btnIcon} aria-hidden="true">
									<X size={18} aria-hidden="true" />
								</span>
								<span className="flashcard-practice-btn-label">
									{t("practice.bad")}
								</span>
								<span className="flashcard-shortcut">
									{t("practice.badShortcut")}
								</span>
							</FlashcardButton>
							<FlashcardButton
								className={styles.btnCorrect}
								size="lg"
								disabled={isTransitioning}
								onClick={() => handleAnswer(true)}
							>
								<span className={styles.btnIcon} aria-hidden="true">
									<Check size={18} aria-hidden="true" />
								</span>
								<span className="flashcard-practice-btn-label">
									{t("practice.good")}
								</span>
								<span className="flashcard-shortcut">
									{t("practice.goodShortcut")}
								</span>
							</FlashcardButton>
						</div>
					</div>
				),
			})}
		>
			<CardSurface
				presented={presentedCard}
				answerVisible={showAnswer}
				pronunciationWord={pronunciationWord}
				sessionDeckName={session.originDeck.name}
			/>
		</SessionLayout>
	);
});
