import React, { useCallback, useEffect, useId, useMemo, useState } from "react";
import { rectSortingStrategy } from "@dnd-kit/sortable";
import {
	ReorderableList,
	useSortableInteraction,
} from "../../../../../core/ui/primitives/Sortable/Sortable";
import {
	BookOpen,
	ArrowRight,
	ChartNoAxesColumn,
	ChevronDown,
	ChevronRight,
	Inbox,
	Plus,
	RefreshCcw,
	Settings,
	Sparkles,
	Trophy,
} from "lucide-react";
import {
	isDeckSettingsLocked,
	type DeckHome,
	type DeckHomeDeckSnapshot,
	type DeckHomeDestination,
	type DeckHomeSnapshot,
} from "../../../domain/decks/deckHome";
import { getStudyPlanSummary } from "../../../domain/sessions/studyPlanSummary";
import type { WorkbenchFeatureShortcut } from "../../../../../core/host/workbench";
import { cls } from "../../../../../core/shared/classNames";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { FlashcardHeader } from "../../../../../core/ui/primitives/Header";
import { DeckSettingsModal } from "../DeckSettings";
import { useFlashcardI18n } from "../../../strings/context";
import { selectContinueDeck, selectDeckVisualState } from "../../homePresentation";
import { DeckCard } from "./DeckCard/DeckCard";
import { formatDeckCount } from "./deckCountFormat";
import styles from "./DeckList.module.scss";
import { LearningFootprint } from "./LearningFootprint";

// ── DeckList ─────────────────────────────────────────────────────────────────

interface DeckListProps {
	snapshot: DeckHomeSnapshot;
	home: DeckHome;
	ownerId: string;
	onNavigate: (destination: DeckHomeDestination, deckId: string) => void;
	onRequestMigration: (deckId?: string) => Promise<boolean>;
	onOpenSourceFile: (filePath: string) => void;
	onOpenStats: () => void;
	onOpenSettings: () => void;
	onOpenAddCard: () => void;
	onOpenChallenge?: () => void;
	shortcuts: readonly WorkbenchFeatureShortcut[];
}

export const DeckList = React.memo(function DeckList({
	snapshot,
	home,
	ownerId,
	onNavigate,
	onRequestMigration,
	onOpenSourceFile,
	onOpenStats,
	onOpenSettings,
	onOpenAddCard,
	onOpenChallenge,
	shortcuts,
}: DeckListProps) {
	const { t, language } = useFlashcardI18n();
	const isLoading = snapshot.mutation.kind === "refreshing";
	const completedGroupId = useId();
	const headerActionsId = `${completedGroupId}-header-actions`;
	const isMutationBusy = snapshot.mutation.kind !== "idle";
	const isMigrating =
		snapshot.mutation.kind === "preparing-migration" ||
		snapshot.mutation.kind === "awaiting-confirmation" ||
		snapshot.mutation.kind === "migrating";
	const draft = snapshot.settingsDraft?.ownerId === ownerId ? snapshot.settingsDraft : null;
	const [recentlyDroppedDeckId, setRecentlyDroppedDeckId] = useState<string | null>(null);
	const [openMenuDeckId, setOpenMenuDeckId] = useState<string | null>(null);
	const [isCompletedGroupOpen, setIsCompletedGroupOpen] = useState(false);
	const [isHeaderCollapsed, setIsHeaderCollapsed] = useState(true);
	useEffect(() => {
		if (recentlyDroppedDeckId === null) return;
		const frame = requestAnimationFrame(() => setRecentlyDroppedDeckId(null));
		return () => cancelAnimationFrame(frame);
	}, [recentlyDroppedDeckId]);

	const handleToggleHeader = useCallback(() => {
		setIsHeaderCollapsed((current) => !current);
	}, []);

	const handleMenuOpenChange = useCallback((deckId: string, open: boolean) => {
		setOpenMenuDeckId((current) => (open ? deckId : current === deckId ? null : current));
	}, []);

	/**
	 * Finished decks leave the sortable list so the working set stays readable.
	 * The split is presentation only: `deckOrder` still holds every deck id, and
	 * the reorder action writes the working set back with the finished
	 * decks appended in their existing order.
	 */
	const { sortableRows, completedRows, completedDueCards } = useMemo(() => {
		const active: DeckHomeDeckSnapshot[] = [];
		const fresh: DeckHomeDeckSnapshot[] = [];
		const completed: DeckHomeDeckSnapshot[] = [];
		let dueCards = 0;
		for (const deck of snapshot.decks) {
			const state = selectDeckVisualState(deck);
			if (state === "done") {
				completed.push(deck);
				dueCards += deck.stats.dueCards;
			} else if (state === "active" || deck.stats.dueCards > 0) {
				active.push(deck);
			} else {
				fresh.push(deck);
			}
		}
		return {
			sortableRows: [...active, ...fresh],
			completedRows: completed,
			completedDueCards: dueCards,
		};
	}, [snapshot.decks]);
	const visibleOpenMenuDeckId = snapshot.decks.some((deck) => deck.id === openMenuDeckId)
		? openMenuDeckId
		: null;

	const sortableDeckIds = useMemo(() => sortableRows.map((deck) => deck.id), [sortableRows]);
	const completedDeckIds = useMemo(() => completedRows.map((deck) => deck.id), [completedRows]);
	const { interaction: sorting, snapshot: sortingSnapshot } = useSortableInteraction({
		items: sortableDeckIds,
		disabled: visibleOpenMenuDeckId !== null,
		optimistic: true,
		onMove: async ({ activeId, items }) => {
			setRecentlyDroppedDeckId(activeId);
			await home.act({ kind: "reorder", deckIds: [...items, ...completedDeckIds] });
		},
	});
	const visibleDeckIds = sortingSnapshot.items;
	const visibleRows = useMemo(
		() => orderDeckRows(sortableRows, visibleDeckIds),
		[sortableRows, visibleDeckIds],
	);
	const { activeRows, freshRows } = useMemo(() => {
		const active: DeckHomeDeckSnapshot[] = [];
		const fresh: DeckHomeDeckSnapshot[] = [];
		for (const deck of visibleRows) {
			if (selectDeckVisualState(deck) === "active" || deck.stats.dueCards > 0) {
				active.push(deck);
			} else {
				fresh.push(deck);
			}
		}
		return { activeRows: active, freshRows: fresh };
	}, [visibleRows]);
	const handleCloseModal = useCallback(() => {
		void home.act({ kind: "cancel-settings", ownerId });
	}, [home, ownerId]);

	const handleExportDeck = useCallback(
		async (deckId: string) => {
			await home.act({ kind: "export", deckId });
		},
		[home],
	);

	const handleOpenDeckSettings = useCallback(
		(deckId: string) => {
			void home.act({ kind: "open-settings", ownerId, deckId });
		},
		[home, ownerId],
	);

	const nextDeck = useMemo(() => selectContinueDeck(snapshot.decks), [snapshot.decks]);
	const todayPlan = nextDeck
		? getStudyPlanSummary(nextDeck.stats, nextDeck.effectiveStudySettings)
		: null;
	const allNewCardsLearned = snapshot.totals.newCards === 0;
	const count = (value: number) => formatDeckCount(language, value);
	const deckCount = (value: number) => t("home.deckCountValue", { count: count(value) });
	const renderDeck = (deck: DeckHomeDeckSnapshot) => (
		<DeckCard
			key={deck.id}
			deck={deck}
			isSettingsLocked={isDeckSettingsLocked(snapshot.settingsDraft, deck.id, ownerId)}
			isExporting={snapshot.export.kind === "exporting" && snapshot.export.deckId === deck.id}
			isExportBusy={snapshot.export.kind === "exporting"}
			language={language}
			isRecentlyDropped={recentlyDroppedDeckId === deck.id}
			isMenuOpen={visibleOpenMenuDeckId === deck.id}
			onNavigate={onNavigate}
			onExport={handleExportDeck}
			onOpenSourceFile={onOpenSourceFile}
			onOpenSettings={handleOpenDeckSettings}
			onMenuOpenChange={handleMenuOpenChange}
		/>
	);

	const completedGroup = completedRows.length > 0 && (
		<div className={styles.completedGroup}>
			<button
				type="button"
				className={cls("flashcard-completed-group-toggle", styles.completedGroupHead)}
				aria-expanded={isCompletedGroupOpen}
				aria-controls={completedGroupId}
				onClick={() => {
					setIsCompletedGroupOpen((current) => !current);
					setOpenMenuDeckId(null);
				}}
			>
				{isCompletedGroupOpen ? (
					<ChevronDown size={16} aria-hidden="true" />
				) : (
					<ChevronRight size={16} aria-hidden="true" />
				)}
				<span>{t("home.completedGroupTitle")}</span>
				<span className={styles.zoneCount}>{deckCount(completedRows.length)}</span>
				{completedDueCards > 0 && (
					<span className={styles.completedDue}>
						{t("home.dueReviewCount", { count: count(completedDueCards) })}
					</span>
				)}
			</button>
			<div
				id={completedGroupId}
				hidden={!isCompletedGroupOpen}
				className={styles.completedGroupBody}
			>
				{isCompletedGroupOpen && completedRows.map(renderDeck)}
			</div>
		</div>
	);

	const addCard = (
		<FlashcardButton
			variant={snapshot.decks.length ? "outline" : "primary"}
			className="flashcard-home-add-card"
			icon={Plus}
			onClick={onOpenAddCard}
		>
			{t("cardEditor.addCardTitle")}
		</FlashcardButton>
	);
	const challenge = onOpenChallenge && (
		<FlashcardButton
			variant="ghost"
			icon={Trophy}
			onClick={onOpenChallenge}
			title={t("home.challengeGuide")}
		>
			{t("challenge.title")}
		</FlashcardButton>
	);

	return (
		<>
			<div className="flashcard-home fc-page fc-page--fill">
				<FlashcardHeader
					className={cls(styles.homeHeader, isHeaderCollapsed && styles.isCollapsed)}
					icon={BookOpen}
					title={t("home.title")}
					badge={
						<button
							type="button"
							className={styles.headerToggle}
							aria-label={t(
								isHeaderCollapsed ? "home.expandTools" : "home.collapseTools",
							)}
							aria-expanded={!isHeaderCollapsed}
							aria-controls={headerActionsId}
							onClick={(event) => {
								event.stopPropagation();
								handleToggleHeader();
							}}
						>
							{t("home.tools")}
							<ChevronDown
								size={16}
								className={cls(
									styles.collapseIcon,
									!isHeaderCollapsed && styles.isExpanded,
								)}
								aria-hidden="true"
							/>
						</button>
					}
					onClick={handleToggleHeader}
					right={
						// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- Header actions stop click propagation so clicking action buttons does not toggle header collapse.
						<div
							id={headerActionsId}
							className="flashcard-header-actions"
							onClick={(event) => event.stopPropagation()}
						>
							{shortcuts.length > 0 && (
								<div className={styles.headerGroup}>
									{shortcuts.map((shortcut) => (
										<FlashcardButton
											key={shortcut.id}
											preset="icon"
											icon={shortcut.icon}
											onClick={shortcut.open}
											title={shortcut.title}
											aria-label={shortcut.title}
										/>
									))}
								</div>
							)}
							<div className={styles.headerGroup}>
								<FlashcardButton
									preset="icon"
									icon={ChartNoAxesColumn}
									onClick={onOpenStats}
									title={t("home.statsTitle")}
									aria-label={t("home.statsTitle")}
								/>
								<FlashcardButton
									preset="icon"
									icon={RefreshCcw}
									onClick={() => void home.act({ kind: "refresh" })}
									disabled={isMutationBusy}
									title={t("home.refreshTitle")}
									aria-label={t("home.refreshTitle")}
									iconClassName={isLoading ? "spinning" : ""}
								/>
								<FlashcardButton
									preset="icon"
									icon={Settings}
									onClick={onOpenSettings}
									title={t("home.pluginSettingsTitle")}
									aria-label={t("home.pluginSettingsTitle")}
								/>
							</div>
						</div>
					}
				/>

				{snapshot.migration && (
					<section
						className={cls(
							"flashcard-identity-migration-card fc-page__content",
							styles.migrationCard,
						)}
					>
						<div
							className={cls(
								"flashcard-identity-migration-copy",
								styles.migrationCopy,
							)}
						>
							<div
								className={cls(
									"flashcard-identity-migration-icon",
									styles.migrationIcon,
								)}
							>
								<Sparkles size={20} />
							</div>
							<div>
								<strong>{t("identity.oneClickMigrationTitle")}</strong>
								<p>
									{t("identity.oneClickMigrationDescription", {
										sources: snapshot.migration.sourceCount,
										cards: snapshot.migration.cardCount,
									})}
								</p>
							</div>
						</div>
						<FlashcardButton
							variant="primary"
							icon={Sparkles}
							onClick={() => void onRequestMigration()}
							disabled={isMutationBusy}
						>
							{isMigrating ? t("identity.migrating") : t("identity.migrateAllNow")}
						</FlashcardButton>
					</section>
				)}

				<div className="fc-page__body">
					{snapshot.decks.length > 0 && (
						<div className={styles.overview}>
							<section className={cls("flashcard-home-hero", styles.hero)}>
								{nextDeck && todayPlan ? (
									<>
										<div
											className={styles.planStack}
											title={t("home.todayPlan", {
												total: count(todayPlan.todayTotal),
												newCards: count(todayPlan.todayNewCount),
												reviews: count(todayPlan.todayReviewCount),
											})}
										>
											<div className={styles.planTotal}>
												<b>{count(todayPlan.todayTotal)}</b>
												<span>
													{t(
														todayPlan.todayTotal === 1
															? "home.singleCardUnit"
															: "home.heroUnit",
													)}
												</span>
											</div>
										</div>
										<div className={styles.heroMain}>
											<h2 className={styles.resumeTitle}>{nextDeck.name}</h2>
											<p className={styles.resumeDetail}>
												<span>{t("home.planScope")}</span>
												{todayPlan.todayReviewCount > 0 && (
													<span>
														{t("setup.reviewCards", {
															count: count(
																todayPlan.todayReviewCount,
															),
														})}
													</span>
												)}
												{todayPlan.todayNewCount > 0 && (
													<span>
														{t("home.plannedNew", {
															count: count(todayPlan.todayNewCount),
														})}
													</span>
												)}
											</p>
										</div>
										<FlashcardButton
											variant="primary"
											size="lg"
											className={styles.resumeButton}
											aria-label={t("home.openDeckPlan", {
												deck: nextDeck.name,
											})}
											onClick={() => onNavigate("study", nextDeck.id)}
										>
											{t("home.openStudyPlan")}
											<ArrowRight size={17} aria-hidden="true" />
										</FlashcardButton>
									</>
								) : (
									<div className={styles.heroMain}>
										<h2 className={styles.resumeTitle}>
											{t(
												allNewCardsLearned
													? "home.allDoneHeading"
													: "home.noPlanHeading",
											)}
										</h2>
										<p className={styles.resumeDetail}>
											{t("home.noPlanHint")}
										</p>
									</div>
								)}
							</section>
							<LearningFootprint
								key={snapshot.learningFootprint.today.date}
								footprint={snapshot.learningFootprint}
								className={styles.overviewFootprint}
							/>
						</div>
					)}

					{snapshot.decks.length === 0 ? (
						<div className={cls("flashcard-empty", styles.empty)}>
							<div className={cls("flashcard-empty-icon", styles.emptyIcon)}>
								<Inbox size={48} />
							</div>
							<p>{t("home.emptyTitle")}</p>
							<p className={cls("flashcard-empty-hint", styles.emptyHint)}>
								{t("home.emptyHint", { tag: "#wordTag" })}
							</p>
							<div className={styles.homeActions}>
								{addCard}
								<FlashcardButton
									variant="outline"
									icon={RefreshCcw}
									iconClassName={isLoading ? "spinning" : ""}
									disabled={isMutationBusy}
									onClick={() => void home.act({ kind: "refresh" })}
								>
									{t("home.refreshTitle")}
								</FlashcardButton>
								{challenge}
							</div>
						</div>
					) : (
						<div className={cls("flashcard-home-workspace", styles.workspace)}>
							<section
								className="flashcard-deck-index"
								aria-label={t("home.deckIndex")}
							>
								<div
									className={cls(
										"flashcard-deck-index-heading",
										styles.deckIndexHeading,
									)}
								>
									<div className={styles.libraryTitle}>
										<h2>{t("home.deckSectionTitle")}</h2>
										<span>{deckCount(snapshot.totals.deckCount)}</span>
									</div>
									<div className={styles.deckIndexMetrics}>
										{snapshot.totals.dueCards > 0 && (
											<span>
												{t("home.dueTotalSummary", {
													count: count(snapshot.totals.dueCards),
												})}
											</span>
										)}
										<span>
											{t("home.deckPendingSummary", {
												count: count(snapshot.totals.newCards),
											})}
										</span>
									</div>
									<div className={styles.homeActions}>
										{addCard}
										{challenge}
									</div>
								</div>

								<ReorderableList
									interaction={sorting}
									language={language}
									strategy={rectSortingStrategy}
								>
									<div className={cls("flashcard-deck-list", styles.deckList)}>
										{activeRows.length > 0 && (
											<section>
												<h3 className={styles.zoneHeader}>
													{t("home.activeFocusTitle")}
													<span className={styles.zoneCount}>
														{deckCount(activeRows.length)}
													</span>
												</h3>
												<div className={styles.focusRows}>
													{activeRows.map(renderDeck)}
												</div>
											</section>
										)}
										{completedDueCards > 0 && completedGroup}
										{freshRows.length > 0 && (
											<section>
												<h3 className={styles.zoneHeader}>
													{t("home.freshShelfTitle")}
													<span className={styles.zoneCount}>
														{deckCount(freshRows.length)}
													</span>
												</h3>
												<div className={styles.freshRows}>
													{freshRows.map(renderDeck)}
												</div>
											</section>
										)}
										{completedDueCards === 0 && completedGroup}
									</div>
								</ReorderableList>
							</section>
						</div>
					)}
					{snapshot.decks.length === 0 && (
						<LearningFootprint
							key={snapshot.learningFootprint.today.date}
							footprint={snapshot.learningFootprint}
						/>
					)}
				</div>
			</div>

			{draft && (
				<DeckSettingsModal
					draft={draft}
					isSaving={
						snapshot.mutation.kind === "saving-settings" &&
						snapshot.mutation.deckId === draft.deckId
					}
					isMigratingIdentity={isMigrating}
					onChange={(change) => {
						void home.act({ kind: "change-settings", ownerId, change });
					}}
					onSave={async () => {
						await home.act({ kind: "save-settings", ownerId });
					}}
					onOpenSourceFile={() => onOpenSourceFile(draft.filePath)}
					onMigrateIdentity={() => onRequestMigration(draft.deckId)}
					onClose={handleCloseModal}
				/>
			)}
		</>
	);
});

function orderDeckRows(
	rows: readonly DeckHomeDeckSnapshot[],
	deckIds: readonly string[],
): readonly DeckHomeDeckSnapshot[] {
	if (rows.length === 0 || deckIds.length === 0) return rows;
	if (rows.length === deckIds.length) {
		let matches = true;
		for (let i = 0; i < rows.length; i++) {
			if (rows[i]!.id !== deckIds[i]) {
				matches = false;
				break;
			}
		}
		if (matches) return rows;
	}
	const rowsById = new Map(rows.map((row) => [row.id, row]));
	const orderedRows = deckIds
		.map((deckId) => rowsById.get(deckId))
		.filter((row): row is DeckHomeDeckSnapshot => row !== undefined);
	const seen = new Set(orderedRows.map((row) => row.id));
	return [...orderedRows, ...rows.filter((row) => !seen.has(row.id))];
}
