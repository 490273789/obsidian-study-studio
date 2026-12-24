import type { MarkdownRendererFn } from "./primitives/Markdown";
import React from "react";
import type { WorkbenchFeatureShortcut } from "../../../core/host/workbench";
import type {
	CardDirection,
	PracticeSelection,
	SpellingSelection,
} from "../../../core/shared/types";
import type { DeckHome } from "../domain/decks/deckHome";
import type {
	ActiveChallengeSnapshot,
	ActivePracticeSnapshot,
	ActiveSpellingSnapshot,
	ActiveStudySnapshot,
	ChallengeResultSnapshot,
	PracticeResultSnapshot,
	SessionLifecycleSnapshot,
	SessionRestartOrigin,
	SpellingResultSnapshot,
	StudyResultSnapshot,
} from "../domain/sessions/sessionLifecycle";
import type {
	AnswerPresentationSnapshot,
	AnswerPresentationTransition,
	PresentedCard,
} from "./answerPresentationTransition";
import type { FlashcardShell } from "./flashcardShell";
import { ChallengeSetupModal, ChallengeSummary, ChallengeView } from "./views/Challenge";
import { CardView } from "./views/Card";
import { DeckHomeSnapshotRoute, HomeRoute, type HomeViewState } from "./views/Home/HomeRoute";
import { PracticeSetup, PracticeSummary, PracticeView } from "./views/Practice";
import { SpellingSummary, SpellingView } from "./views/Spelling";
import { StatsView } from "./views/Stats";
import { StudySetup, StudySummary } from "./views/Study";
import { WordListView } from "./views/WordList";

/** A non-session page the flashcard shell can rest on. */
export type ViewState =
	| { type: "home" }
	| {
			type: "study-setup";
			deckId: string;
			initialStudyOrder?: "sequential" | "random";
			initialDirection?: CardDirection;
	  }
	| { type: "word-list"; deckId: string }
	| {
			type: "practice-setup";
			deckId: string;
			initialSelection?: PracticeSelection;
			initialSpellingSelection?: SpellingSelection;
			initialDirection?: CardDirection;
			initialKind?: "flip" | "spelling";
	  }
	| { type: "challenge-setup" }
	| { type: "stats" };

export function home(): ViewState {
	return Object.freeze({ type: "home" });
}

export function stats(): ViewState {
	return Object.freeze({ type: "stats" });
}

export function challengeSetup(): ViewState {
	return Object.freeze({ type: "challenge-setup" });
}

export function studySetup(
	deckId: string,
	options: {
		readonly initialStudyOrder?: "sequential" | "random";
		readonly initialDirection?: CardDirection;
	} = {},
): ViewState {
	return Object.freeze({
		type: "study-setup",
		deckId,
		...(options.initialStudyOrder ? { initialStudyOrder: options.initialStudyOrder } : {}),
		...(options.initialDirection ? { initialDirection: options.initialDirection } : {}),
	});
}

export function practiceSetup(
	deckId: string,
	options: {
		readonly initialSelection?: PracticeSelection;
		readonly initialSpellingSelection?: SpellingSelection;
		readonly initialDirection?: CardDirection;
		readonly initialKind?: "flip" | "spelling";
	} = {},
): ViewState {
	return Object.freeze({
		type: "practice-setup",
		deckId,
		...(options.initialSelection
			? { initialSelection: Object.freeze({ ...options.initialSelection }) }
			: {}),
		...(options.initialSpellingSelection
			? { initialSpellingSelection: Object.freeze({ ...options.initialSpellingSelection }) }
			: {}),
		...(options.initialDirection ? { initialDirection: options.initialDirection } : {}),
		...(options.initialKind ? { initialKind: options.initialKind } : {}),
	});
}

export function wordList(deckId: string): ViewState {
	return Object.freeze({ type: "word-list", deckId });
}

/** Maps domain restart provenance onto the route vocabulary owned by the shell. */
export function fromRestartOrigin(origin: SessionRestartOrigin): ViewState | null {
	if (origin.mode === "challenge") return challengeSetup();
	if (origin.mode === "study") {
		return studySetup(origin.deckId, {
			initialStudyOrder: origin.studyOrder,
			initialDirection: origin.direction,
		});
	}
	if (origin.mode === "practice") {
		const selection = origin.selection;
		// Explicit card sets restart through the lifecycle rather than a deck-wide setup page.
		if (selection.kind === "identities") return null;
		if (selection.kind === "study-day") {
			return studySetup(origin.deckId, {
				initialStudyOrder: selection.studyOrder,
				initialDirection: origin.direction,
			});
		}
		return practiceSetup(origin.deckId, {
			initialKind: "flip",
			initialSelection: selection,
			initialDirection: origin.direction,
		});
	}
	if (origin.selection.kind === "study-day") return studySetup(origin.deckId);
	return practiceSetup(origin.deckId, {
		initialKind: "spelling",
		initialSpellingSelection: origin.selection,
	});
}

/** The cohesive shell collaborators and host callbacks route pages receive. */
export interface FlashcardPageContext {
	readonly shell: Pick<
		FlashcardShell,
		| "show"
		| "goHome"
		| "navigate"
		| "start"
		| "startChallenge"
		| "exit"
		| "result"
		| "requestMigration"
		| "openCreateCard"
		| "openEditCard"
		| "deleteCard"
	>;
	readonly shellBusy: boolean;
	readonly deckHome: DeckHome;
	readonly deckHomeOwnerId: string;
	readonly shortcuts: readonly WorkbenchFeatureShortcut[];
	readonly flashcardTags?: readonly string[];
	readonly homeViewState?: HomeViewState;
	readonly onHomeViewStateChange?: (patch: Partial<HomeViewState>) => void;
	readonly wordLearningDecks: Readonly<Record<string, boolean>>;
	readonly answerPresentation: {
		readonly transition: AnswerPresentationTransition;
		readonly snapshot: AnswerPresentationSnapshot;
	};
	readonly markdownRenderer: MarkdownRendererFn;
	readonly onOpenSettings: () => void;
	readonly onOpenDeckSettings?: (deckId: string) => void;
	readonly onOpenSourceFile: (path: string) => void;
	readonly onRecordWordListVisit: (startTimeMs: number, endTimeMs: number) => void;
}

/** A resolved page: identity, depth, and the node the shell should render. */
interface ResolvedPage {
	readonly key: string;
	readonly depth: number;
	render(context: FlashcardPageContext): React.ReactNode;
}

const HOME_PAGE: ResolvedPage = Object.freeze({
	key: "home",
	depth: 0,
	render: (context: FlashcardPageContext) => renderHome(context),
});

const SESSION_DEPTH = 2;

function page(key: string, depth: number, render: ResolvedPage["render"]): ResolvedPage {
	return Object.freeze({ key, depth, render });
}

interface ResolvePageInput {
	readonly viewState: Readonly<ViewState>;
	readonly lifecycle: SessionLifecycleSnapshot;
	readonly presentedCard: PresentedCard | null;
	readonly deckHome: DeckHome;
}

/** Resolves the one page identity and content pair; data-missing falls back to home. */
export function resolvePage(input: ResolvePageInput): ResolvedPage {
	const { lifecycle, presentedCard, deckHome } = input;
	if (lifecycle.kind === "active") {
		if (!presentedCard) return HOME_PAGE;
		return resolveActivePage(lifecycle, presentedCard);
	}
	if (lifecycle.kind === "result") {
		return resolveResultPage(lifecycle);
	}
	return resolveViewState(input.viewState, deckHome);
}

function resolveActivePage(
	session:
		| ActiveStudySnapshot
		| ActivePracticeSnapshot
		| ActiveSpellingSnapshot
		| ActiveChallengeSnapshot,
	presentedCard: PresentedCard,
): ResolvedPage {
	const key = `active:${session.mode}`;
	if (session.mode === "study") {
		return page(key, SESSION_DEPTH, (context) => (
			<CardView
				session={session}
				presentedCard={presentedCard}
				transition={context.answerPresentation.transition}
				isTransitioning={
					context.answerPresentation.snapshot.activity.kind === "transitioning"
				}
				cardMotion={context.answerPresentation.snapshot.cardMotion}
				onComplete={context.shell.goHome}
				onEditCard={context.shell.openEditCard}
				onDeleteCard={context.shell.deleteCard}
				onOpenDeckSettings={context.onOpenDeckSettings}
				onClose={() => void context.shell.exit(session.reference)}
				cardPresentation={context.answerPresentation.snapshot.cardPresentation}
			/>
		));
	}
	if (session.mode === "practice") {
		return page(key, SESSION_DEPTH, (context) => (
			<PracticeView
				session={session}
				presentedCard={presentedCard}
				transition={context.answerPresentation.transition}
				isTransitioning={
					context.answerPresentation.snapshot.activity.kind === "transitioning"
				}
				cardMotion={context.answerPresentation.snapshot.cardMotion}
				onEditCard={context.shell.openEditCard}
				onDeleteCard={context.shell.deleteCard}
				onClose={() => void context.shell.exit(session.reference)}
				cardPresentation={context.answerPresentation.snapshot.cardPresentation}
			/>
		));
	}
	if (session.mode === "spelling") {
		return page(key, SESSION_DEPTH, (context) => (
			<SpellingView
				session={session}
				presentedCard={presentedCard}
				transition={context.answerPresentation.transition}
				isTransitioning={
					context.answerPresentation.snapshot.activity.kind === "transitioning"
				}
				cardMotion={context.answerPresentation.snapshot.cardMotion}
				feedback={context.answerPresentation.snapshot.spellingFeedback}
				onEditCard={context.shell.openEditCard}
				onDeleteCard={context.shell.deleteCard}
				onClose={() => void context.shell.exit(session.reference)}
			/>
		));
	}
	if (session.mode === "challenge") {
		return page(key, SESSION_DEPTH, (context) => (
			<ChallengeView
				session={session}
				presentedCard={presentedCard}
				transition={context.answerPresentation.transition}
				isTransitioning={
					context.answerPresentation.snapshot.activity.kind === "transitioning"
				}
				cardMotion={context.answerPresentation.snapshot.cardMotion}
				cardPresentation={context.answerPresentation.snapshot.cardPresentation}
				onClose={() => void context.shell.exit(session.reference)}
			/>
		));
	}
	const unhandledMode: never = session;
	return unhandledMode;
}

function resolveResultPage(
	result:
		| StudyResultSnapshot
		| PracticeResultSnapshot
		| SpellingResultSnapshot
		| ChallengeResultSnapshot,
): ResolvedPage {
	const key = `result:${result.mode}`;
	if (result.mode === "study") {
		return page(key, SESSION_DEPTH, (context) => (
			<StudySummary
				result={result}
				onHome={() => void context.shell.result(result.reference, "home")}
				onRestart={() => void context.shell.result(result.reference, "restart")}
				onPracticeLapses={() =>
					void context.shell.result(result.reference, "practice-lapses")
				}
				isBusy={context.shellBusy}
				markdownRenderer={context.markdownRenderer}
				onOpenSourceFile={context.onOpenSourceFile}
			/>
		));
	}
	if (result.mode === "practice") {
		return page(key, SESSION_DEPTH, (context) => (
			<PracticeSummary
				result={result}
				onRestart={() => void context.shell.result(result.reference, "restart")}
				onPracticeIncorrect={() =>
					void context.shell.result(result.reference, "retry-incorrect")
				}
				onHome={() => void context.shell.result(result.reference, "home")}
				markdownRenderer={context.markdownRenderer}
			/>
		));
	}
	if (result.mode === "spelling") {
		return page(key, SESSION_DEPTH, (context) => (
			<SpellingSummary
				result={result}
				onRetryIncorrect={() =>
					void context.shell.result(result.reference, "retry-incorrect")
				}
				onRestart={() => void context.shell.result(result.reference, "restart")}
				onHome={() => void context.shell.result(result.reference, "home")}
				markdownRenderer={context.markdownRenderer}
			/>
		));
	}
	if (result.mode === "challenge") {
		return page(key, SESSION_DEPTH, (context) => (
			<ChallengeSummary
				result={result}
				onNextLevel={() => void context.shell.result(result.reference, "next-level")}
				onRestart={() => void context.shell.result(result.reference, "restart")}
				onEnd={() => void context.shell.result(result.reference, "home")}
				markdownRenderer={context.markdownRenderer}
			/>
		));
	}
	const unhandledMode: never = result;
	return unhandledMode;
}

function resolveViewState(viewState: Readonly<ViewState>, deckHome: DeckHome): ResolvedPage {
	switch (viewState.type) {
		case "home":
			return HOME_PAGE;
		case "challenge-setup":
			return page("home", 0, (context) => (
				<>
					{renderHome(context)}
					<DeckHomeSnapshotRoute home={context.deckHome}>
						{(snapshot) => (
							<ChallengeSetupModal
								readiness={snapshot.challenge}
								isStarting={context.shellBusy}
								onStart={(challengeMode, intent) =>
									void context.shell.startChallenge(
										{
											mode: "challenge",
											challengeMode,
											intent,
											expectedRoundId: snapshot.challenge.savedRoundId,
										},
										snapshot.challenge.round !== null,
									)
								}
								onClose={context.shell.goHome}
							/>
						)}
					</DeckHomeSnapshotRoute>
				</>
			));
		case "stats":
			return page("stats", 1, (context) => (
				<DeckHomeSnapshotRoute home={context.deckHome}>
					{(snapshot) => (
						<StatsView
							history={snapshot.studyHistory}
							footprint={snapshot.learningFootprint}
							evaluatedAt={snapshot.evaluatedAt}
							decks={snapshot.decks}
							onOpenDeck={(destination, deckId) =>
								void context.shell.navigate(destination, deckId)
							}
							onBack={context.shell.goHome}
						/>
					)}
				</DeckHomeSnapshotRoute>
			));
		case "word-list": {
			const deck = deckHome.getDeck(viewState.deckId);
			if (!deck) return HOME_PAGE;
			return page(`word-list:${viewState.deckId}`, 1, (context) => (
				<WordListView
					key={deck.id}
					deck={deck}
					onBack={context.shell.goHome}
					onRecordVisit={context.onRecordWordListVisit}
				/>
			));
		}
		case "study-setup": {
			const deck = deckHome.getDeck(viewState.deckId);
			if (!deck) return HOME_PAGE;
			const plan = deckHome.getStudySetupPlan(deck.id, viewState.initialStudyOrder);
			if (!plan) return HOME_PAGE;
			return page(`study-setup:${viewState.deckId}`, 1, (context) => (
				<DeckHomeSnapshotRoute home={context.deckHome}>
					{() => {
						const currentPlan = context.deckHome.getStudySetupPlan(
							deck.id,
							viewState.initialStudyOrder,
						);
						const deckSnapshot = context.deckHome
							.getSnapshot()
							.decks.find((d) => d.id === deck.id);
						if (!currentPlan) return renderHome(context);
						return (
							<StudySetup
								key={deck.id}
								deck={deck}
								plan={currentPlan}
								defaultDirection={viewState.initialDirection ?? "normal"}
								spellingEnabled={Boolean(deckSnapshot?.spelling.ready)}
								onStartSession={context.shell.start}
								onOpenPractice={() => context.shell.show(practiceSetup(deck.id))}
								onOpenAddCard={() => context.shell.openCreateCard()}
								onBack={context.shell.goHome}
							/>
						);
					}}
				</DeckHomeSnapshotRoute>
			));
		}
		case "practice-setup": {
			const deck = deckHome.getDeck(viewState.deckId);
			if (!deck) return HOME_PAGE;
			const plan = deckHome.getPracticeSetupPlan(deck.id, viewState.initialSelection);
			if (!plan) return HOME_PAGE;
			return page(`practice-setup:${viewState.deckId}`, 1, (context) => (
				<DeckHomeSnapshotRoute home={context.deckHome}>
					{() => {
						const currentPracticePlan = context.deckHome.getPracticeSetupPlan(
							deck.id,
							viewState.initialSelection,
						);
						const spellingPlan = context.deckHome.getSpellingSetupPlan(
							deck.id,
							viewState.initialSpellingSelection,
						);
						const deckSnapshot = context.deckHome
							.getSnapshot()
							.decks.find((d) => d.id === deck.id);
						if (!currentPracticePlan) return renderHome(context);
						return (
							<PracticeSetup
								key={deck.id}
								deck={deck}
								plan={currentPracticePlan}
								spellingPlan={spellingPlan}
								spellingSnapshot={deckSnapshot?.spelling}
								defaultDirection={viewState.initialDirection ?? "normal"}
								initialDirection={viewState.initialDirection}
								initialKind={viewState.initialKind}
								onStartSession={context.shell.start}
								onOpenStudy={() => context.shell.show(studySetup(deck.id))}
								onOpenAddCard={() => context.shell.openCreateCard()}
								onBack={context.shell.goHome}
							/>
						);
					}}
				</DeckHomeSnapshotRoute>
			));
		}
	}
	const unhandledRoute: never = viewState;
	return unhandledRoute;
}

function renderHome(context: FlashcardPageContext): React.ReactNode {
	return (
		<HomeRoute
			home={context.deckHome}
			ownerId={context.deckHomeOwnerId}
			onNavigate={(destination, deckId) => void context.shell.navigate(destination, deckId)}
			onRequestMigration={context.shell.requestMigration}
			onOpenSourceFile={context.onOpenSourceFile}
			onOpenStats={() => context.shell.show(stats())}
			onOpenSettings={context.onOpenSettings}
			onOpenDeckSettings={context.onOpenDeckSettings}
			onOpenAddCard={() => context.shell.openCreateCard()}
			onOpenChallenge={() => context.shell.show(challengeSetup())}
			shortcuts={context.shortcuts}
			homeViewState={context.homeViewState}
			onHomeViewStateChange={context.onHomeViewStateChange}
			flashcardTags={context.flashcardTags}
		/>
	);
}
