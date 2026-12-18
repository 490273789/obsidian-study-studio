import { ReadingEntry } from "../Reading/ReadingEntry";
import React, {
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { rectSortingStrategy } from "@dnd-kit/sortable";
import {
	ReorderableList,
	useSortableInteraction,
} from "../../../../../core/ui/primitives/Sortable/Sortable";
import {
	ArrowLeftRight,
	ArrowRight,
	ChartNoAxesColumn,
	Check,
	ChevronDown,
	ChevronRight,
	Copy,
	Inbox,
	Layers,
	LayoutGrid,
	ListFilter,
	Plus,
	RefreshCcw,
	RotateCcw,
	Search,
	Settings,
	Sparkles,
	TriangleAlert,
	Trophy,
	X,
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
import { FlashcardInput } from "../../../../../core/ui/primitives/Input";
import { FlashcardMenu, type FlashcardMenuItem } from "../../../../../core/ui/primitives/Menu";
import { DeckSettingsModal } from "../DeckSettings";
import { useFlashcardI18n } from "../../../strings/context";
import { selectContinueDeck, selectDeckVisualState } from "../../homePresentation";
import { acceptsShortcutKey, isShortcutSurfaceBlocked } from "../../shortcutSurface";
import { DeckCard } from "./DeckCard/DeckCard";
import { formatDeckCount } from "./deckCountFormat";
import styles from "./DeckList.module.scss";
import type { HomeViewState } from "./HomeRoute";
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
	homeViewState?: HomeViewState;
	onHomeViewStateChange?: (patch: Partial<HomeViewState>) => void;
	flashcardTags?: readonly string[];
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
	homeViewState,
	onHomeViewStateChange,
	flashcardTags,
}: DeckListProps) {
	const { t, language } = useFlashcardI18n();
	const isLoading = snapshot.mutation.kind === "refreshing";
	const completedGroupId = useId();
	const deckIndexHeadingId = `${completedGroupId}-deck-index-heading`;
	const headerActionsId = `${completedGroupId}-header-actions`;
	const isMutationBusy = snapshot.mutation.kind !== "idle";
	const isMigrating =
		snapshot.mutation.kind === "preparing-migration" ||
		snapshot.mutation.kind === "awaiting-confirmation" ||
		snapshot.mutation.kind === "migrating";
	const draft = snapshot.settingsDraft?.ownerId === ownerId ? snapshot.settingsDraft : null;
	const rootRef = useRef<HTMLDivElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const [recentlyDroppedDeckId, setRecentlyDroppedDeckId] = useState<string | null>(null);
	const [openMenuDeckId, setOpenMenuDeckId] = useState<string | null>(null);
	const [completedOverrides, setCompletedOverrides] = useState<Map<string, boolean>>(
		new Map(homeViewState?.completedOverrides),
	);
	const [collapsed, setCollapsed] = useState<Set<string>>(
		new Set(homeViewState?.collapsedCategories),
	);
	const [isHeaderCollapsed, setIsHeaderCollapsed] = useState(true);
	const [focusedDeckId, setFocusedDeckId] = useState<string | null>(
		homeViewState?.focusedDeckId ?? null,
	);
	const [searchQuery, setSearchQuery] = useState<string>(homeViewState?.searchQuery ?? "");
	const [dueOnly, setDueOnly] = useState<boolean>(homeViewState?.dueOnly ?? false);
	const [copiedExample, setCopiedExample] = useState(false);

	useEffect(() => {
		if (recentlyDroppedDeckId === null) return;
		const frame = requestAnimationFrame(() => setRecentlyDroppedDeckId(null));
		return () => cancelAnimationFrame(frame);
	}, [recentlyDroppedDeckId]);

	useLayoutEffect(() => {
		const body = bodyRef.current;
		if (body && homeViewState && homeViewState.scrollTop > 0) {
			body.scrollTop = homeViewState.scrollTop;
		}
	}, [homeViewState]);

	useEffect(() => {
		onHomeViewStateChange?.({
			collapsedCategories: new Set(collapsed),
			completedOverrides: new Map(completedOverrides),
			focusedDeckId,
			searchQuery,
			dueOnly,
		});
	}, [onHomeViewStateChange, collapsed, completedOverrides, focusedDeckId, searchQuery, dueOnly]);

	const handleToggleHeader = useCallback(() => {
		setIsHeaderCollapsed((current) => !current);
	}, []);

	const handleMenuOpenChange = useCallback((deckId: string, open: boolean) => {
		setOpenMenuDeckId((current) => (open ? deckId : current === deckId ? null : current));
	}, []);

	const normalizedQuery = searchQuery.trim().toLowerCase();
	const isFiltering = normalizedQuery.length > 0 || dueOnly;
	const dueDeckCount = useMemo(
		() => snapshot.decks.filter((deck) => deck.stats.dueCards > 0).length,
		[snapshot.decks],
	);
	const hasDueSplit =
		snapshot.decks.length > 1 && dueDeckCount > 0 && dueDeckCount < snapshot.decks.length;
	const showSearchInput = snapshot.decks.length > 5 || searchQuery.length > 0;

	const categorized = snapshot.categories.length > 0;
	const groups = useMemo(() => {
		const sections = snapshot.categories.length
			? snapshot.categories
			: [{ name: "", decks: snapshot.decks }];
		return sections
			.map((section) => {
				const decks = isFiltering
					? section.decks.filter((deck) => {
							if (dueOnly && deck.stats.dueCards <= 0) return false;
							if (!normalizedQuery) return true;
							return (
								deck.name.toLowerCase().includes(normalizedQuery) ||
								deck.tag.toLowerCase().includes(normalizedQuery)
							);
						})
					: section.decks;
				return buildGroup(
					{ name: section.name, decks },
					categorized && !isFiltering && collapsed.has(section.name),
				);
			})
			.filter((group) => !isFiltering || group.decks.length > 0);
	}, [
		snapshot.categories,
		snapshot.decks,
		categorized,
		collapsed,
		isFiltering,
		dueOnly,
		normalizedQuery,
	]);
	const allCollapsed = groups.every((group) => group.closed);
	const visibleOpenMenuDeckId = snapshot.decks.some((deck) => deck.id === openMenuDeckId)
		? openMenuDeckId
		: null;
	const { sortableDeckIds, zones } = useMemo(() => {
		const zones = new Map<string, readonly DeckHomeDeckSnapshot[]>();
		if (isFiltering) return { sortableDeckIds: [], zones };
		for (const group of groups) {
			if (group.closed) continue;
			for (const rows of [group.active, group.fresh]) {
				if (rows.length <= 1) continue;
				for (const deck of rows) zones.set(deck.id, rows);
			}
		}
		return { sortableDeckIds: [...zones.keys()], zones };
	}, [groups, isFiltering]);

	const buildReorderedDeckIds = useCallback(
		(zone: readonly DeckHomeDeckSnapshot[], movedIds: readonly string[]): string[] => {
			let next = 0;
			if (categorized) {
				return snapshot.decks.map(({ id }) =>
					zones.get(id) === zone ? movedIds[next++]! : id,
				);
			}
			const baseGroup = groups[0];
			if (!baseGroup) return [...movedIds];
			const nonDone = [...baseGroup.active, ...baseGroup.fresh].map(({ id }) =>
				zones.get(id) === zone ? movedIds[next++]! : id,
			);
			return [...nonDone, ...baseGroup.completed.map((deck) => deck.id)];
		},
		[categorized, groups, snapshot.decks, zones],
	);

	const { interaction: sorting, snapshot: sortingSnapshot } = useSortableInteraction({
		items: sortableDeckIds,
		disabled: visibleOpenMenuDeckId !== null || isFiltering,
		optimistic: true,
		onMove: async ({ activeId, items }) => {
			setRecentlyDroppedDeckId(activeId);
			// Keep hidden categories and other study states in their existing global slots.
			const zone = zones.get(activeId);
			if (!zone) return;
			const moved = items.filter((id) => zones.get(id) === zone);
			const deckIds = buildReorderedDeckIds(zone, moved);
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

	const handleStepReorder = useCallback(
		(deckId: string, delta: -1 | 1) => {
			const zone = zones.get(deckId);
			if (!zone || zone.length <= 1) return;
			const currentRows = sortingSnapshot.busy
				? [...zone].sort((a, b) => (positions.get(a.id) ?? 0) - (positions.get(b.id) ?? 0))
				: zone;
			const index = currentRows.findIndex((deck) => deck.id === deckId);
			const nextIndex = index + delta;
			if (index < 0 || nextIndex < 0 || nextIndex >= currentRows.length) return;
			const moved = currentRows.map((deck) => deck.id);
			[moved[index], moved[nextIndex]] = [moved[nextIndex]!, moved[index]!];
			setRecentlyDroppedDeckId(deckId);
			void home.act({ kind: "reorder", deckIds: buildReorderedDeckIds(zone, moved) });
		},
		[buildReorderedDeckIds, home, positions, sortingSnapshot.busy, zones],
	);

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

	const recommendedDeck = useMemo(() => selectContinueDeck(snapshot.decks), [snapshot.decks]);
	const plannableDecks = useMemo(
		() =>
			snapshot.decks.filter(
				(deck) =>
					getStudyPlanSummary(deck.stats, deck.effectiveStudySettings).todayTotal > 0,
			),
		[snapshot.decks],
	);
	const isManualFocus =
		focusedDeckId !== null && plannableDecks.some((deck) => deck.id === focusedDeckId);
	const nextDeck = isManualFocus
		? plannableDecks.find((deck) => deck.id === focusedDeckId)!
		: recommendedDeck;
	const todayPlan = nextDeck
		? getStudyPlanSummary(nextDeck.stats, nextDeck.effectiveStudySettings)
		: null;
	const heroCategoryName = useMemo(() => {
		if (!categorized || !nextDeck) return null;
		const match = snapshot.categories.find((category) =>
			category.decks.some((deck) => deck.id === nextDeck.id),
		);
		return match && match.name ? match.name : null;
	}, [categorized, nextDeck, snapshot.categories]);

	useEffect(() => {
		const root = rootRef.current;
		const ownerDocument = root?.ownerDocument;
		if (!root || !ownerDocument) return;
		if (root.isConnected && ownerDocument.activeElement === ownerDocument.body) {
			root.focus({ preventScroll: true });
		}
		const handleKeyDown = (event: KeyboardEvent) => {
			if (
				event.key === "/" &&
				!event.defaultPrevented &&
				!event.isComposing &&
				event.keyCode !== 229 &&
				!event.ctrlKey &&
				!event.altKey &&
				!event.metaKey &&
				!event.shiftKey &&
				!isShortcutSurfaceBlocked(root) &&
				searchInputRef.current
			) {
				const target = event.target;
				const isEditable =
					target instanceof HTMLElement &&
					(target.isContentEditable ||
						target.matches("input, textarea, select, [role='textbox']"));
				const active = ownerDocument.activeElement;
				const insideOtherPane =
					active instanceof HTMLElement &&
					active !== ownerDocument.body &&
					!root.contains(active) &&
					!active.contains(root);
				if (!isEditable && !insideOtherPane) {
					event.preventDefault();
					searchInputRef.current.focus();
					searchInputRef.current.select();
					return;
				}
			}
			if (!acceptsShortcutKey(event, root)) return;
			if (event.key === "Enter" && nextDeck) {
				event.preventDefault();
				onNavigate("study", nextDeck.id);
				return;
			}
			if (event.key.toLowerCase() === "d" && (hasDueSplit || dueOnly)) {
				event.preventDefault();
				setDueOnly((current) => !current);
			}
		};
		ownerDocument.addEventListener("keydown", handleKeyDown);
		return () => ownerDocument.removeEventListener("keydown", handleKeyDown);
	}, [dueOnly, hasDueSplit, nextDeck, onNavigate]);

	const allNewCardsLearned = snapshot.totals.newCards === 0;
	const count = (value: number) => formatDeckCount(language, value);
	const deckCount = (value: number) => t("home.deckCountValue", { count: count(value) });
	const renderDeck = (
		deck: DeckHomeDeckSnapshot,
		index: number,
		zoneRows: readonly DeckHomeDeckSnapshot[],
	) => {
		const canReorder = !isFiltering && zoneRows.length > 1;
		return (
			<DeckCard
				key={deck.id}
				deck={deck}
				isSettingsLocked={isDeckSettingsLocked(snapshot.settingsDraft, deck.id, ownerId)}
				isExporting={
					snapshot.export.kind === "exporting" && snapshot.export.deckId === deck.id
				}
				isExportBusy={snapshot.export.kind === "exporting"}
				language={language}
				isRecentlyDropped={recentlyDroppedDeckId === deck.id}
				isMenuOpen={visibleOpenMenuDeckId === deck.id}
				canReorder={canReorder}
				canMoveUp={canReorder && index > 0}
				canMoveDown={canReorder && index < zoneRows.length - 1}
				isHeroDeck={nextDeck?.id === deck.id}
				onNavigate={onNavigate}
				onExport={handleExportDeck}
				onOpenSourceFile={onOpenSourceFile}
				onOpenSettings={handleOpenDeckSettings}
				onMenuOpenChange={handleMenuOpenChange}
				onMoveUp={(deckId) => handleStepReorder(deckId, -1)}
				onMoveDown={(deckId) => handleStepReorder(deckId, 1)}
			/>
		);
	};

	const renderRows = (group: ReturnType<typeof buildGroup>, bodyId: string) => {
		const { completed: completedRows, completedDueCards } = group;
		const isCompletedGroupOpen =
			isFiltering || (completedOverrides.get(group.name) ?? completedDueCards > 0);
		const completedGroup = completedRows.length > 0 && (
			<div className={styles.completedGroup}>
				{isFiltering ? (
					<div className={styles.completedGroupHeadStatic}>
						<span>{t("home.completedGroupTitle")}</span>
						<span className={styles.zoneCount}>{deckCount(completedRows.length)}</span>
						{completedDueCards > 0 && (
							<span className={styles.completedDue}>
								{t("home.dueReviewCount", { count: count(completedDueCards) })}
							</span>
						)}
					</div>
				) : (
					<button
						type="button"
						className={cls(
							"flashcard-completed-group-toggle",
							styles.completedGroupHead,
						)}
						aria-expanded={isCompletedGroupOpen}
						aria-controls={bodyId}
						onClick={() => {
							const nextOpen = !isCompletedGroupOpen;
							setCompletedOverrides((current) => {
								const next = new Map(current);
								next.set(group.name, nextOpen);
								return next;
							});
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
				)}
				<div
					id={bodyId}
					hidden={!isCompletedGroupOpen}
					className={styles.completedGroupBody}
				>
					{isCompletedGroupOpen &&
						completedRows.map((deck, index) => renderDeck(deck, index, completedRows))}
				</div>
			</div>
		);

		const orderedActive = ordered(group.active);
		const orderedFresh = ordered(group.fresh);
		const ZoneHeading = categorized ? "h4" : "h3";

		return (
			<div className={cls("flashcard-deck-list", styles.deckList)}>
				{orderedActive.length > 0 && (
					<section>
						<ZoneHeading className={styles.zoneHeader}>
							{t("home.activeFocusTitle")}
							<span className={styles.zoneCount}>
								{deckCount(orderedActive.length)}
							</span>
						</ZoneHeading>
						<div className={styles.focusRows}>
							{orderedActive.map((deck, index) =>
								renderDeck(deck, index, orderedActive),
							)}
						</div>
					</section>
				)}
				{completedDueCards > 0 && completedGroup}
				{orderedFresh.length > 0 && (
					<section>
						<ZoneHeading className={styles.zoneHeader}>
							{t("home.freshShelfTitle")}
							<span className={styles.zoneCount}>
								{deckCount(orderedFresh.length)}
							</span>
						</ZoneHeading>
						<div className={styles.freshRows}>
							{orderedFresh.map((deck, index) =>
								renderDeck(deck, index, orderedFresh),
							)}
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
					{isFiltering ? (
						<div className={styles.categoryHeadStatic}>
							<span>{group.name || t("settings.uncategorized")}</span>
							<span className={styles.zoneCount}>
								{deckCount(group.decks.length)}
							</span>
							{group.due > 0 && (
								<span className={styles.completedDue}>
									{t("home.dueReviewCount", {
										count: count(group.due),
									})}
								</span>
							)}
						</div>
					) : (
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
							<span className={styles.zoneCount}>
								{deckCount(group.decks.length)}
							</span>
							{group.due > 0 && (
								<span className={styles.completedDue}>
									{t("home.dueReviewCount", {
										count: count(group.due),
									})}
								</span>
							)}
						</button>
					)}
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
	const activeChallengeRound = snapshot.challenge.round;
	const canChallenge = snapshot.challenge.eligibleCount > 0 || activeChallengeRound !== null;
	const showCollapseToggle = categorized && !isFiltering && groups.length > 1;
	const showFilterBar = showSearchInput || hasDueSplit || isFiltering || showCollapseToggle;
	const filteredDeckCount = groups.reduce((sum, group) => sum + group.decks.length, 0);
	const todayAnswerCount =
		snapshot.learningFootprint.today.answers.study +
		snapshot.learningFootprint.today.answers.practice +
		snapshot.learningFootprint.today.answers.spelling +
		snapshot.learningFootprint.today.answers.challenge;
	const hasPriorFootprint =
		todayAnswerCount > 0 ||
		snapshot.learningFootprint.todayTotalSeconds > 0 ||
		snapshot.learningFootprint.currentStreak > 0 ||
		snapshot.learningFootprint.bestStreak > 0 ||
		snapshot.learningFootprint.weeks.some((week) => week.days.some((day) => day.hasActivity));
	const estimatedHeroMinutes =
		todayPlan && todayPlan.todayTotal > 0
			? Math.max(1, Math.round((todayPlan.todayTotal * 7.5) / 60))
			: 0;
	const promoteChallengeToHero =
		snapshot.decks.length > 0 && !nextDeck && canChallenge && Boolean(onOpenChallenge);
	const homeError = snapshot.homeError ?? null;

	const challengeLabel = activeChallengeRound
		? t("home.resumeChallenge", {
				done: activeChallengeRound.completedLevelCount,
				total: activeChallengeRound.totalLevels,
			})
		: t("challenge.title");

	const challenge = onOpenChallenge && (
		<FlashcardButton
			variant={activeChallengeRound ? "secondary" : "ghost"}
			className="flashcard-home-challenge"
			icon={Trophy}
			onClick={onOpenChallenge}
			title={canChallenge ? t("home.challengeGuide") : t("home.challengeEmptyHint")}
		>
			{challengeLabel}
		</FlashcardButton>
	);

	const heroChallenge = onOpenChallenge && (
		<FlashcardButton
			variant="secondary"
			size="md"
			className="flashcard-home-challenge"
			icon={Trophy}
			onClick={onOpenChallenge}
			title={t("home.challengeGuide")}
		>
			{challengeLabel}
		</FlashcardButton>
	);

	const configuredTags = (flashcardTags ?? []).map((tag) => tag.trim()).filter(Boolean);
	const displayTag = configuredTags.length > 0 ? configuredTags.join(" / ") : "#wordTag";
	const exampleTag = configuredTags[0] ?? "#wordTag";
	const emptyExample =
		language === "zh"
			? `${exampleTag}\n\n## serendipity\n??\nn. 意外发现美好事物的运气\n;;`
			: `${exampleTag}\n\n## serendipity\n??\nn. the occurrence of finding pleasant things by chance\n;;`;

	const workbenchItems = shortcuts.map((shortcut) => ({
		key: shortcut.id,
		label: shortcut.title,
		icon: shortcut.icon,
		onSelect: shortcut.open,
		title: shortcut.title,
	}));

	const focusSwitchItems: FlashcardMenuItem[] =
		nextDeck && plannableDecks.length > 1
			? [
					...plannableDecks.map((deck) => {
						const plan = getStudyPlanSummary(deck.stats, deck.effectiveStudySettings);
						const planCount = `${count(plan.todayTotal)} ${t(
							plan.todayTotal === 1 ? "home.singleCardUnit" : "home.heroUnit",
						)}`;
						const isAutoRecommended = recommendedDeck?.id === deck.id;
						return {
							key: deck.id,
							label: deck.name,
							meta: isAutoRecommended
								? `${planCount} · ${t("home.recommendedBadge")}`
								: planCount,
							onSelect: () => setFocusedDeckId(deck.id),
							disabled: deck.id === nextDeck.id,
						};
					}),
					...(isManualFocus
						? [
								{
									key: "reset-auto-focus",
									label: t("home.resetAutoFocus"),
									icon: RotateCcw,
									separatorBefore: true,
									onSelect: () => setFocusedDeckId(null),
								},
							]
						: []),
				]
			: [];

	const handleCopyExample = useCallback(() => {
		const clipboard = rootRef.current?.ownerDocument?.defaultView?.navigator?.clipboard;
		if (!clipboard?.writeText) return;
		void clipboard.writeText(emptyExample).then(() => {
			setCopiedExample(true);
		});
	}, [emptyExample]);

	useEffect(() => {
		if (!copiedExample) return;
		const timer = setTimeout(() => setCopiedExample(false), 1800);
		return () => clearTimeout(timer);
	}, [copiedExample]);

	const handleRetryHomeError = useCallback(() => {
		if (!homeError) return;
		if (homeError.operation === "refresh") {
			void home.act({ kind: "refresh" });
		} else if (homeError.operation === "reorder") {
			void home.act({ kind: "reorder", deckIds: homeError.deckIds });
		} else if (homeError.operation === "export") {
			void home.act({ kind: "export", deckId: homeError.deckId });
		}
	}, [home, homeError]);

	return (
		<>
			<div ref={rootRef} tabIndex={-1} className="flashcard-home fc-page fc-page--fill">
				<FlashcardHeader
					className={cls(styles.homeHeader, isHeaderCollapsed && styles.isCollapsed)}
					icon={Layers}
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
							onClick={handleToggleHeader}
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
					right={
						<div id={headerActionsId} className="flashcard-header-actions">
							<div className={styles.headerGroup}>
								<ReadingEntry source={{ kind: "daily" }} />
								{workbenchItems.length > 0 && (
									<FlashcardMenu
										items={workbenchItems}
										triggerIcon={LayoutGrid}
										triggerLabel={t("home.workbenchTools")}
										triggerTitle={t("home.workbenchTools")}
										ariaLabel={t("home.workbenchTools")}
										triggerVariant="ghost"
										triggerSize="sm"
										triggerClassName={styles.workbenchTrigger}
										presentation="floating"
										align="end"
									/>
								)}
							</div>
							<div className={styles.headerGroup}>
								<FlashcardButton
									variant="ghost"
									size="sm"
									className={styles.headerActionBtn}
									icon={ChartNoAxesColumn}
									onClick={onOpenStats}
									aria-label={t("home.statsTitle")}
								>
									<span className={styles.headerActionLabel}>
										{t("home.statsShort")}
									</span>
								</FlashcardButton>
								<FlashcardButton
									variant="ghost"
									size="sm"
									className={styles.headerActionBtn}
									icon={RefreshCcw}
									onClick={() => void home.act({ kind: "refresh" })}
									disabled={isMutationBusy}
									loading={isLoading}
									aria-label={t("home.refreshTitle")}
								>
									<span className={styles.headerActionLabel}>
										{t("home.refreshShort")}
									</span>
								</FlashcardButton>
								<FlashcardButton
									variant="ghost"
									size="sm"
									className={styles.headerActionBtn}
									icon={Settings}
									onClick={onOpenSettings}
									aria-label={t("home.pluginSettingsTitle")}
								>
									<span className={styles.headerActionLabel}>
										{t("home.settingsShort")}
									</span>
								</FlashcardButton>
							</div>
						</div>
					}
				/>

				{isLoading && (
					<output
						className={cls("fc-page__content", styles.refreshBanner)}
						aria-live="polite"
					>
						<RefreshCcw
							size={13}
							className="flashcard-btn-spinner"
							aria-hidden="true"
						/>
						<span>{t("home.refreshingStatus")}</span>
					</output>
				)}

				{homeError && (
					<div role="alert" className={cls("fc-page__content", styles.errorBanner)}>
						<div className={styles.errorBannerBody}>
							<TriangleAlert size={14} aria-hidden="true" />
							<span>
								{homeError.operation === "refresh"
									? t("home.errorRefresh", { message: homeError.message })
									: homeError.operation === "reorder"
										? t("home.errorReorder", { message: homeError.message })
										: t("home.errorExport", { message: homeError.message })}
							</span>
						</div>
						<div className={styles.errorBannerActions}>
							<FlashcardButton
								variant="neutral"
								size="sm"
								onClick={handleRetryHomeError}
							>
								{t("common.retry")}
							</FlashcardButton>
							<FlashcardButton
								preset="icon"
								variant="ghost"
								size="sm"
								icon={X}
								aria-label={t("home.dismissError")}
								onClick={() => void home.act({ kind: "dismiss-home-error" })}
							/>
						</div>
					</div>
				)}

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
								<Sparkles size={20} aria-hidden="true" />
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
							loading={isMigrating}
						>
							{isMigrating ? t("identity.migrating") : t("identity.migrateAllNow")}
						</FlashcardButton>
					</section>
				)}

				<div
					ref={bodyRef}
					className="fc-page__body"
					onScroll={(event) => {
						onHomeViewStateChange?.({ scrollTop: event.currentTarget.scrollTop });
					}}
				>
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
											<div className={styles.heroTitleRow}>
												<h2 className={styles.resumeTitle}>
													{nextDeck.name}
												</h2>
												{heroCategoryName && (
													<span className={styles.heroCategory}>
														{heroCategoryName}
													</span>
												)}
												{focusSwitchItems.length > 0 && (
													<FlashcardMenu
														items={focusSwitchItems}
														triggerIcon={ArrowLeftRight}
														triggerLabel={t("home.switchFocusDeck")}
														triggerTitle={t(
															"home.switchFocusDeckTitle",
														)}
														ariaLabel={t("home.switchFocusDeckTitle")}
														triggerVariant="ghost"
														triggerSize="sm"
														triggerClassName={styles.heroSwitchTrigger}
														presentation="floating"
														align="start"
													/>
												)}
											</div>
											<p className={styles.resumeDetail}>
												<span>
													{t(
														isManualFocus
															? "home.selectedPlanScope"
															: "home.planScope",
													)}
												</span>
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
												{estimatedHeroMinutes > 0 && (
													<span>
														{t("setup.shortMinutes", {
															minutes: count(estimatedHeroMinutes),
														})}
													</span>
												)}
												{nextDeck.stats.dueCards >
												todayPlan.todayReviewCount ? (
													<span>
														{t("home.dailyCapHint", {
															due: count(nextDeck.stats.dueCards),
														})}
													</span>
												) : (
													!isManualFocus &&
													snapshot.decks.some(
														(deck) =>
															deck.id !== nextDeck.id &&
															deck.stats.dueCards >
																nextDeck.stats.dueCards,
													) && <span>{t("home.recommendedReason")}</span>
												)}
											</p>
										</div>
										<FlashcardButton
											variant="primary"
											size="lg"
											trailingIcon={ArrowRight}
											shortcut="↵"
											className={styles.resumeButton}
											onClick={() => onNavigate("study", nextDeck.id)}
										>
											{t("home.openStudyPlan")}
											<span className={styles.visuallyHidden}>
												{" · "}
												{nextDeck.name}
											</span>
										</FlashcardButton>
									</>
								) : (
									<>
										<div
											className={cls(styles.planStack, styles.planStackDone)}
											aria-hidden="true"
										>
											<div className={styles.planTotal}>
												<Check size={24} />
											</div>
										</div>
										<div className={styles.heroMain}>
											<h2 className={styles.resumeTitle}>
												{t(
													allNewCardsLearned
														? "home.allDoneHeading"
														: "home.noPlanHeading",
												)}
											</h2>
											<p className={styles.resumeDetail}>
												{todayAnswerCount > 0 && (
													<span>
														{t("home.allDoneSummary", {
															count: count(todayAnswerCount),
														})}
													</span>
												)}
												<span>{t("home.noPlanHint")}</span>
											</p>
										</div>
										{promoteChallengeToHero && heroChallenge ? (
											<div className={styles.allDoneAction}>
												{heroChallenge}
											</div>
										) : (
											snapshot.decks[0] && (
												<FlashcardButton
													variant="secondary"
													size="md"
													className={styles.allDoneAction}
													onClick={() =>
														onNavigate(
															"practice",
															snapshot.decks[0]!.id,
														)
													}
												>
													{t("home.freePracticeDeck", {
														deck: snapshot.decks[0].name,
													})}
												</FlashcardButton>
											)
										)}
									</>
								)}
							</section>
							<LearningFootprint
								key={snapshot.learningFootprint.today.date}
								footprint={snapshot.learningFootprint}
								className={styles.overviewFootprint}
								initialOpen={homeViewState?.footprintOpen}
								initialExpanded={homeViewState?.footprintExpanded}
								onOpenStats={onOpenStats}
								onOpenChange={(open) => {
									onHomeViewStateChange?.({ footprintOpen: open });
								}}
								onExpandedChange={(expanded) => {
									onHomeViewStateChange?.({ footprintExpanded: expanded });
								}}
							/>
						</div>
					)}

					{snapshot.decks.length === 0 ? (
						<div className={cls("flashcard-empty", styles.empty)}>
							<div className={cls("flashcard-empty-icon", styles.emptyIcon)}>
								<Inbox size={48} aria-hidden="true" />
							</div>
							<p>{t("home.emptyTitle")}</p>
							<p className={cls("flashcard-empty-hint", styles.emptyHint)}>
								{t("home.emptyHint", { tag: displayTag })}
							</p>
							<div className={styles.emptyExampleWrap}>
								<div className={styles.emptyExampleHeader}>
									<span>{t("home.emptyExampleTitle")}</span>
									<FlashcardButton
										variant="ghost"
										size="sm"
										icon={copiedExample ? Check : Copy}
										onClick={handleCopyExample}
									>
										{copiedExample
											? t("home.copiedExample")
											: t("home.copyExample")}
									</FlashcardButton>
								</div>
								<pre className={styles.emptyExample}>
									<code>{emptyExample}</code>
								</pre>
							</div>
							<div className={styles.homeActions}>
								{addCard}
								<FlashcardButton
									variant="neutral"
									icon={RefreshCcw}
									loading={isLoading}
									disabled={isMutationBusy}
									onClick={() => void home.act({ kind: "refresh" })}
								>
									{t("home.refreshTitle")}
								</FlashcardButton>
								<FlashcardButton
									variant="ghost"
									icon={Settings}
									onClick={onOpenSettings}
								>
									{t("home.configureTags")}
								</FlashcardButton>
								{canChallenge && challenge}
							</div>
						</div>
					) : (
						<div className={cls("flashcard-home-workspace", styles.workspace)}>
							<section
								className="flashcard-deck-index"
								aria-labelledby={deckIndexHeadingId}
							>
								<div
									className={cls(
										"flashcard-deck-index-heading",
										styles.deckIndexHeading,
									)}
								>
									<div className={styles.libraryTitle}>
										<h2 id={deckIndexHeadingId}>
											{t("home.deckSectionTitle")}
										</h2>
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
										{!promoteChallengeToHero && challenge}
									</div>
								</div>

								{showFilterBar && (
									<div className={styles.filterBar}>
										{showSearchInput && (
											<div className={styles.searchWrap}>
												<Search
													size={14}
													className={styles.searchIcon}
													aria-hidden="true"
												/>
												<FlashcardInput
													ref={searchInputRef}
													inputSize="sm"
													type="search"
													value={searchQuery}
													onChange={(event) =>
														setSearchQuery(event.target.value)
													}
													placeholder={t("home.searchDecksPlaceholder")}
													aria-label={t("home.searchDecksLabel")}
													className={styles.searchInput}
												/>
												{searchQuery.length > 0 && (
													<button
														type="button"
														className={styles.searchClear}
														aria-label={t("home.clearSearch")}
														onClick={() => {
															setSearchQuery("");
															searchInputRef.current?.focus();
														}}
													>
														<X size={13} aria-hidden="true" />
													</button>
												)}
											</div>
										)}
										{(hasDueSplit || dueOnly) && (
											<FlashcardButton
												variant="neutral"
												size="sm"
												icon={ListFilter}
												pressed={dueOnly}
												className={styles.dueFilterBtn}
												onClick={() => setDueOnly((current) => !current)}
											>
												{dueDeckCount > 0
													? `${t("home.filterDueOnly")} (${count(dueDeckCount)})`
													: t("home.filterDueOnly")}
											</FlashcardButton>
										)}
										{isFiltering && (
											<>
												<output
													className={styles.filterStatus}
													aria-live="polite"
												>
													{t("home.filterMatchCount", {
														shown: count(filteredDeckCount),
														total: count(snapshot.totals.deckCount),
													})}
												</output>
												<FlashcardButton
													variant="ghost"
													size="sm"
													onClick={() => {
														setSearchQuery("");
														setDueOnly(false);
													}}
												>
													{t("home.clearFilters")}
												</FlashcardButton>
											</>
										)}
										{showCollapseToggle && (
											<FlashcardButton
												variant="ghost"
												size="sm"
												className={styles.collapseAllBtn}
												onClick={toggleAllCategories}
											>
												{t(
													allCollapsed
														? "home.expandCategories"
														: "home.collapseCategories",
												)}
											</FlashcardButton>
										)}
									</div>
								)}

								{groups.length === 0 ? (
									<div className={styles.filterEmpty}>
										<p>{t("home.noMatchingDecks")}</p>
										<FlashcardButton
											variant="neutral"
											size="sm"
											onClick={() => {
												setSearchQuery("");
												setDueOnly(false);
											}}
										>
											{t("home.clearFilters")}
										</FlashcardButton>
									</div>
								) : (
									<ReorderableList
										interaction={sorting}
										language={language}
										strategy={rectSortingStrategy}
										canDrop={(active, over) => {
											const activeZone = zones.get(active);
											return (
												activeZone !== undefined &&
												activeZone === zones.get(over)
											);
										}}
									>
										<div className={styles.deckList}>
											{categorized
												? groups.map(renderCategory)
												: renderRows(groups[0]!, completedGroupId)}
										</div>
									</ReorderableList>
								)}
							</section>
						</div>
					)}
					{snapshot.decks.length === 0 && hasPriorFootprint && (
						<LearningFootprint
							key={snapshot.learningFootprint.today.date}
							footprint={snapshot.learningFootprint}
							initialOpen={homeViewState?.footprintOpen}
							initialExpanded={homeViewState?.footprintExpanded}
							onOpenStats={onOpenStats}
							onOpenChange={(open) => {
								onHomeViewStateChange?.({ footprintOpen: open });
							}}
							onExpandedChange={(expanded) => {
								onHomeViewStateChange?.({ footprintExpanded: expanded });
							}}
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
