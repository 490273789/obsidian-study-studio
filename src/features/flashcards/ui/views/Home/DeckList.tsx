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
	type DeckHomeCategory,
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
	const [openCompleted, setOpenCompleted] = useState(new Set<string>());
	const [collapsed, setCollapsed] = useState(new Set<string>());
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

	const categorized = snapshot.categories.length > 0;
	const groups = useMemo(() => {
		const sections = snapshot.categories.length
			? snapshot.categories
			: [{ name: "", decks: snapshot.decks }];
		return sections.map((section) =>
			buildGroup(section, categorized && collapsed.has(section.name)),
		);
	}, [snapshot.categories, snapshot.decks, categorized, collapsed]);
	const allCollapsed = groups.every((group) => group.closed);
	const visibleOpenMenuDeckId = snapshot.decks.some((deck) => deck.id === openMenuDeckId)
		? openMenuDeckId
		: null;
	const { sortableDeckIds, zones } = useMemo(() => {
		const zones = new Map<string, readonly DeckHomeDeckSnapshot[]>();
		for (const group of groups) {
			if (group.closed) continue;
			for (const rows of [group.active, group.fresh]) {
				for (const deck of rows) zones.set(deck.id, rows);
			}
		}
		return { sortableDeckIds: [...zones.keys()], zones };
	}, [groups]);
	const { interaction: sorting, snapshot: sortingSnapshot } = useSortableInteraction({
		items: sortableDeckIds,
		disabled: visibleOpenMenuDeckId !== null,
		optimistic: true,
		onMove: async ({ activeId, items }) => {
			setRecentlyDroppedDeckId(activeId);
			// Keep hidden categories and other study states in their existing global slots.
			const zone = zones.get(activeId);
			const moved = items.filter((id) => zones.get(id) === zone);
			let next = 0;
			const deckIds = categorized
				? snapshot.decks.map(({ id }) => (zones.get(id) === zone ? moved[next++]! : id))
				: [...items, ...groups[0]!.completed.map((deck) => deck.id)];
			await home.act({ kind: "reorder", deckIds });
		},
	});
	const positions = useMemo(
		() => new Map(sortingSnapshot.items.map((id, index) => [id, index])),
		[sortingSnapshot.items],
	);
	const ordered = (rows: DeckHomeDeckSnapshot[]) =>
		sortingSnapshot.busy
			? [...rows].sort((a, b) => positions.get(a.id)! - positions.get(b.id)!)
			: rows;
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

	const renderRows = (group: ReturnType<typeof buildGroup>, bodyId: string) => {
		const { completed: completedRows, completedDueCards } = group;
		const isCompletedGroupOpen = openCompleted.has(group.name);
		const completedGroup = completedRows.length > 0 && (
			<div className={styles.completedGroup}>
				<button
					type="button"
					className={cls("flashcard-completed-group-toggle", styles.completedGroupHead)}
					aria-expanded={isCompletedGroupOpen}
					aria-controls={bodyId}
					onClick={() => {
						setOpenCompleted(toggleName(group.name));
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
					id={bodyId}
					hidden={!isCompletedGroupOpen}
					className={styles.completedGroupBody}
				>
					{isCompletedGroupOpen && completedRows.map(renderDeck)}
				</div>
			</div>
		);

		return (
			<div className={cls("flashcard-deck-list", styles.deckList)}>
				{group.active.length > 0 && (
					<section>
						<h3 className={styles.zoneHeader}>
							{t("home.activeFocusTitle")}
							<span className={styles.zoneCount}>
								{deckCount(group.active.length)}
							</span>
						</h3>
						<div className={styles.focusRows}>
							{ordered(group.active).map(renderDeck)}
						</div>
					</section>
				)}
				{completedDueCards > 0 && completedGroup}
				{group.fresh.length > 0 && (
					<section>
						<h3 className={styles.zoneHeader}>
							{t("home.freshShelfTitle")}
							<span className={styles.zoneCount}>
								{deckCount(group.fresh.length)}
							</span>
						</h3>
						<div className={styles.freshRows}>
							{ordered(group.fresh).map(renderDeck)}
						</div>
					</section>
				)}
				{completedDueCards === 0 && completedGroup}
			</div>
		);
	};

	const renderCategory = (group: ReturnType<typeof buildGroup>, index: number) => {
		const id = `${completedGroupId}-category-${index}`;
		return (
			<section className={styles.category} key={group.name}>
				<h3>
					<button
						type="button"
						className={cls("flashcard-category-toggle", styles.categoryHead)}
						aria-expanded={!group.closed}
						aria-controls={id}
						onClick={() => {
							setCollapsed(toggleName(group.name));
							setOpenMenuDeckId(null);
						}}
					>
						{group.closed ? (
							<ChevronRight size={17} aria-hidden="true" />
						) : (
							<ChevronDown size={17} aria-hidden="true" />
						)}
						<span>{group.name || t("settings.uncategorized")}</span>
						<span className={styles.zoneCount}>{deckCount(group.decks.length)}</span>
						{group.due > 0 && (
							<span className={styles.completedDue}>
								{t("home.dueReviewCount", {
									count: count(group.due),
								})}
							</span>
						)}
					</button>
				</h3>
				<div id={id} hidden={group.closed}>
					{!group.closed && renderRows(group, id + "-completed")}
				</div>
			</section>
		);
	};

	const toggleAllCategories = () => {
		setCollapsed(new Set(allCollapsed ? [] : groups.map(({ name }) => name)));
		setOpenMenuDeckId(null);
	};

	const addCard = (
		<FlashcardButton
			variant={snapshot.decks.length ? "neutral" : "primary"}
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
											trailingIcon={ArrowRight}
											className={styles.resumeButton}
											aria-label={t("home.openDeckPlan", {
												deck: nextDeck.name,
											})}
											onClick={() => onNavigate("study", nextDeck.id)}
										>
											{t("home.openStudyPlan")}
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
									variant="neutral"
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
										{categorized && groups.length > 1 && (
											<FlashcardButton
												variant="ghost"
												onClick={toggleAllCategories}
											>
												{t(
													allCollapsed
														? "home.expandCategories"
														: "home.collapseCategories",
												)}
											</FlashcardButton>
										)}
										{addCard}
										{challenge}
									</div>
								</div>

								<ReorderableList
									interaction={sorting}
									language={language}
									strategy={rectSortingStrategy}
									canDrop={
										categorized
											? (active, over) =>
													zones.get(active) === zones.get(over)
											: undefined
									}
								>
									<div className={styles.deckList}>
										{categorized
											? groups.map(renderCategory)
											: renderRows(groups[0]!, completedGroupId)}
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

function toggleName(name: string) {
	return (current: Set<string>) => {
		const next = new Set(current);
		if (next.has(name)) next.delete(name);
		else next.add(name);
		return next;
	};
}

function buildGroup(section: DeckHomeCategory, closed: boolean) {
	const active: DeckHomeDeckSnapshot[] = [];
	const fresh: DeckHomeDeckSnapshot[] = [];
	const completed: DeckHomeDeckSnapshot[] = [];
	let due = 0;
	let completedDueCards = 0;
	for (const deck of section.decks) {
		due += deck.stats.dueCards;
		const state = selectDeckVisualState(deck);
		if (state === "done") {
			completed.push(deck);
			completedDueCards += deck.stats.dueCards;
		} else if (state === "active" || deck.stats.dueCards > 0) {
			active.push(deck);
		} else {
			fresh.push(deck);
		}
	}
	return { ...section, closed, active, fresh, completed, due, completedDueCards };
}
