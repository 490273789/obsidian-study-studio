import { memo, useCallback } from "react";
import { Platform } from "obsidian";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
	ArrowDown,
	ArrowUp,
	Check,
	FileDown,
	FileText,
	GripVertical,
	Keyboard,
	List,
	LoaderCircle,
	Settings,
	TriangleAlert,
} from "lucide-react";
import { cls } from "../../../../../../core/shared/classNames";
import { FlashcardButton } from "../../../../../../core/ui/primitives/Button";
import { FlashcardMenu, type FlashcardMenuItem } from "../../../../../../core/ui/primitives/Menu";
import { useFlashcardI18n } from "../../../../strings/context";
import type { DeckHomeDeckSnapshot, DeckHomeDestination } from "../../../../domain/decks/deckHome";
import { selectDeckCardMetrics } from "../../../homePresentation";
import styles from "../DeckList.module.scss";
import { formatDeckCount } from "../deckCountFormat";

interface DeckCardProps {
	deck: DeckHomeDeckSnapshot;
	isSettingsLocked: boolean;
	isExporting: boolean;
	isExportBusy: boolean;
	language: "zh" | "en";
	isRecentlyDropped: boolean;
	isMenuOpen: boolean;
	canReorder?: boolean;
	canMoveUp?: boolean;
	canMoveDown?: boolean;
	isHeroDeck?: boolean;
	onNavigate: (destination: DeckHomeDestination, deckId: string) => void;
	onExport: (deckId: string) => Promise<void>;
	onOpenSourceFile: (filePath: string) => void;
	onOpenSettings: (deckId: string) => void;
	onMenuOpenChange: (deckId: string, open: boolean) => void;
	onMoveUp?: (deckId: string) => void;
	onMoveDown?: (deckId: string) => void;
}

/** One deck row: owns its drag surface, progress presentation and action menu. */
export const DeckCard = memo(function DeckCard({
	deck,
	isSettingsLocked,
	isExporting,
	isExportBusy,
	language,
	isRecentlyDropped,
	isMenuOpen,
	canReorder = true,
	canMoveUp = false,
	canMoveDown = false,
	isHeroDeck = false,
	onNavigate,
	onExport,
	onOpenSourceFile,
	onOpenSettings,
	onMenuOpenChange,
	onMoveUp,
	onMoveDown,
}: DeckCardProps) {
	const { t } = useFlashcardI18n();
	const { state, learnedCards, progressPercent, isDone } = selectDeckCardMetrics(deck);
	const sortableDisabled = isDone || !canReorder;
	const handleMenuOpenChange = useCallback(
		(open: boolean) => onMenuOpenChange(deck.id, open),
		[deck.id, onMenuOpenChange],
	);
	const {
		attributes,
		isDragging,
		listeners,
		setActivatorNodeRef,
		setNodeRef,
		transform,
		transition,
	} = useSortable({
		id: deck.id,
		disabled: { draggable: sortableDisabled, droppable: sortableDisabled },
	});
	// Keep pickup scale in the same transform as translation: dnd-kit can then
	// exclude it from measurements. Never inherit another slot's size ratio.
	const cardTransform =
		transform || isDragging
			? {
					x: transform?.x ?? 0,
					y: transform?.y ?? 0,
					scaleX: isDragging ? 0.95 : 1,
					scaleY: isDragging ? 0.95 : 1,
				}
			: null;
	const { totalCards, newCards, dueCards } = deck.stats;
	const spellingReady = deck.spelling.ready;
	const mobile = Platform.isMobile;
	const showProgress = state !== "fresh";
	const needsRepair = deck.spelling.enabled && !spellingReady;
	const moreActionsLabel = t("home.deckActions", { deckName: deck.name });

	const showReorderActions = canReorder && (Boolean(onMoveUp) || Boolean(onMoveDown));
	const moreActions: FlashcardMenuItem[] = [
		{
			key: "list",
			label: t("home.list"),
			icon: List,
			onSelect: () => onNavigate("word-list", deck.id),
		},
		{
			key: "settings",
			label: t("home.setting"),
			icon: Settings,
			onSelect: () => onOpenSettings(deck.id),
			disabled: isSettingsLocked,
		},
		{
			key: "source",
			label: t("home.source"),
			icon: FileText,
			onSelect: () => onOpenSourceFile(deck.filePath),
		},
		...(showReorderActions
			? [
					{
						key: "move-up",
						label: t("home.moveUp"),
						icon: ArrowUp,
						onSelect: () => onMoveUp?.(deck.id),
						disabled: !canMoveUp,
						separatorBefore: true,
					},
					{
						key: "move-down",
						label: t("home.moveDown"),
						icon: ArrowDown,
						onSelect: () => onMoveDown?.(deck.id),
						disabled: !canMoveDown,
					},
				]
			: []),
		...(mobile
			? []
			: [
					{
						key: "export",
						label: t("home.exportPdfTitle"),
						icon: FileDown,
						loading: isExporting,
						onSelect: () => void onExport(deck.id),
						disabled: isExportBusy,
						separatorBefore: true,
						title: t("home.exportPdfTitle"),
					},
				]),
	];
	return (
		<article
			ref={sortableDisabled ? undefined : setNodeRef}
			className={cls("flashcard-deck-item", styles.deckItem, isDragging && styles.isDragging)}
			data-deck-id={deck.id}
			data-state={state}
			style={{
				transform: CSS.Transform.toString(cardTransform),
				transition: isDragging || isRecentlyDropped ? "none" : transition,
			}}
		>
			<div className={cls("flashcard-deck-main", styles.deckMain)}>
				{!sortableDisabled ? (
					<button
						type="button"
						ref={setActivatorNodeRef}
						className={cls("fc-sortable-handle", styles.deckSortHandle)}
						{...attributes}
						{...listeners}
						aria-label={t("home.reorderDeck", { deckName: deck.name })}
						title={t("home.reorderDeck", { deckName: deck.name })}
					>
						<GripVertical size={16} aria-hidden="true" />
					</button>
				) : (
					<span className={styles.sortSpacer} aria-hidden="true" />
				)}
				<div className={cls("flashcard-deck-headline", styles.deckHeadline)}>
					<div className={styles.deckNameRow}>
						<button
							type="button"
							className={cls("flashcard-deck-name", styles.deckName)}
							onClick={() => onNavigate("study", deck.id)}
							title={deck.name}
						>
							{deck.name}
						</button>
						{isHeroDeck && (
							<span className={styles.heroDeckTag}>{t("home.heroBadge")}</span>
						)}
						{deck.spelling.enabled && spellingReady && (
							<span
								className={styles.spellingReady}
								title={t("home.spellingReadyTitle")}
							>
								<Keyboard size={11} aria-hidden="true" />
								{t("home.spellingReadyBadge")}
							</span>
						)}
						{isExporting && (
							<output className={styles.exportingStatus} aria-live="polite">
								<LoaderCircle
									size={12}
									className="flashcard-btn-spinner"
									aria-hidden="true"
								/>
								{t("home.exportingPdf")}
							</output>
						)}
					</div>

					{(showProgress || needsRepair) && (
						<div className={cls("flashcard-deck-meta fc-meta", styles.deckMeta)}>
							{showProgress && (
								<>
									<span
										className={cls("fc-meter", styles.deckBar)}
										data-tone={isDone ? "done" : undefined}
										aria-hidden="true"
									>
										<i
											style={{ width: `${progressPercent}%` }}
											data-has-progress={
												learnedCards > 0 ? "true" : undefined
											}
										/>
									</span>
									<span>
										{t("home.deckLearnedProgress", {
											learned: formatDeckCount(language, learnedCards),
											total: formatDeckCount(language, totalCards),
										})}
									</span>
									{deck.studyCount > 0 && (
										<span className={styles.studyCount}>
											{t("home.studyCountValue", {
												count: formatDeckCount(language, deck.studyCount),
											})}
										</span>
									)}
								</>
							)}
							{needsRepair && (
								<button
									type="button"
									className={styles.spellingIssue}
									disabled={isSettingsLocked}
									onClick={() => onOpenSettings(deck.id)}
								>
									<TriangleAlert size={12} aria-hidden="true" />
									{t("home.wordLearningNeedsRepair")}
								</button>
							)}
						</div>
					)}
				</div>
			</div>

			<div className={cls("flashcard-deck-count", styles.deckCounts)}>
				{dueCards > 0 && (
					<span
						className={styles.dueCount}
						title={t("home.dueReviewCount", {
							count: formatDeckCount(language, dueCards),
						})}
					>
						<b className={styles.metricValue}>{formatDeckCount(language, dueCards)}</b>
						<span className={styles.metricLabel}>{t("home.dueShortLabel")}</span>
					</span>
				)}
				{isDone ? (
					<span className={cls("flashcard-deck-done", styles.doneCount)}>
						<Check size={13} aria-hidden="true" />
						{t("home.deckCompleted")}
					</span>
				) : (
					<span
						className={styles.newCount}
						title={t("home.remainingNewCount", {
							count: formatDeckCount(language, newCards),
						})}
					>
						<b className={styles.metricValue}>{formatDeckCount(language, newCards)}</b>
						<span className={styles.metricLabel}>{t("home.newShortLabel")}</span>
					</span>
				)}
			</div>

			<div className={cls("flashcard-deck-side", styles.deckSide)}>
				<div className={cls("flashcard-deck-actions2", styles.deckActions)}>
					<FlashcardButton
						variant="secondary"
						size="md"
						className="flashcard-deck-action-study"
						aria-label={t("home.studyDeck", {
							action: isDone ? t("home.review") : t("home.study"),
							deck: deck.name,
						})}
						onClick={() => onNavigate("study", deck.id)}
						title={isDone ? t("home.review") : t("home.studyModeTitle")}
					>
						<span>{isDone ? t("home.review") : t("home.study")}</span>
					</FlashcardButton>
					<FlashcardButton
						variant="ghost"
						size="md"
						className="flashcard-deck-action-practice"
						aria-label={t("home.practiceDeck", { deck: deck.name })}
						onClick={() => onNavigate("practice", deck.id)}
						title={t("home.practiceModeTitle")}
					>
						<span>{t("home.practice")}</span>
					</FlashcardButton>
					<FlashcardMenu
						items={moreActions}
						triggerTitle={moreActionsLabel}
						triggerCloseTitle={t("home.closeDeckActions", { deckName: deck.name })}
						ariaLabel={moreActionsLabel}
						triggerClassName={cls("flashcard-deck-action-more", styles.actionMore)}
						open={isMenuOpen}
						onOpenChange={handleMenuOpenChange}
						presentation="floating"
					/>
				</div>
			</div>
		</article>
	);
});
