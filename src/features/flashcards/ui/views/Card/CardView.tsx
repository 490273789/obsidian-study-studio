import type { CardMotion } from "../../answerPresentationTransition";
import React, { useMemo, useState } from "react";
import { FastForward, Keyboard, PartyPopper, RotateCcw, X } from "lucide-react";
import { Notice } from "obsidian";
import { cls } from "../../../../../core/shared/classNames";
import type { RatingButton, StudyRating } from "../../../../../core/shared/types";
import { getLocalizedRatingButtons } from "../../../strings";
import type { ActiveStudySnapshot } from "../../../domain/sessions/sessionLifecycle";
import { extractSpellingWord } from "../../../domain/cards/spellingWord";
import type {
	AnswerPresentationTransition,
	CardPresentationSnapshot,
	PresentedCard,
} from "../../answerPresentationTransition";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { ModalSurface } from "../../../../../core/ui/primitives/Modal/Modal";
import { SessionLayout } from "../../primitives/SessionLayout/SessionLayout";
import { autoPronunciationControl, SessionToolbar } from "../../primitives/SessionToolbar";
import { sessionSurfaceFooter } from "../../primitives/SessionSurfaceFooter";
import { useCardPresentationShortcuts } from "../../cardPresentationShortcuts";
import { useFlashcardI18n } from "../../../strings/context";
import { CardSurface } from "../../presentation/CardSurface";
import styles from "./CardView.module.scss";

const RATING_CLASSES: Record<StudyRating, string> = {
	1: styles.rating1,
	2: styles.rating2,
	3: styles.rating3,
	4: styles.rating4,
	5: styles.rating5,
};

interface CardViewProps {
	session: ActiveStudySnapshot;
	transition: AnswerPresentationTransition;
	isTransitioning: boolean;
	cardMotion?: CardMotion;
	onComplete: () => void;
	onEditCard: (deckId: string, cardId: string) => void;
	onDeleteCard: (deckId: string, cardId: string) => void;
	onOpenDeckSettings?: (deckId: string) => void;
	onClose: () => void;
	cardPresentation: CardPresentationSnapshot;
	presentedCard: PresentedCard;
}

export const CardView = React.memo(function CardView({
	session,
	transition,
	isTransitioning,
	cardMotion,
	onComplete,
	onEditCard,
	onDeleteCard,
	onOpenDeckSettings,
	onClose,
	cardPresentation,
	presentedCard,
}: CardViewProps) {
	const { t, language } = useFlashcardI18n();
	const { answerVisible: showAnswer, pronunciationWord } = cardPresentation;
	const [feedbackState, setFeedbackState] = useState<{
		key: string;
		rating: StudyRating;
	} | null>(null);
	const [saveError, setSaveError] = useState<{
		key: string;
		kind: "rate" | "undo";
		rating?: StudyRating;
	} | null>(null);
	const [showShortcuts, setShowShortcuts] = useState(false);

	const selectedRating =
		feedbackState && feedbackState.key === presentedCard.presentationKey
			? feedbackState.rating
			: null;
	const currentSaveError =
		saveError && saveError.key === presentedCard.presentationKey ? saveError : null;

	const handleRate = async (rating: StudyRating) => {
		setSaveError(null);
		setFeedbackState({ key: presentedCard.presentationKey, rating });
		const outcome = await transition.act({
			kind: "study-answer",
			reference: session.reference,
			rating,
		});
		if (outcome.kind === "applied") {
			if (outcome.studyCompleted) onComplete();
		} else if (outcome.kind === "failed") {
			setFeedbackState(null);
			setSaveError({ key: presentedCard.presentationKey, kind: "rate", rating });
		} else {
			setFeedbackState(null);
		}
	};

	const handleReveal = () => {
		void transition.act({ kind: "card-reveal", reference: session.reference });
	};

	const handleToggleAutoPronunciation = () => {
		void transition.act({
			kind: "card-toggle-auto-pronunciation",
			reference: session.reference,
		});
	};

	const notifyUndone = () => {
		const rawFront = session.currentCard?.front ?? "";
		const snippet = rawFront.replace(/\s+/g, " ").trim().slice(0, 24);
		new Notice(snippet ? t("study.undoneCard", { card: snippet }) : t("study.undone"));
	};

	const handlePrevious = async () => {
		setSaveError(null);
		const outcome = await transition.act({
			kind: "study-previous",
			reference: session.reference,
		});
		if (outcome.kind === "applied") {
			notifyUndone();
		} else if (outcome.kind === "failed") {
			setSaveError({ key: presentedCard.presentationKey, kind: "undo" });
		}
	};

	const currentCard = session.currentCard;
	const intervalPreviews = session.intervalPreviews;
	const ratingButtons = useMemo(
		() => getLocalizedRatingButtons(language, intervalPreviews),
		[language, intervalPreviews],
	);
	const scheduledDays = (rating: 2 | 3 | 4 | 5, fallback: number) =>
		intervalPreviews?.[rating] ?? fallback;
	const hasPronounceableWord = useMemo(() => {
		if (!currentCard) return false;
		const text = session.direction === "reversed" ? currentCard.back : currentCard.front;
		return Boolean(extractSpellingWord(text));
	}, [currentCard, session.direction]);

	const shortcutRootRef = useCardPresentationShortcuts(transition, {
		onClose,
		onStudyComplete: onComplete,
		onStudyRated: (rating) => {
			setSaveError(null);
			setFeedbackState({ key: presentedCard.presentationKey, rating });
		},
		onStudyRateFailed: (rating) => {
			setFeedbackState(null);
			setSaveError({ key: presentedCard.presentationKey, kind: "rate", rating });
		},
		onStudyRateCleared: () => setFeedbackState(null),
		onStudyUndone: notifyUndone,
		onStudyUndoFailed: () => setSaveError({ key: presentedCard.presentationKey, kind: "undo" }),
	});

	// Check if session is complete
	if (!currentCard) {
		return (
			<main className="flashcard-complete">
				<div className="flashcard-complete-icon">
					<PartyPopper size={48} aria-hidden="true" />
				</div>
				<h1 className="flashcard-complete-title">{t("study.completeTitle")}</h1>
				<p className="flashcard-complete-meta">
					{t("study.answers", {
						deckName: session.originDeck.name,
						totalReviews: session.progress.completed,
					})}
				</p>
				<FlashcardButton variant="primary" onClick={onClose}>
					{t("study.backToDeck")}
				</FlashcardButton>
			</main>
		);
	}

	const renderRatingButton = (btn: RatingButton) => {
		const isSelected = selectedRating === btn.rating;
		const isDimmed = selectedRating !== null && !isSelected;
		const isMastered = btn.rating === 5;
		return (
			<FlashcardButton
				key={btn.rating}
				size={isMastered ? "sm" : "lg"}
				icon={isMastered ? FastForward : undefined}
				iconSize={isMastered ? 14 : undefined}
				className={cls(styles.ratingBtn, RATING_CLASSES[btn.rating])}
				data-selected-rating={isSelected ? "true" : undefined}
				data-dimmed={isDimmed ? "true" : undefined}
				disabled={isTransitioning}
				onClick={() => void handleRate(btn.rating)}
				title={
					btn.rating === 3
						? `${btn.label} (${t("common.space")} / 3)`
						: `${btn.label} (${btn.shortcut})`
				}
				aria-label={[
					btn.label,
					btn.intervalDesc,
					btn.rating === 3 ? `${t("common.space")} / 3` : btn.shortcut,
				]
					.filter(Boolean)
					.join(", ")}
			>
				<span className={cls("flashcard-rating-label", styles.ratingLabel)}>
					{btn.label}
				</span>
				<span className={styles.ratingMeta}>
					{btn.intervalDesc && (
						<span
							className={cls("flashcard-rating-duration", styles.ratingIntervalText)}
						>
							{btn.intervalDesc}
						</span>
					)}
					<span
						className={cls("flashcard-rating-interval", styles.ratingKey)}
						aria-hidden="true"
					>
						{btn.shortcut}
					</span>
				</span>
			</FlashcardButton>
		);
	};

	const undoButton = (
		<FlashcardButton
			variant={showAnswer ? "ghost" : "neutral"}
			size="sm"
			icon={RotateCcw}
			iconSize={15}
			className={styles.undoBtn}
			onClick={handlePrevious}
			disabled={!session.canPrevious || isTransitioning}
			title={`${t("common.undo")} (Z / Backspace)`}
			aria-label={`${t("common.undo")} (Z / Backspace)`}
		>
			<span className={styles.undoLabel}>{t("common.undo")}</span>
			<span className={styles.undoShortcut} aria-hidden="true">
				Z
			</span>
		</FlashcardButton>
	);

	const progress = session.progress;
	const completedPercent =
		progress.total > 0
			? (Math.min(Math.max(progress.completed, 0), progress.total) / progress.total) * 100
			: 0;
	const repeatCount = session.repeatCount ?? 0;
	const repeatBadge =
		repeatCount > 0 ? t("study.repeatBadge", { count: repeatCount }) : undefined;

	return (
		<>
			<SessionLayout
				rootRef={shortcutRootRef}
				busy={isTransitioning}
				motion={cardMotion}
				header={
					<SessionToolbar
						mode={t("study.title")}
						busy={isTransitioning}
						deckName={session.originDeck.name}
						progress={progress.label}
						progressTitle={t("study.progressDetail", {
							current: progress.current,
							completed: progress.completed,
							total: progress.total,
						})}
						progressPercent={completedPercent}
						repeatBadge={repeatBadge}
						extraActions={
							<FlashcardButton
								preset="icon"
								icon={Keyboard}
								iconSize={15}
								size="sm"
								disabled={isTransitioning}
								onClick={() => setShowShortcuts(true)}
								title={t("study.shortcutsTitle")}
								aria-label={t("study.shortcutsTitle")}
							/>
						}
						extraMenuItems={[
							{
								key: "shortcuts",
								label: t("study.shortcutsTitle"),
								icon: Keyboard,
								onSelect: () => setShowShortcuts(true),
							},
						]}
						onEdit={() => onEditCard(currentCard.currentDeckId, currentCard.identity)}
						onDelete={() =>
							onDeleteCard(currentCard.currentDeckId, currentCard.identity)
						}
						onClose={onClose}
						editTitle={t("cardEditor.editCurrentTitle")}
						deleteTitle={t("cardEditor.deleteCurrentTitle")}
						closeTitle={`${t("study.exitTitle")} (Esc)`}
						autoPronunciation={autoPronunciationControl(
							cardPresentation,
							handleToggleAutoPronunciation,
							t("pronunciation.autoEnable"),
							t("pronunciation.autoDisable"),
						)}
						pronunciationHint={
							!cardPresentation.pronunciationEnabled && hasPronounceableWord
								? {
										label: t("study.pronunciationHint"),
										title: t("study.pronunciationHintNotice"),
										onClick: () => {
											if (onOpenDeckSettings) {
												onOpenDeckSettings(currentCard.currentDeckId);
											} else {
												new Notice(t("study.pronunciationHintNotice"));
											}
										},
									}
								: undefined
						}
					/>
				}
				footer={
					<div className={styles.footerStack}>
						{sessionSurfaceFooter({
							busy: isTransitioning,
							answerVisible: showAnswer,
							onReveal: handleReveal,
							revealLabel: t("common.showAnswer"),
							shortcutLabel: t("common.space"),
							leadingAction: undoButton,
							children: (
								<div className={styles.responseControls}>
									{undoButton}
									{ratingButtons.map(renderRatingButton)}
								</div>
							),
						})}
						{currentSaveError ? (
							<div className={styles.inlineErrorBanner} role="alert">
								<span>
									{t(
										currentSaveError.kind === "undo"
											? "study.undoFailed"
											: "study.saveFailed",
									)}
								</span>
								<FlashcardButton
									variant="neutral"
									size="sm"
									disabled={isTransitioning}
									onClick={() => {
										if (currentSaveError.kind === "undo") {
											void handlePrevious();
										} else if (currentSaveError.rating !== undefined) {
											void handleRate(currentSaveError.rating);
										}
									}}
								>
									{t("study.retry")}
								</FlashcardButton>
							</div>
						) : (
							<output
								className={styles.commitFeedbackSlot}
								aria-live="polite"
								aria-atomic="true"
							>
								{selectedRating === 1 && (
									<div className={styles.commitFeedback} data-tone="repeat">
										{t("study.queuedRepeat")}
									</div>
								)}
								{selectedRating === 2 && (
									<div className={styles.commitFeedback} data-tone="hard">
										{t("study.scheduledHard", {
											days: scheduledDays(2, 1),
										})}
									</div>
								)}
								{selectedRating === 3 && (
									<div className={styles.commitFeedback} data-tone="good">
										{t("study.scheduledGood", {
											days: scheduledDays(3, 3),
										})}
									</div>
								)}
								{selectedRating === 4 && (
									<div className={styles.commitFeedback} data-tone="easy">
										{t("study.scheduledEasy", {
											days: scheduledDays(4, 12),
										})}
									</div>
								)}
								{selectedRating === 5 && (
									<div className={styles.commitFeedback} data-tone="mastered">
										{t("study.scheduledEffortless", {
											days: scheduledDays(5, 36),
										})}
									</div>
								)}
							</output>
						)}
					</div>
				}
			>
				<CardSurface
					presented={presentedCard}
					answerVisible={showAnswer}
					pronunciationWord={pronunciationWord}
					sessionDeckName={session.originDeck.name}
					liveRegionPaused={isTransitioning || selectedRating !== null}
				/>
			</SessionLayout>
			{showShortcuts && (
				<ModalSurface
					onRequestClose={() => setShowShortcuts(false)}
					labelledBy="fc-study-shortcuts-title"
				>
					{({ requestClose, initialFocusProps }) => (
						<>
							<div className="flashcard-modal-header">
								<h2 id="fc-study-shortcuts-title" className="flashcard-modal-title">
									{t("study.shortcutsTitle")}
								</h2>
								<FlashcardButton
									preset="icon"
									icon={X}
									onClick={requestClose}
									aria-label={t("common.close")}
									title={t("common.close")}
									{...initialFocusProps}
								/>
							</div>
							<div className="flashcard-modal-body">
								<ul className={styles.shortcutModalList}>
									<li className={styles.shortcutModalRow}>
										<span>{t("study.shortcutReveal")}</span>
										<span className={styles.shortcutModalKeys}>
											<kbd className="fc-kbd">{t("common.space")}</kbd>
										</span>
									</li>
									<li className={styles.shortcutModalRow}>
										<span>{t("study.shortcutRatings")}</span>
										<span className={styles.shortcutModalKeyGrid}>
											<span className={styles.shortcutModalKeyPair}>
												<kbd className="fc-kbd">1</kbd>
												<span>{t("ratings.again")}</span>
											</span>
											<span className={styles.shortcutModalKeyPair}>
												<kbd className="fc-kbd">2</kbd>
												<span>{t("ratings.hard")}</span>
											</span>
											<span className={styles.shortcutModalKeyPair}>
												<kbd className="fc-kbd">3</kbd>
												<kbd className="fc-kbd">{t("common.space")}</kbd>
												<span>{t("ratings.good")}</span>
											</span>
											<span className={styles.shortcutModalKeyPair}>
												<kbd className="fc-kbd">4</kbd>
												<span>{t("ratings.easy")}</span>
											</span>
										</span>
									</li>
									<li className={styles.shortcutModalRow}>
										<span>{t("study.shortcutMastered")}</span>
										<span className={styles.shortcutModalKeys}>
											<kbd className="fc-kbd">5</kbd>
										</span>
									</li>
									<li className={styles.shortcutModalRow}>
										<span>{t("study.shortcutUndo")}</span>
										<span className={styles.shortcutModalKeys}>
											<kbd className="fc-kbd">Z</kbd>
											<kbd className="fc-kbd">Backspace</kbd>
										</span>
									</li>
									<li className={styles.shortcutModalRow}>
										<span>{t("study.shortcutPronounce")}</span>
										<span className={styles.shortcutModalKeys}>
											<kbd className="fc-kbd">R</kbd>
										</span>
									</li>
									<li className={styles.shortcutModalRow}>
										<span>{t("study.shortcutExit")}</span>
										<span className={styles.shortcutModalKeys}>
											<kbd className="fc-kbd">Esc</kbd>
										</span>
									</li>
								</ul>
							</div>
						</>
					)}
				</ModalSurface>
			)}
		</>
	);
});
