import React, {
	useCallback,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useSyncExternalStore,
} from "react";
import { App, type Component, MarkdownRenderer, Notice, TFile } from "obsidian";
import type { ScopedWorkbenchSettings } from "../../../core/host/settingsSlices";
import type { WorkbenchFeatureShortcut } from "../../../core/host/workbench";
import type { DeckHome } from "../domain/decks/deckHome";
import { type SessionLifecycle } from "../domain/sessions/sessionLifecycle";
import { CardEditorModal } from "./views/Card";
import { DeckSettingsModal } from "./views/DeckSettings";
import { createTranslator } from "../strings/index";
import { handleCardContextMenu } from "../obsidian/cardContextMenu";
import { ConfirmDialog } from "../../../core/ui/primitives/ConfirmDialog";
import type { CardIdentityContinuity } from "../domain/identity/cardIdentityContinuity";
import type { PronunciationRuntime } from "../domain/pronunciation";
import { ModalProvider } from "../../../core/ui/primitives/Modal";
import { createAnswerPresentationTransition } from "./answerPresentationTransition";
import { FlashcardShell } from "./flashcardShell";
import { resolvePage, type FlashcardPageContext } from "./routes";
import { createHomeViewState, type HomeViewState } from "./views/Home/HomeRoute";
import { InputVisibilityProvider } from "./hooks/useSessionInputVisibility";
import { CardPresentationProvider } from "./presentation/context";
import { ReadingProvider, type ReadingServices } from "./views/Reading/ReadingEntry";
import styles from "./FlashcardApp.module.scss";

interface FlashcardAppProps {
	reading?: ReadingServices;
	app: App;
	modalHost: HTMLElement;
	sessionLifecycle: SessionLifecycle;
	cardIdentityContinuity: CardIdentityContinuity;
	pronunciationRuntime: PronunciationRuntime;
	deckHome: DeckHome;
	settings: ScopedWorkbenchSettings<"flashcards">;
	shortcuts: readonly WorkbenchFeatureShortcut[];
	onOpenSettings: () => void;
}

export const FlashcardApp: React.FC<FlashcardAppProps> = ({
	app,
	modalHost,
	reading,
	cardIdentityContinuity,
	sessionLifecycle,
	pronunciationRuntime,
	deckHome,
	settings,
	shortcuts,
	onOpenSettings,
}) => {
	const deckHomeOwnerId = useId();
	const homeViewStateStore = useMemo(() => {
		let state = createHomeViewState();
		return {
			get: () => state,
			update: (patch: Partial<HomeViewState>) => {
				state = { ...state, ...patch };
			},
		};
	}, []);
	const t = useMemo(() => createTranslator(settings.language), [settings.language]);
	const resolvedStarterTag = useMemo(() => {
		const raw = settings.flashcardTags?.find((tag) => tag.trim())?.trim();
		if (!raw) return "#wordTag";
		return raw.startsWith("#") ? raw : `#${raw}`;
	}, [settings.flashcardTags]);

	const shell = useMemo(
		() =>
			new FlashcardShell({
				lifecycle: sessionLifecycle,
				home: deckHome,
				continuity: cardIdentityContinuity,
				ownerId: deckHomeOwnerId,
				notify: (message) => {
					new Notice(message);
				},
			}),
		[sessionLifecycle, deckHome, cardIdentityContinuity, deckHomeOwnerId],
	);
	useLayoutEffect(() => shell.setLanguage(settings.language), [shell, settings.language]);
	useLayoutEffect(() => shell.setStarterTag(resolvedStarterTag), [shell, resolvedStarterTag]);
	useLayoutEffect(() => shell.mount(), [shell]);
	const {
		view: viewState,
		confirmation,
		busy: shellBusy,
		editor: cardEditor,
	} = useSyncExternalStore(shell.subscribe, shell.getSnapshot);
	const subscribeDeckHome = useCallback(
		(listener: () => void) => deckHome.subscribe(listener),
		[deckHome],
	);
	const readDeckHome = useCallback(() => deckHome.getSnapshot(), [deckHome]);
	const homeSnapshot = useSyncExternalStore(subscribeDeckHome, readDeckHome, readDeckHome);
	const activeDeckSettingsDraft =
		viewState.type !== "home" && homeSnapshot.settingsDraft?.ownerId === deckHomeOwnerId
			? homeSnapshot.settingsDraft
			: null;
	const isMigratingDeck =
		homeSnapshot.mutation?.kind === "migrating" ||
		homeSnapshot.mutation?.kind === "preparing-migration";

	const answerPresentationTransition = useMemo(
		() =>
			createAnswerPresentationTransition({
				lifecycle: sessionLifecycle,
				pronunciationRuntime,
				notify: (message) => {
					new Notice(message);
				},
			}),
		[pronunciationRuntime, sessionLifecycle],
	);
	useLayoutEffect(() => {
		answerPresentationTransition.setWordLearningDecks(settings.wordLearningDecks);
	}, [answerPresentationTransition, settings.wordLearningDecks]);
	const subscribeAnswerPresentation = useCallback(
		(listener: () => void) => answerPresentationTransition.subscribe(listener),
		[answerPresentationTransition],
	);
	const readAnswerPresentation = useCallback(
		() => answerPresentationTransition.getSnapshot(),
		[answerPresentationTransition],
	);
	const answerPresentationSnapshot = useSyncExternalStore(
		subscribeAnswerPresentation,
		readAnswerPresentation,
		readAnswerPresentation,
	);

	const renderMarkdown = useCallback(
		(content: string, el: HTMLElement, component: Component, sourcePath: string) => {
			return MarkdownRenderer.render(app, content, el, sourcePath, component);
		},
		[app],
	);

	// Keep one callback identity per word-list deck so the memoized WordListView
	// keeps its props when an unrelated deck-home revision re-renders this app.
	const wordListDeckId = viewState.type === "word-list" ? viewState.deckId : null;
	const handleRecordWordListVisit = useCallback(
		(startTimeMs: number, endTimeMs: number) => {
			if (wordListDeckId === null) return;
			void deckHome.act({
				kind: "record-word-list-visit",
				deckId: wordListDeckId,
				startTimeMs,
				endTimeMs,
			});
		},
		[deckHome, wordListDeckId],
	);

	const handleOpenDeckSettings = useCallback(
		(deckId: string) => {
			void deckHome.act({ kind: "open-settings", ownerId: deckHomeOwnerId, deckId });
		},
		[deckHome, deckHomeOwnerId],
	);

	const handleOpenSourceFile = useCallback(
		(filePath: string) => {
			const file = app.vault.getAbstractFileByPath(filePath);
			if (file instanceof TFile) {
				void app.workspace.getLeaf(false).openFile(file);
			} else {
				new Notice(t("notice.sourceMissing", { filePath }));
			}
		},
		[app, t],
	);

	const pageContext: FlashcardPageContext = {
		shell,
		shellBusy,
		deckHome,
		deckHomeOwnerId,
		shortcuts,
		flashcardTags: settings.flashcardTags,
		homeViewState: homeViewStateStore.get(),
		onHomeViewStateChange: homeViewStateStore.update,
		wordLearningDecks: settings.wordLearningDecks,
		answerPresentation: {
			transition: answerPresentationTransition,
			snapshot: answerPresentationSnapshot,
		},
		markdownRenderer: renderMarkdown,
		onOpenSettings,
		onOpenDeckSettings: handleOpenDeckSettings,
		onOpenSourceFile: handleOpenSourceFile,
		onRecordWordListVisit: handleRecordWordListVisit,
	};

	const page = resolvePage({
		viewState,
		lifecycle: answerPresentationSnapshot.lifecycle,
		presentedCard: answerPresentationSnapshot.presentedCard,
		deckHome,
	});

	// Only page changes restart the animation. Card progress, settings updates,
	// and the challenge setup overlay keep the current page (and its local state).
	const pageTransition = shell.resolveTransition(page);
	const pageTransitionRef = useRef<HTMLDivElement | null>(null);

	// The CSS entrance starts when the keyed page is inserted. If the commit runs
	// heavy layout work afterwards, the first painted frame can already be near
	// the end of the animation, which reads as "no animation" at all. Rewinding
	// the animation in the last layout effect keeps the whole entrance visible.
	useLayoutEffect(() => {
		for (const animation of pageTransitionRef.current?.getAnimations?.() ?? []) {
			animation.currentTime = 0;
			animation.play();
		}
	}, [pageTransition.key]);

	const handleCardMenu = useCallback(
		(event: React.MouseEvent) => handleCardContextMenu(event, { t }),
		[t],
	);

	return (
		<InputVisibilityProvider host={modalHost}>
			<ModalProvider host={modalHost}>
				<CardPresentationProvider
					markdownRenderer={renderMarkdown}
					pronunciationRuntime={pronunciationRuntime}
					onCardContextMenu={handleCardMenu}
					onOpenSourceFile={handleOpenSourceFile}
				>
					<ReadingProvider
						host={
							reading
								? {
										...reading,
										home: deckHome,
										lifecycle: sessionLifecycle,
										prefs: settings.readingPreferences ?? {},
										onOpenWordList: (deckId) => {
											void shell.navigate("word-list", deckId);
										},
										onOpenStudy: (deckId) => {
											void shell.navigate("study", deckId);
										},
										onCreateDeck: () => {
											shell.openCreateCard();
										},
									}
								: null
						}
					>
						<div
							key={pageTransition.key}
							ref={pageTransitionRef}
							className={styles.pageTransition}
							data-page={pageTransition.key}
							data-direction={pageTransition.direction}
						>
							{page.render(pageContext)}
						</div>
					</ReadingProvider>
					{cardEditor && (
						<CardEditorModal
							key={cardEditor.id}
							mode={cardEditor.mode}
							decks={deckHome.getSnapshot().decks}
							initialDeckId={cardEditor.deckId}
							starterTag={cardEditor.starterTag}
							initialFront={cardEditor.front}
							initialBack={cardEditor.back}
							initialExplanation={cardEditor.explanation}
							isSaving={cardEditor.saving}
							error={cardEditor.error}
							onSave={(draft) => shell.saveCard(cardEditor.id, draft)}
							onClose={() => shell.closeCardEditor(cardEditor.id)}
						/>
					)}
					{activeDeckSettingsDraft && (
						<DeckSettingsModal
							draft={activeDeckSettingsDraft}
							isSaving={
								homeSnapshot.mutation?.kind === "saving-settings" &&
								homeSnapshot.mutation.deckId === activeDeckSettingsDraft.deckId
							}
							isMigratingIdentity={isMigratingDeck}
							onChange={(change) => {
								void deckHome.act({
									kind: "change-settings",
									ownerId: deckHomeOwnerId,
									change,
								});
							}}
							onSave={async () => {
								await deckHome.act({
									kind: "save-settings",
									ownerId: deckHomeOwnerId,
								});
							}}
							onOpenSourceFile={() =>
								handleOpenSourceFile(activeDeckSettingsDraft.filePath)
							}
							onMigrateIdentity={() =>
								shell.requestMigration(activeDeckSettingsDraft.deckId)
							}
							onClose={() => {
								void deckHome.act({
									kind: "cancel-settings",
									ownerId: deckHomeOwnerId,
								});
							}}
						/>
					)}
					{confirmation && (
						<ConfirmDialog
							key={confirmation.id}
							title={confirmation.title}
							message={confirmation.message}
							confirmText={confirmation.confirmText}
							cancelText={t("common.cancel")}
							kicker={t("common.confirmAction")}
							tone={confirmation.tone}
							onConfirm={() => shell.respond(confirmation.id, true)}
							onCancel={() => shell.respond(confirmation.id, false)}
						/>
					)}
				</CardPresentationProvider>
			</ModalProvider>
		</InputVisibilityProvider>
	);
};
