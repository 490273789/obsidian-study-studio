import React, { memo, useCallback, useId, useState } from "react";
import {
	ArrowRight,
	BookOpen,
	CircleCheck,
	ChevronDown,
	ChevronRight,
	Dices,
	ListOrdered,
	Lock,
	Play,
	Plus,
	Repeat2,
	Target,
} from "lucide-react";
import type { CardDirection, Deck, StudyDayInfo } from "../../../../../core/shared/types";
import type { SessionStartRequest } from "../../../domain/sessions/sessionLifecycle";
import type { StudySetupPlan } from "../../../domain/sessions/sessionPlanner";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { useFlashcardI18n } from "../../../strings/context";
import { SetupControlGroup, SetupSelector } from "../../../../../core/ui/primitives/SetupSelector";
import { SetupPage, setupStyles } from "../../primitives/SetupPage/SetupPage";
import { formatDeckCount } from "../Home/deckCountFormat";
import styles from "./StudySetup.module.scss";

interface StudySetupProps {
	deck: Deck;
	plan: StudySetupPlan;
	defaultDirection?: CardDirection;
	spellingEnabled: boolean;
	onStartSession: (request: SessionStartRequest) => void;
	onOpenPractice?: () => void;
	onOpenAddCard?: () => void;
	onBack: () => void;
}

interface StudyDayRowProps {
	deckId: string;
	day: StudyDayInfo;
	direction: CardDirection;
	spellingEnabled: boolean;
	onStartSession: (request: SessionStartRequest) => void;
}

export const StudyDayRow = memo(function StudyDayRow({
	deckId,
	day,
	direction,
	spellingEnabled,
	onStartSession,
}: StudyDayRowProps) {
	const { language, t } = useFlashcardI18n();
	const handleReview = useCallback(() => {
		onStartSession({
			mode: "practice",
			deckId,
			direction,
			selection: {
				kind: "study-day",
				dayIndex: day.dayIndex,
				studyOrder: "random",
			},
		});
	}, [day.dayIndex, deckId, direction, onStartSession]);

	const handleSpelling = useCallback(() => {
		onStartSession({
			mode: "spelling",
			deckId,
			selection: {
				kind: "study-day",
				dayIndex: day.dayIndex,
			},
		});
	}, [day.dayIndex, deckId, onStartSession]);

	const state = day.isCompleted ? "done" : day.isCurrent ? "active" : "fresh";
	const progress =
		day.totalCards > 0 ? Math.min(100, (day.studiedCards / day.totalCards) * 100) : 0;
	const dayNumber = day.dayIndex + 1;

	return (
		<div className={styles.dayRow} data-state={state}>
			<div className={styles.dayMain}>
				<span className={styles.dayBadge} aria-hidden="true">
					{day.isCompleted ? (
						<CircleCheck size={16} />
					) : day.isCurrent ? (
						<Target size={16} />
					) : (
						<Lock size={16} />
					)}
				</span>
				<span className={styles.dayTitle}>{t("study.day", { day: dayNumber })}</span>
				{day.isCurrent ? (
					<span className={styles.todayPill}>{t("study.today")}</span>
				) : !day.isCompleted ? (
					<span className={styles.dayStatus}>{t("setup.dayLocked")}</span>
				) : null}
			</div>
			<div className={styles.dayProgress}>
				<span
					className="fc-meter"
					aria-hidden="true"
					data-tone={day.isCompleted ? "done" : undefined}
				>
					<i style={{ width: `${progress}%` }} />
				</span>
				<span className={styles.dayCount}>
					{t("study.planNewProgress", {
						studied: formatDeckCount(language, day.studiedCards),
						total: formatDeckCount(language, day.totalCards),
					})}
				</span>
			</div>
			{day.isCompleted && (
				<div className={styles.dayActions}>
					<FlashcardButton
						variant="neutral"
						size="sm"
						aria-label={t("study.reviewDayAria", { day: dayNumber })}
						onClick={handleReview}
					>
						{t("study.review")}
					</FlashcardButton>
					{spellingEnabled && (
						<FlashcardButton
							variant="ghost"
							size="sm"
							aria-label={t("study.spellingDayAria", { day: dayNumber })}
							title={t("home.spellingModeTitle")}
							onClick={handleSpelling}
						>
							{t("home.spelling")}
						</FlashcardButton>
					)}
				</div>
			)}
		</div>
	);
});

interface StudyPlanProps {
	deckId: string;
	plan: StudySetupPlan;
	direction: CardDirection;
	spellingEnabled: boolean;
	onStartSession: (request: SessionStartRequest) => void;
}

export function StudyPlan({
	deckId,
	plan,
	direction,
	spellingEnabled,
	onStartSession,
}: StudyPlanProps) {
	const { language, t } = useFlashcardI18n();
	const id = useId();
	const [completedOpen, setCompletedOpen] = useState(false);
	const [upcomingOpen, setUpcomingOpen] = useState(false);
	const currentDays = plan.dayList.filter((day) => day.isCurrent);
	const completed = plan.dayList.filter((day) => day.isCompleted);
	const upcoming = plan.dayList.filter((day) => !day.isCompleted && !day.isCurrent);
	const renderDay = (day: StudyDayInfo) => (
		<StudyDayRow
			key={day.dayIndex}
			deckId={deckId}
			day={day}
			direction={direction}
			spellingEnabled={spellingEnabled}
			onStartSession={onStartSession}
		/>
	);
	if (plan.dayList.length === 0) return null;
	return (
		<section className={styles.plan} aria-labelledby={`${id}-title`}>
			<div className={styles.panelHeading}>
				<h2 id={`${id}-title`}>{t("study.studyPlan")}</h2>
				<span>
					{t("study.planSubtitle", {
						completed: formatDeckCount(language, plan.completedDays),
						total: formatDeckCount(language, plan.dayList.length),
					})}
				</span>
			</div>
			{currentDays.length > 0 && (
				<div className={styles.dayList}>{currentDays.map(renderDay)}</div>
			)}
			{completed.length > 0 && (
				<div className={styles.planCollapseGroup}>
					<button
						type="button"
						className={styles.planToggle}
						aria-expanded={completedOpen}
						aria-controls={`${id}-completed`}
						onClick={() => setCompletedOpen((open) => !open)}
					>
						{completedOpen ? (
							<ChevronDown size={15} aria-hidden="true" />
						) : (
							<ChevronRight size={15} aria-hidden="true" />
						)}
						<span>{t("setup.completedDays", { count: completed.length })}</span>
						<span className={styles.planToggleHint}>
							{t("study.completedDaysHint")}
						</span>
					</button>
					<div
						id={`${id}-completed`}
						hidden={!completedOpen}
						className={completedOpen ? styles.planCollapseBody : undefined}
					>
						{completedOpen && completed.map(renderDay)}
					</div>
				</div>
			)}
			{upcoming.length > 0 && (
				<div className={styles.planCollapseGroup}>
					<button
						type="button"
						className={styles.planToggle}
						aria-expanded={upcomingOpen}
						aria-controls={`${id}-upcoming`}
						onClick={() => setUpcomingOpen((open) => !open)}
					>
						{upcomingOpen ? (
							<ChevronDown size={15} aria-hidden="true" />
						) : (
							<ChevronRight size={15} aria-hidden="true" />
						)}
						<span>{t("setup.upcomingDays", { count: upcoming.length })}</span>
					</button>
					<div
						id={`${id}-upcoming`}
						hidden={!upcomingOpen}
						className={upcomingOpen ? styles.planCollapseBody : undefined}
					>
						{upcomingOpen && upcoming.map(renderDay)}
					</div>
				</div>
			)}
		</section>
	);
}

export const StudySetup = React.memo(function StudySetup({
	deck,
	plan,
	defaultDirection = "normal",
	spellingEnabled,
	onStartSession,
	onOpenPractice,
	onOpenAddCard,
	onBack,
}: StudySetupProps) {
	const { language, t } = useFlashcardI18n();
	const [studyOrder, setStudyOrder] = useState<"sequential" | "random">(plan.defaultStudyOrder);
	const [direction, setDirection] = useState<CardDirection>(defaultDirection);

	const {
		dayList,
		todayNewCount,
		todayReviewCount,
		allCompleted,
		hasAnythingToStudy,
		todayTotal,
	} = plan;

	const isEmptyDeck = deck.cards.length === 0;
	const canStartStudy = hasAnythingToStudy;
	const canGoPractice = !canStartStudy && !isEmptyDeck && Boolean(onOpenPractice);
	const canAddCard = isEmptyDeck && Boolean(onOpenAddCard);
	const isStartDisabled = !canStartStudy && !canGoPractice && !canAddCard;

	const handleMainStart = useCallback(() => {
		if (canStartStudy) {
			onStartSession({
				mode: "study",
				deckId: deck.id,
				studyOrder,
				direction,
			});
			return;
		}
		if (canGoPractice) {
			onOpenPractice?.();
			return;
		}
		if (canAddCard) {
			onOpenAddCard?.();
		}
	}, [
		canAddCard,
		canGoPractice,
		canStartStudy,
		deck.id,
		direction,
		onOpenAddCard,
		onOpenPractice,
		onStartSession,
		studyOrder,
	]);

	const startLabel = canStartStudy
		? allCompleted
			? t("study.startReview")
			: t("study.startStudy")
		: canGoPractice
			? t("setup.goToPractice")
			: isEmptyDeck
				? t("cardEditor.addCardTitle")
				: t("study.tasksCompletedButton");

	const startIcon = canStartStudy
		? Play
		: canGoPractice
			? ArrowRight
			: isEmptyDeck
				? Plus
				: CircleCheck;

	const meta = isEmptyDeck ? (
		<span>{t("setup.emptyDeckHint")}</span>
	) : !canStartStudy ? (
		<span>{allCompleted ? t("study.allDoneNoDue") : t("study.todayDoneHint")}</span>
	) : (
		<>
			<span>{t("setup.fsrsTracked")}</span>
			{todayReviewCount > 0 && (
				<span>
					{t("setup.reviewCards", { count: formatDeckCount(language, todayReviewCount) })}
				</span>
			)}
			{todayNewCount > 0 && (
				<span>
					{t("setup.newCards", { count: formatDeckCount(language, todayNewCount) })}
				</span>
			)}
		</>
	);

	const summary = canStartStudy ? (
		<>
			{t(studyOrder === "random" ? "study.randomOrder" : "study.sequentialOrder")} ·{" "}
			{t(direction === "normal" ? "mode.normal" : "mode.reversed")}
		</>
	) : undefined;

	const headerRight =
		!isEmptyDeck && onOpenPractice ? (
			<FlashcardButton
				variant="ghost"
				size="sm"
				trailingIcon={ArrowRight}
				onClick={onOpenPractice}
			>
				{t("home.practice")}
			</FlashcardButton>
		) : undefined;

	return (
		<SetupPage
			icon={BookOpen}
			title={t("home.study")}
			headerRight={headerRight}
			deck={deck}
			count={todayTotal}
			countLabel={t("setup.todayCards")}
			countUnit={t("setup.cardUnit")}
			meta={meta}
			summary={summary}
			startLabel={startLabel}
			startIcon={startIcon}
			hideShortcut={!canStartStudy}
			disabled={isStartDisabled}
			onStart={handleMainStart}
			onBack={onBack}
			afterAction={
				dayList.length > 0 ? (
					<StudyPlan
						deckId={deck.id}
						plan={plan}
						direction={direction}
						spellingEnabled={spellingEnabled}
						onStartSession={onStartSession}
					/>
				) : undefined
			}
		>
			{canStartStudy && (
				<div className={setupStyles.setupCard}>
					<SetupControlGroup
						title={t("study.studyOrder")}
						note={
							studyOrder === "random"
								? t("study.randomNote")
								: t("study.sequentialNote")
						}
					>
						<SetupSelector
							value={studyOrder}
							ariaLabel={t("study.studyOrder")}
							options={[
								{
									value: "sequential",
									label: t("study.sequentialOrder"),
									icon: ListOrdered,
								},
								{
									value: "random",
									label: t("study.randomOrder"),
									icon: Dices,
								},
							]}
							onChange={setStudyOrder}
						/>
					</SetupControlGroup>

					<SetupControlGroup
						title={t("mode.direction")}
						note={
							direction === "normal" ? t("mode.normalNote") : t("mode.reversedNote")
						}
					>
						<SetupSelector
							value={direction}
							ariaLabel={t("mode.direction")}
							options={[
								{
									value: "normal",
									label: t("mode.normal"),
									icon: ArrowRight,
								},
								{
									value: "reversed",
									label: t("mode.reversed"),
									icon: Repeat2,
								},
							]}
							onChange={setDirection}
						/>
					</SetupControlGroup>
				</div>
			)}
		</SetupPage>
	);
});
