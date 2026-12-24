import type {
	ActiveChallengeReference,
	ActiveChallengeSnapshot,
	ActivePracticeReference,
	ActiveSpellingReference,
	ActiveStudyReference,
	ActivePracticeSnapshot,
	ActiveStudySnapshot,
	LifecycleRejection,
	LifecycleOutcome,
	SessionCardSnapshot,
	SessionLifecycle,
	SessionLifecycleSnapshot,
	SpellingLifecycleFeedback,
} from "../domain/sessions/sessionLifecycle";
import type { ChallengeQuestionMode } from "../domain/sessions/challengeSessionEngine";
import type { CardDirection, StudyRating } from "../../../core/shared/types";
import { normalizePronunciationText } from "../domain/pronunciation";
import type { PronunciationOutcome, PronunciationRuntime } from "../domain/pronunciation/types";
import { extractSpellingWord } from "../domain/cards/spellingWord";

export type AnswerPresentationAction =
	| {
			readonly kind: "card-reveal";
			readonly reference:
				| ActiveStudyReference
				| ActivePracticeReference
				| ActiveChallengeReference;
	  }
	| {
			readonly kind: "card-toggle-auto-pronunciation";
			readonly reference: ActiveStudyReference | ActivePracticeReference;
	  }
	| {
			readonly kind: "challenge-answer";
			readonly reference: ActiveChallengeReference;
			readonly correct?: boolean;
			readonly input?: string;
	  }
	| { readonly kind: "challenge-reveal"; readonly reference: ActiveChallengeReference }
	| { readonly kind: "challenge-continue"; readonly reference: ActiveChallengeReference }
	| {
			readonly kind: "study-answer";
			readonly reference: ActiveStudyReference;
			readonly rating: StudyRating;
	  }
	| { readonly kind: "study-previous"; readonly reference: ActiveStudyReference }
	| {
			readonly kind: "practice-answer";
			readonly reference: ActivePracticeReference;
			readonly correct: boolean;
	  }
	| { readonly kind: "practice-previous"; readonly reference: ActivePracticeReference }
	| {
			readonly kind: "spelling-answer";
			readonly reference: ActiveSpellingReference;
			readonly input: string;
	  };

type AnswerPresentationActionKind = AnswerPresentationAction["kind"];

export interface CardPresentationSnapshot {
	readonly answerVisible: boolean;
	readonly autoPronunciationEnabled: boolean;
	readonly pronunciationEnabled: boolean;
	readonly pronunciationWord: string | null;
}

export type CardMotion = {
	readonly durationMs: number;
	readonly direction: "forward" | "backward";
} | null;

export type PresentedCardKind = "study" | "practice" | "challenge" | "spelling";

/**
 * The one card encounter currently on screen. The encounter key follows
 * `GLOSSARY.md`'s 卡片呈现 rule; the presentation key adds the interaction phase
 * that must remount a mode's local inputs (challenge feedback). Both are
 * computed here so no view re-derives its own key.
 */
export interface PresentedCard {
	readonly kind: PresentedCardKind;
	readonly card: SessionCardSnapshot;
	readonly direction: CardDirection;
	readonly questionMode?: ChallengeQuestionMode;
	readonly encounterKey: string;
	readonly presentationKey: string;
}

export interface AnswerPresentationSnapshot {
	readonly cardMotion: CardMotion;
	readonly lifecycle: SessionLifecycleSnapshot;
	readonly presentedCard: PresentedCard | null;
	readonly cardPresentation: CardPresentationSnapshot;
	readonly activity:
		| { readonly kind: "idle" }
		| { readonly kind: "transitioning"; readonly action: AnswerPresentationActionKind };
	readonly spellingFeedback: Readonly<SpellingLifecycleFeedback> | null;
}

type AnswerPresentationOutcome =
	| {
			readonly kind: "applied";
			readonly studyCompleted: boolean;
			readonly feedback?: Readonly<SpellingLifecycleFeedback>;
	  }
	| { readonly kind: "rejected"; readonly reason: LifecycleRejection | "inactive" }
	| { readonly kind: "failed"; readonly message: string; readonly retryable: boolean }
	| { readonly kind: "cancelled" };

export interface AnswerPresentationClock {
	setTimeout(callback: () => void, delay: number): unknown;
	clearTimeout(handle: unknown): void;
}

interface CreateAnswerPresentationTransitionOptions {
	lifecycle: SessionLifecycle;
	clock?: AnswerPresentationClock;
	pronunciationRuntime?: PronunciationRuntime;
	wordLearningDecks?: Readonly<Record<string, boolean>>;
	now?: () => number;
	prepareSpellingAdvance?: (feedback: SpellingLifecycleFeedback) => Promise<number>;
	notify?: (message: string) => void;
}

export interface AnswerPresentationTransition {
	getSnapshot(): AnswerPresentationSnapshot;
	subscribe(listener: () => void): () => void;
	act(action: AnswerPresentationAction): Promise<AnswerPresentationOutcome>;
	pronounce(): void;
	setWordLearningDecks(decks: Readonly<Record<string, boolean>>): void;
}

interface PendingDelay {
	handle: unknown;
	resolve: (completed: boolean) => void;
}

const browserClock: AnswerPresentationClock = {
	setTimeout: (callback, delay) => globalThis.setTimeout(callback, delay),
	clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const DEFAULT_SPELLING_FEEDBACK_DELAY = 550;
const MAX_AUTO_PRONUNCIATION_WAIT_MS = 8000;

export function shouldAutoPronounceSpellingFeedback(feedbackKind: string): boolean {
	return feedbackKind === "retrieval-correct" || feedbackKind === "correction-correct";
}

export function createAnswerPresentationTransition(
	options: CreateAnswerPresentationTransitionOptions,
): AnswerPresentationTransition {
	return new DefaultAnswerPresentationTransition(options);
}

class DefaultAnswerPresentationTransition implements AnswerPresentationTransition {
	private readonly listeners = new Set<() => void>();
	private readonly clock: AnswerPresentationClock;
	private readonly pronunciationRuntime?: PronunciationRuntime;
	private readonly now: () => number;
	private readonly prepareSpellingAdvance: (
		feedback: SpellingLifecycleFeedback,
	) => Promise<number>;
	private latestLifecycle: SessionLifecycleSnapshot;
	private presentedLifecycle!: SessionLifecycleSnapshot;
	private activity: AnswerPresentationSnapshot["activity"] = { kind: "idle" };
	private cardMotion: CardMotion = null;
	private spellingFeedback: SpellingLifecycleFeedback | null = null;
	private feedbackCardIdentity: string | null = null;
	private snapshot: AnswerPresentationSnapshot;
	private unsubscribeLifecycle: (() => void) | null = null;
	private generation = 0;
	private pendingDelay: PendingDelay | null = null;
	private cancelPendingSpellingAdvance: (() => void) | null = null;
	private wordLearningDecks: Readonly<Record<string, boolean>>;
	private answerVisible = false;
	private autoPronunciationEnabled = false;
	private autoPronunciationAttempted = false;
	// Track every semantic change, including those hidden behind a pending commit/delay.
	private latestCardPresentation = 0;
	private presentedCardPresentation = 0;
	private latestCardScope = 0;
	private presentedCardScope = 0;
	// One presented encounter at a time; keys are computed only when a presented
	// lifecycle frame actually changes, never per render or per latest snapshot.
	private presentedCard: PresentedCard | null = null;
	private presentedCardScopeKey: string | null = null;
	private presentedCardBase: string | null = null;
	private spellingEncounterGeneration = 0;
	private presentedSpellingPhase: "retrieval" | "correction" | null = null;

	constructor(private readonly options: CreateAnswerPresentationTransitionOptions) {
		this.clock = options.clock ?? browserClock;
		this.pronunciationRuntime = options.pronunciationRuntime;
		this.wordLearningDecks = { ...options.wordLearningDecks };
		this.now = options.now ?? Date.now;
		this.prepareSpellingAdvance =
			options.prepareSpellingAdvance ??
			((feedback) => this.defaultPrepareSpellingAdvance(feedback));
		this.latestLifecycle = options.lifecycle.getSnapshot();
		this.setPresentedLifecycle(this.latestLifecycle);
		this.snapshot = this.buildSnapshot();
	}

	readonly getSnapshot = (): AnswerPresentationSnapshot => {
		return this.snapshot;
	};

	setWordLearningDecks(decks: Readonly<Record<string, boolean>>): void {
		const previouslyEnabled = this.getCardPresentation().pronunciationEnabled;
		this.wordLearningDecks = { ...decks };
		if (previouslyEnabled && !this.getCardPresentation().pronunciationEnabled) {
			this.pronunciationRuntime?.stop();
		}
		this.autoPronounceCard();
		this.publish();
	}

	pronounce(): void {
		const word = this.getCardPresentation().pronunciationWord;
		if (!word || !this.pronunciationRuntime) return;
		const normalized = normalizePronunciationText(word);
		if (!normalized) return;
		void this.pronunciationRuntime.speak(normalized, "manual");
	}

	readonly subscribe = (listener: () => void): (() => void) => {
		const firstSubscriber = this.listeners.size === 0;
		this.listeners.add(listener);
		if (firstSubscriber) this.activate();
		return () => {
			this.listeners.delete(listener);
			if (this.listeners.size === 0) this.deactivate();
		};
	};

	async act(action: AnswerPresentationAction): Promise<AnswerPresentationOutcome> {
		if (this.listeners.size === 0) return { kind: "rejected", reason: "inactive" };
		if (this.activity.kind !== "idle") return { kind: "rejected", reason: "busy" };
		if (action.kind === "card-reveal" || action.kind === "card-toggle-auto-pronunciation") {
			return this.applyCardAction(action);
		}

		const generation = ++this.generation;
		this.activity = { kind: "transitioning", action: action.kind };
		this.publish();
		const outcome = await this.applyLifecycleAction(action);

		if (!this.isCurrent(generation)) return { kind: "cancelled" };
		if (outcome.snapshot.revision >= this.latestLifecycle.revision) {
			this.observeLifecycle(outcome.snapshot);
		}
		if (outcome.kind === "rejected") {
			this.settle();
			return { kind: "rejected", reason: outcome.reason };
		}
		if (outcome.kind === "failed") {
			this.settle();
			this.options.notify?.(outcome.failure.message);
			return {
				kind: "failed",
				message: outcome.failure.message,
				retryable: outcome.failure.retryable,
			};
		}

		const studyCompleted = action.kind === "study-answer" && outcome.snapshot.kind === "idle";
		if (action.kind === "spelling-answer") {
			if (!outcome.feedback) {
				this.settle();
				return { kind: "rejected", reason: "action-not-available" };
			}
			const feedback = cloneFeedback(outcome.feedback);
			this.spellingFeedback = feedback;
			this.feedbackCardIdentity = getCurrentCardIdentity(this.presentedLifecycle);
			this.publish();
			if (isIncorrectSpellingFeedback(feedback)) {
				this.settle();
				return { kind: "applied", studyCompleted: false, feedback };
			}
			const delay = await this.prepareSpellingAdvance(feedback);
			if (!this.isCurrent(generation)) return { kind: "cancelled" };
			this.beginCardExit(action.kind, outcome.snapshot, Math.max(0, delay));
			if (!(await this.waitForDelay(Math.max(0, delay), generation))) {
				return { kind: "cancelled" };
			}
			this.settle();
			return { kind: "applied", studyCompleted: false, feedback };
		}

		const delay = getTransitionDelay(action.kind, outcome.snapshot);
		this.beginCardExit(action.kind, outcome.snapshot, delay);
		if (!(await this.waitForDelay(delay, generation))) return { kind: "cancelled" };
		this.settle();
		return { kind: "applied", studyCompleted };
	}

	private activate(): void {
		this.cancelPendingTransition();
		this.latestLifecycle = this.options.lifecycle.getSnapshot();
		this.setPresentedLifecycle(this.latestLifecycle);
		this.resetCardPresentation();
		this.activity = { kind: "idle" };
		this.spellingFeedback = null;
		this.feedbackCardIdentity = null;
		this.snapshot = this.buildSnapshot();
		this.unsubscribeLifecycle = this.options.lifecycle.subscribe(() => {
			this.observeLifecycle(this.options.lifecycle.getSnapshot());
			if (this.activity.kind === "idle") {
				this.presentLatestLifecycle();
				this.clearFeedbackForDifferentCard();
				this.publish();
			}
		});
	}

	private deactivate(): void {
		this.unsubscribeLifecycle?.();
		this.unsubscribeLifecycle = null;
		this.cancelPendingTransition();
		this.latestLifecycle = this.options.lifecycle.getSnapshot();
		this.setPresentedLifecycle(this.latestLifecycle);
		this.resetCardPresentation();
		this.activity = { kind: "idle" };
		this.spellingFeedback = null;
		this.feedbackCardIdentity = null;
		this.snapshot = this.buildSnapshot();
	}

	private applyLifecycleAction(
		action: Exclude<
			AnswerPresentationAction,
			{ kind: "card-reveal" | "card-toggle-auto-pronunciation" }
		>,
	): Promise<LifecycleOutcome> {
		switch (action.kind) {
			case "challenge-answer":
				return this.options.lifecycle.act(
					action.reference,
					action.input !== undefined
						? { kind: "answer", input: action.input }
						: { kind: "answer", correct: action.correct === true },
				);
			case "challenge-reveal":
				return this.options.lifecycle.act(action.reference, { kind: "reveal" });
			case "challenge-continue":
				return this.options.lifecycle.act(action.reference, { kind: "continue" });
			case "study-answer":
				return this.options.lifecycle.act(action.reference, {
					kind: "answer",
					rating: action.rating,
				});
			case "study-previous":
				return this.options.lifecycle.act(action.reference, { kind: "previous" });
			case "practice-answer":
				return this.options.lifecycle.act(action.reference, {
					kind: "answer",
					correct: action.correct,
				});
			case "practice-previous":
				return this.options.lifecycle.act(action.reference, { kind: "previous" });
			case "spelling-answer":
				return this.options.lifecycle.act(action.reference, {
					kind: "answer",
					input: action.input,
				});
		}
	}

	private waitForDelay(delay: number, generation: number): Promise<boolean> {
		return new Promise((resolve) => {
			const handle = this.clock.setTimeout(() => {
				this.pendingDelay = null;
				resolve(this.isCurrent(generation));
			}, delay);
			this.pendingDelay = { handle, resolve };
		});
	}

	private beginCardExit(
		action: AnswerPresentationActionKind,
		next: SessionLifecycleSnapshot,
		durationMs: number,
	): void {
		// Error feedback and correction remain on the current question.
		if (
			action === "challenge-reveal" ||
			(action === "challenge-answer" &&
				next.kind === "active" &&
				next.mode === "challenge" &&
				next.phase === "feedback")
		)
			return;
		this.cardMotion = Object.freeze({
			durationMs: Number.isFinite(durationMs) ? durationMs : 0,
			direction:
				action === "study-previous" || action === "practice-previous"
					? "backward"
					: "forward",
		});
		this.publish();
	}

	private settle(): void {
		this.cardMotion = null;
		this.presentLatestLifecycle();
		this.activity = { kind: "idle" };
		this.clearFeedbackForDifferentCard();
		this.publish();
	}

	private isCurrentCardReference(
		reference: ActiveStudyReference | ActivePracticeReference | ActiveChallengeReference,
		mode: "study" | "practice" | "challenge",
	): boolean {
		const currentReference = this.latestLifecycle.reference;
		return (
			reference.mode === mode &&
			reference.key === currentReference.key &&
			reference.revision === currentReference.revision
		);
	}

	private applyCardAction(
		action: Extract<
			AnswerPresentationAction,
			{ kind: "card-reveal" | "card-toggle-auto-pronunciation" }
		>,
	): AnswerPresentationOutcome {
		if (action.kind === "card-toggle-auto-pronunciation") {
			const current = getSessionCard(this.presentedLifecycle);
			if (!current) return { kind: "rejected", reason: "action-not-available" };
			if (!this.isCurrentCardReference(action.reference, current.mode)) {
				return { kind: "rejected", reason: "stale-reference" };
			}
			this.autoPronunciationEnabled = !this.autoPronunciationEnabled;
			this.autoPronunciationAttempted = false;
			if (!this.autoPronunciationEnabled) this.pronunciationRuntime?.stop();
			this.autoPronounceCard();
			this.publish();
			return { kind: "applied", studyCompleted: false };
		}

		const current = getRevealableCard(this.presentedLifecycle);
		if (
			!current ||
			(current.mode === "challenge" &&
				(current.questionMode === "spelling" || current.phase === "feedback"))
		) {
			return { kind: "rejected", reason: "action-not-available" };
		}
		if (!this.isCurrentCardReference(action.reference, current.mode)) {
			return { kind: "rejected", reason: "stale-reference" };
		}
		this.answerVisible = true;
		this.autoPronounceCard();
		this.publish();
		return { kind: "applied", studyCompleted: false };
	}

	private observeLifecycle(next: SessionLifecycleSnapshot): void {
		if (!sameCardScope(this.latestLifecycle, next)) this.latestCardScope++;
		if (!sameCardPresentation(this.latestLifecycle, next)) this.latestCardPresentation++;
		this.latestLifecycle = next;
	}

	private presentLatestLifecycle(): void {
		const previouslyEnabled = this.getCardPresentation().pronunciationEnabled;
		const presentationChanged = this.latestCardPresentation !== this.presentedCardPresentation;
		if (presentationChanged) {
			if (getSessionCard(this.presentedLifecycle) || getSessionCard(this.latestLifecycle)) {
				this.pronunciationRuntime?.stop();
			}
			this.answerVisible = false;
			this.autoPronunciationAttempted = false;
		}
		if (this.latestCardScope !== this.presentedCardScope) {
			this.autoPronunciationEnabled = false;
		}
		this.setPresentedLifecycle(this.latestLifecycle);
		this.presentedCardPresentation = this.latestCardPresentation;
		this.presentedCardScope = this.latestCardScope;
		if (
			!presentationChanged &&
			previouslyEnabled &&
			!this.getCardPresentation().pronunciationEnabled
		) {
			this.pronunciationRuntime?.stop();
		}
		this.autoPronounceCard();
	}

	private resetCardPresentation(): void {
		this.answerVisible = false;
		this.autoPronunciationEnabled = false;
		this.autoPronunciationAttempted = false;
		this.presentedCardPresentation = this.latestCardPresentation;
		this.presentedCardScope = this.latestCardScope;
	}

	private setPresentedLifecycle(next: SessionLifecycleSnapshot): void {
		this.presentedLifecycle = next;
		this.advancePresentedCard(next);
	}

	private advancePresentedCard(next: SessionLifecycleSnapshot): void {
		if (next.kind !== "active") {
			this.presentedCard = null;
			this.presentedCardScopeKey = null;
			this.presentedCardBase = null;
			this.spellingEncounterGeneration = 0;
			this.presentedSpellingPhase = null;
			return;
		}

		const scope = `${next.mode}:${next.reference.key}`;
		if (scope !== this.presentedCardScopeKey) {
			this.presentedCardScopeKey = scope;
			this.presentedCardBase = null;
			this.spellingEncounterGeneration = 0;
			this.presentedSpellingPhase = null;
		}

		if (next.mode === "challenge") {
			const base = JSON.stringify([
				next.currentCard.identity,
				next.currentCard.front,
				next.currentCard.back,
				next.questionMode,
			]);
			this.presentedCardBase = base;
			const answerCount = next.answerEventCount - (next.phase === "feedback" ? 1 : 0);
			const encounterKey = JSON.stringify([scope, base, answerCount]);
			this.presentedCard = Object.freeze({
				kind: "challenge" as const,
				card: next.currentCard,
				direction:
					next.questionMode === "normal" ? ("normal" as const) : ("reversed" as const),
				questionMode: next.questionMode,
				encounterKey,
				presentationKey: JSON.stringify([encounterKey, next.phase]),
			});
			return;
		}

		if (next.mode === "spelling") {
			const base = JSON.stringify([
				next.currentCard.identity,
				next.currentCard.front,
				next.currentCard.back,
			]);
			if (base !== this.presentedCardBase) {
				this.presentedCardBase = base;
				this.spellingEncounterGeneration = 0;
			} else if (this.presentedSpellingPhase === "correction" && next.phase === "retrieval") {
				this.spellingEncounterGeneration++;
			}
			this.presentedSpellingPhase = next.phase;
			const encounterKey = JSON.stringify([
				scope,
				base,
				next.progress.completed,
				this.spellingEncounterGeneration,
			]);
			this.presentedCard = Object.freeze({
				kind: "spelling" as const,
				card: next.currentCard,
				direction: "reversed" as const,
				encounterKey,
				presentationKey: encounterKey,
			});
			return;
		}

		const base = JSON.stringify([
			next.currentCard.identity,
			next.currentCard.front,
			next.currentCard.back,
			next.direction,
		]);
		this.presentedCardBase = base;
		this.presentedSpellingPhase = null;
		const encounterKey = JSON.stringify([scope, base, next.answerEventCount]);
		this.presentedCard = Object.freeze({
			kind: next.mode,
			card: next.currentCard,
			direction: next.direction,
			encounterKey,
			presentationKey: encounterKey,
		});
	}

	private getCardPresentation(): CardPresentationSnapshot {
		const current = getSessionCard(this.presentedLifecycle);
		const revealable = getRevealableCard(this.presentedLifecycle);
		const challengeFeedback =
			revealable?.mode === "challenge" && revealable.phase === "feedback";
		const challengeSpellingQuestion =
			revealable?.mode === "challenge" &&
			revealable.questionMode === "spelling" &&
			revealable.phase === "question";
		const pronunciationEnabled = Boolean(
			current && this.wordLearningDecks[current.currentCard.currentDeckId],
		);
		return {
			answerVisible:
				challengeFeedback ||
				(revealable !== null && !challengeSpellingQuestion && this.answerVisible),
			autoPronunciationEnabled: current !== null && this.autoPronunciationEnabled,
			pronunciationEnabled,
			pronunciationWord:
				pronunciationEnabled && current
					? extractSpellingWord(current.currentCard.front)
					: null,
		};
	}

	private autoPronounceCard(): void {
		const current = getSessionCard(this.presentedLifecycle);
		const presentation = this.getCardPresentation();
		if (
			this.listeners.size === 0 ||
			!this.pronunciationRuntime ||
			!current ||
			!presentation.autoPronunciationEnabled ||
			!presentation.pronunciationWord ||
			(current.direction === "reversed" && !presentation.answerVisible) ||
			this.autoPronunciationAttempted
		)
			return;
		this.autoPronunciationAttempted = true;
		try {
			void this.pronunciationRuntime
				.speak(presentation.pronunciationWord, "auto")
				.catch(() => undefined);
		} catch {
			// Automatic playback errors stay silent; manual playback owns its notices.
		}
	}

	private clearFeedbackForDifferentCard(): void {
		if (
			this.feedbackCardIdentity !== null &&
			getCurrentCardIdentity(this.presentedLifecycle) === this.feedbackCardIdentity
		) {
			return;
		}
		this.spellingFeedback = null;
		this.feedbackCardIdentity = null;
	}

	private cancelPendingTransition(): void {
		this.cardMotion = null;
		this.generation++;
		this.pronunciationRuntime?.stop();
		if (this.cancelPendingSpellingAdvance) {
			this.cancelPendingSpellingAdvance();
			this.cancelPendingSpellingAdvance = null;
		}
		if (this.pendingDelay) {
			this.clock.clearTimeout(this.pendingDelay.handle);
			this.pendingDelay.resolve(false);
			this.pendingDelay = null;
		}
	}

	private async defaultPrepareSpellingAdvance(
		feedback: SpellingLifecycleFeedback,
	): Promise<number> {
		if (!this.pronunciationRuntime || !shouldAutoPronounceSpellingFeedback(feedback.kind)) {
			return DEFAULT_SPELLING_FEEDBACK_DELAY;
		}

		const autoPlay = this.pronunciationRuntime.getSnapshot().settings.spellingAutoPlay;
		if (!autoPlay) {
			return DEFAULT_SPELLING_FEEDBACK_DELAY;
		}

		const startedAt = this.now();
		let timeoutHandle: unknown = null;

		const timedTimeout = new Promise<{ status: "cancelled" }>((resolve) => {
			timeoutHandle = this.clock.setTimeout(() => {
				this.pronunciationRuntime?.stop();
				resolve({ status: "cancelled" });
			}, MAX_AUTO_PRONUNCIATION_WAIT_MS);
		});

		let cancelAdvance: (() => void) | null = null;
		const cancelledPromise = new Promise<{ status: "cancelled" }>((resolve) => {
			cancelAdvance = () => resolve({ status: "cancelled" });
		});
		this.cancelPendingSpellingAdvance = cancelAdvance;

		let speaking: Promise<PronunciationOutcome>;
		try {
			speaking = Promise.resolve(
				this.pronunciationRuntime.speak(feedback.expectedAnswer, "auto"),
			).catch(() => ({ status: "failed" as const, reason: "playback" as const }));
		} catch {
			speaking = Promise.resolve({ status: "failed" as const, reason: "playback" as const });
		}

		const outcome = await Promise.race([speaking, timedTimeout, cancelledPromise]);
		this.cancelPendingSpellingAdvance = null;
		if (timeoutHandle !== null) {
			this.clock.clearTimeout(timeoutHandle);
		}

		if (outcome.status === "success") {
			return 0;
		}

		const elapsed = this.now() - startedAt;
		return Math.max(0, DEFAULT_SPELLING_FEEDBACK_DELAY - elapsed);
	}

	private isCurrent(generation: number): boolean {
		return this.listeners.size > 0 && generation === this.generation;
	}

	private publish(): void {
		this.snapshot = this.buildSnapshot();
		for (const listener of this.listeners) {
			try {
				listener();
			} catch (error) {
				console.error("Failed to publish an answer presentation transition:", error);
			}
		}
	}

	private buildSnapshot(): AnswerPresentationSnapshot {
		const activity = Object.freeze({ ...this.activity });
		return Object.freeze({
			lifecycle: this.presentedLifecycle,
			presentedCard: this.presentedCard,
			cardMotion: this.cardMotion,
			cardPresentation: Object.freeze(this.getCardPresentation()),
			activity,
			spellingFeedback: this.spellingFeedback
				? Object.freeze(cloneFeedback(this.spellingFeedback))
				: null,
		});
	}
}

function getTransitionDelay(
	action: Exclude<
		AnswerPresentationActionKind,
		"spelling-answer" | "card-reveal" | "card-toggle-auto-pronunciation"
	>,
	next: SessionLifecycleSnapshot,
): number {
	if (action === "study-answer" && (next.kind === "idle" || next.kind === "result")) return 300;
	if (action === "practice-answer" && next.kind === "result") return 300;
	return 200;
}

function getSessionCard(
	snapshot: SessionLifecycleSnapshot,
): ActiveStudySnapshot | ActivePracticeSnapshot | null {
	return snapshot.kind === "active" && (snapshot.mode === "study" || snapshot.mode === "practice")
		? snapshot
		: null;
}

function getRevealableCard(
	snapshot: SessionLifecycleSnapshot,
): ActiveStudySnapshot | ActivePracticeSnapshot | ActiveChallengeSnapshot | null {
	return snapshot.kind === "active" &&
		(snapshot.mode === "study" || snapshot.mode === "practice" || snapshot.mode === "challenge")
		? snapshot
		: null;
}

function sameCardScope(
	previous: SessionLifecycleSnapshot,
	next: SessionLifecycleSnapshot,
): boolean {
	const a = getSessionCard(previous);
	const b = getSessionCard(next);
	return a && b ? a.mode === b.mode && a.reference.key === b.reference.key : a === b;
}

function sameCardPresentation(
	previous: SessionLifecycleSnapshot,
	next: SessionLifecycleSnapshot,
): boolean {
	const a = getRevealableCard(previous);
	const b = getRevealableCard(next);
	if (!a || !b) return a === b;
	if (a.mode !== b.mode || a.reference.key !== b.reference.key) return false;
	if (a.mode === "challenge" && b.mode === "challenge") {
		const aAnswerCount = a.answerEventCount - (a.phase === "feedback" ? 1 : 0);
		const bAnswerCount = b.answerEventCount - (b.phase === "feedback" ? 1 : 0);
		return (
			a.currentCard.identity === b.currentCard.identity &&
			a.currentCard.front === b.currentCard.front &&
			a.currentCard.back === b.currentCard.back &&
			a.questionMode === b.questionMode &&
			aAnswerCount === bAnswerCount
		);
	}
	if (a.mode !== "challenge" && b.mode !== "challenge") {
		return (
			a.currentCard.identity === b.currentCard.identity &&
			a.currentCard.front === b.currentCard.front &&
			a.currentCard.back === b.currentCard.back &&
			a.direction === b.direction &&
			a.answerEventCount === b.answerEventCount
		);
	}
	return false;
}

function isIncorrectSpellingFeedback(feedback: SpellingLifecycleFeedback): boolean {
	return feedback.kind === "retrieval-incorrect" || feedback.kind === "correction-incorrect";
}

function getCurrentCardIdentity(snapshot: SessionLifecycleSnapshot): string | null {
	return snapshot.kind === "active" ? snapshot.currentCard.identity : null;
}

function cloneFeedback(feedback: SpellingLifecycleFeedback): SpellingLifecycleFeedback {
	return {
		...feedback,
		diff: feedback.diff.map((segment) => ({ ...segment })),
	};
}
