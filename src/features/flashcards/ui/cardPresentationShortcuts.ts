import { useLayoutEffect, useRef, useState } from "react";
import type { StudyRating } from "../../../core/shared/types";
import type {
	AnswerPresentationSnapshot,
	AnswerPresentationTransition,
} from "./answerPresentationTransition";

export interface TransitionShortcutCallbacks {
	readonly onClose: () => void;
	readonly onStudyComplete?: () => void;
	readonly onStudyUndone?: () => void;
}

export type CardShortcutState = (
	| {
			readonly mode: "study" | "practice";
			readonly answerVisible: boolean;
			readonly canPrevious: boolean;
	  }
	| {
			readonly mode: "challenge";
			readonly phase: "question" | "feedback";
			readonly questionMode: "normal" | "reversed" | "spelling";
			readonly answerVisible: boolean;
	  }
) & { readonly busy: boolean };

export type CardShortcutIntent =
	| { readonly kind: "reveal" }
	| { readonly kind: "rate"; readonly rating: StudyRating }
	| { readonly kind: "answer"; readonly correct: boolean }
	| { readonly kind: "previous" }
	| { readonly kind: "pronounce" }
	| { readonly kind: "close" }
	| { readonly kind: "continue" };

const CONTROLS = [
	"input",
	"textarea",
	"select",
	"button",
	"a[href]",
	"summary",
	"audio[controls]",
	"video[controls]",
	'[tabindex]:not([tabindex="-1"])',
	'[role="button"]',
	'[role="link"]',
	'[role="textbox"]',
	'[role="combobox"]',
	'[role="listbox"]',
	'[role="slider"]',
	'[role="spinbutton"]',
	'[role="checkbox"]',
	'[role="radio"]',
	'[role="switch"]',
	'[role="menuitem"]',
].join(", ");
const HIDDEN = '[hidden], [inert], [aria-hidden="true"]';
const MODALS = 'dialog[open], [aria-modal="true"]:not([aria-hidden="true"]), .modal-container';

/** One focused card surface owns its shortcuts; session transitions stay with the caller. */
export function bindCardPresentationShortcuts(
	root: HTMLElement,
	read: () => CardShortcutState,
	dispatch: (intent: CardShortcutIntent) => void,
): () => void {
	const doc = root.ownerDocument;
	const originalTabIndex = root.getAttribute("tabindex");
	if (originalTabIndex === null) root.setAttribute("tabindex", "-1");

	const blocked = () =>
		!root.isConnected || !!root.closest(HIDDEN) || !!doc.querySelector(MODALS);
	const focusSurface = () => root.focus({ preventScroll: true });
	let ownedFocus: Element | null = root.contains(doc.activeElement) ? doc.activeElement : null;
	const onFocusIn = () => {
		ownedFocus = root.contains(doc.activeElement) ? doc.activeElement : null;
	};
	const onDocumentPointerDown = (event: PointerEvent) => {
		if (!event.composedPath().includes(root)) ownedFocus = null;
	};
	// Replacing a focused reveal/rating button sends focus to body. Restore only
	// that lost focus; a deliberate interaction elsewhere relinquishes ownership.
	const observer = doc.defaultView
		? new doc.defaultView.MutationObserver(() => {
				if (
					ownedFocus &&
					!ownedFocus.isConnected &&
					(!doc.activeElement || doc.activeElement === doc.body) &&
					!blocked() &&
					!isSpellingQuestion(read())
				)
					focusSurface();
			})
		: null;
	const onPointerDown = (event: PointerEvent) => {
		if (event.defaultPrevented || event.button !== 0 || blocked()) return;
		const state = read();
		if (isSpellingQuestion(state) || isControlEvent(event, root)) return;
		focusSurface();
	};
	const onKeyDown = (event: KeyboardEvent) => {
		if (
			event.defaultPrevented ||
			event.isComposing ||
			event.keyCode === 229 ||
			event.ctrlKey ||
			event.altKey ||
			event.metaKey ||
			event.shiftKey ||
			blocked() ||
			!root.contains(doc.activeElement) ||
			isControlEvent(event, root)
		)
			return;
		const state = read();
		const intent = interpret(state, event.code);
		if (!intent) return;
		event.preventDefault();
		if (event.repeat || state.busy) return;
		if (intent.kind === "previous" && state.mode !== "challenge" && !state.canPrevious) return;
		dispatch(intent);
	};

	root.addEventListener("keydown", onKeyDown);
	root.addEventListener("pointerdown", onPointerDown);
	doc.addEventListener("focusin", onFocusIn);
	doc.addEventListener("pointerdown", onDocumentPointerDown, true);
	observer?.observe(root, { childList: true, subtree: true });
	if (
		!blocked() &&
		!isSpellingQuestion(read()) &&
		(!doc.activeElement ||
			doc.activeElement === doc.body ||
			root.contains(doc.activeElement)) &&
		!isControlElement(doc.activeElement, root)
	)
		focusSurface();

	let released = false;
	return () => {
		if (released) return;
		released = true;
		root.removeEventListener("keydown", onKeyDown);
		root.removeEventListener("pointerdown", onPointerDown);
		doc.removeEventListener("focusin", onFocusIn);
		doc.removeEventListener("pointerdown", onDocumentPointerDown, true);
		observer?.disconnect();
		if (originalTabIndex === null) root.removeAttribute("tabindex");
	};
}

function isSpellingQuestion(state: CardShortcutState): boolean {
	return (
		state.mode === "challenge" &&
		state.phase === "question" &&
		state.questionMode === "spelling"
	);
}

function isControlElement(target: Element | null, root: HTMLElement): boolean {
	for (let el = target; el && el !== root; el = el.parentElement) {
		if ((el as HTMLElement).isContentEditable || el.matches(CONTROLS)) return true;
	}
	return false;
}

function isControlEvent(event: Event, root: HTMLElement): boolean {
	// Use the owning document's elements, including composed paths from embedded content.
	for (const target of event.composedPath()) {
		if (target === root) break;
		if ((target as Node).nodeType === 1 && isControlElement(target as Element, root))
			return true;
	}
	return false;
}

function interpret(state: CardShortcutState, code: string): CardShortcutIntent | null {
	if (state.mode === "challenge") {
		if (state.phase === "feedback")
			return code === "Space" || code === "Enter" ? { kind: "continue" } : null;
		if (isSpellingQuestion(state)) return null;
	}
	if (code === "Escape") return { kind: "close" };
	if (state.mode !== "challenge") {
		if (code === "KeyR") return { kind: "pronounce" };
		if (code === "KeyZ" || code === "Backspace" || code === "Digit6" || code === "Numpad6")
			return { kind: "previous" };
	}
	if (!state.answerVisible) return code === "Space" ? { kind: "reveal" } : null;
	if (state.mode === "study") {
		if (code === "Space") return { kind: "rate", rating: 3 };
		const digit = /^(?:Digit|Numpad)([1-5])$/.exec(code)?.[1];
		return digit ? { kind: "rate", rating: Number(digit) as StudyRating } : null;
	}
	if (code === "Digit1" || code === "Numpad1" || code === "KeyX")
		return { kind: "answer", correct: false };
	if (code === "Digit2" || code === "Numpad2" || code === "KeyO" || code === "Space")
		return { kind: "answer", correct: true };
	return null;
}

function shortcutStateFromSnapshot(snapshot: AnswerPresentationSnapshot): CardShortcutState {
	const busy = snapshot.activity.kind === "transitioning";
	const { lifecycle, cardPresentation } = snapshot;
	if (lifecycle.kind !== "active" || lifecycle.mode === "spelling") {
		return { mode: "study", answerVisible: false, canPrevious: false, busy: true };
	}
	if (lifecycle.mode === "challenge") {
		return {
			mode: "challenge",
			phase: lifecycle.phase,
			questionMode: lifecycle.questionMode,
			answerVisible: cardPresentation.answerVisible,
			busy,
		};
	}
	return {
		mode: lifecycle.mode,
		answerVisible: cardPresentation.answerVisible,
		canPrevious: lifecycle.canPrevious,
		busy,
	};
}

type InteractiveLifecycle = Extract<
	AnswerPresentationSnapshot["lifecycle"] & { kind: "active" },
	{ mode: "study" | "practice" | "challenge" }
>;

const MODE_SHORTCUT_DISPATCH: {
	readonly [K in InteractiveLifecycle["mode"]]: (
		lifecycle: Extract<InteractiveLifecycle, { mode: K }>,
		intent: Exclude<CardShortcutIntent, { kind: "close" | "pronounce" | "reveal" }>,
		transition: AnswerPresentationTransition,
		callbacks: TransitionShortcutCallbacks,
	) => void;
} = {
	study: (lifecycle, intent, transition, callbacks) => {
		if (intent.kind === "rate") {
			void transition
				.act({
					kind: "study-answer",
					reference: lifecycle.reference,
					rating: intent.rating,
				})
				.then((outcome) => {
					if (outcome.kind === "applied" && outcome.studyCompleted) {
						callbacks.onStudyComplete?.();
					}
				});
			return;
		}
		if (intent.kind === "previous") {
			void transition
				.act({ kind: "study-previous", reference: lifecycle.reference })
				.then((outcome) => {
					if (outcome.kind === "applied") {
						callbacks.onStudyUndone?.();
					}
				});
		}
	},
	practice: (lifecycle, intent, transition) => {
		if (intent.kind === "answer") {
			void transition.act({
				kind: "practice-answer",
				reference: lifecycle.reference,
				correct: intent.correct,
			});
			return;
		}
		if (intent.kind === "previous") {
			void transition.act({
				kind: "practice-previous",
				reference: lifecycle.reference,
			});
		}
	},
	challenge: (lifecycle, intent, transition) => {
		if (intent.kind === "answer" && lifecycle.phase === "question") {
			void transition.act({
				kind: "challenge-answer",
				reference: lifecycle.reference,
				correct: intent.correct,
			});
			return;
		}
		if (intent.kind === "continue" && lifecycle.phase === "feedback") {
			void transition.act({
				kind: "challenge-continue",
				reference: lifecycle.reference,
			});
		}
	},
};

/**
 * Binds card shortcuts directly to `AnswerPresentationTransition` semantic
 * actions so session views do not duplicate shortcut-to-transition switches.
 */
export function bindTransitionCardShortcuts(
	root: HTMLElement,
	transition: AnswerPresentationTransition,
	callbacks: TransitionShortcutCallbacks,
): () => void {
	return bindCardPresentationShortcuts(
		root,
		() => shortcutStateFromSnapshot(transition.getSnapshot()),
		(intent) => {
			if (intent.kind === "close") {
				callbacks.onClose();
				return;
			}
			if (intent.kind === "pronounce") {
				transition.pronounce();
				return;
			}
			const { lifecycle } = transition.getSnapshot();
			if (lifecycle.kind !== "active" || lifecycle.mode === "spelling") return;

			if (intent.kind === "reveal") {
				void transition.act({ kind: "card-reveal", reference: lifecycle.reference });
				return;
			}
			const handler = MODE_SHORTCUT_DISPATCH[lifecycle.mode] as (
				lifecycle: InteractiveLifecycle,
				intent: Exclude<CardShortcutIntent, { kind: "close" | "pronounce" | "reveal" }>,
				transition: AnswerPresentationTransition,
				callbacks: TransitionShortcutCallbacks,
			) => void;
			handler(lifecycle, intent, transition, callbacks);
		},
	);
}

/** React ref callback binding `bindTransitionCardShortcuts` to the mounted root. */
export function useCardPresentationShortcuts(
	transition: AnswerPresentationTransition,
	callbacks: TransitionShortcutCallbacks,
) {
	const [root, setRoot] = useState<HTMLDivElement | null>(null);
	const latest = useRef({ transition, callbacks });
	useLayoutEffect(() => {
		latest.current = { transition, callbacks };
	}, [transition, callbacks]);
	useLayoutEffect(() => {
		if (!root) return;
		return bindTransitionCardShortcuts(root, latest.current.transition, {
			onClose: () => latest.current.callbacks.onClose(),
			onStudyComplete: () => latest.current.callbacks.onStudyComplete?.(),
			onStudyUndone: () => latest.current.callbacks.onStudyUndone?.(),
		});
	}, [root, transition]);
	return setRoot;
}
