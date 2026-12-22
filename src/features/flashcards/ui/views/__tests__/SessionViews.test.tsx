import React from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { FlashcardInput } from "../../../../../core/ui/primitives/Input";
import type {
	ActiveStudySnapshot,
	ActivePracticeSnapshot,
	ActiveSpellingSnapshot,
	ActiveChallengeSnapshot,
	SpellingLifecycleFeedback,
} from "../../../domain/sessions/sessionLifecycle";
import type {
	AnswerPresentationTransition,
	PresentedCard,
} from "../../answerPresentationTransition";
import { SessionLayout } from "../../primitives/SessionLayout/SessionLayout";
import { SessionToolbar } from "../../primitives/SessionToolbar";
import { CardView } from "../Card/CardView";
import { PracticeView } from "../Practice/PracticeView";
import { SpellingView } from "../Spelling/SpellingView";
import { ChallengeView } from "../Challenge/ChallengeView";
import { CardSurface } from "../../presentation/CardSurface";
import {
	CardAnswerSection,
	CardExplanationPanel,
	CardQuestionPanel,
} from "../../presentation/CardPanels";

// Exercise view rendering, action dispatch, and shortcut ref attachment in node;
// `useCardContextMenu` and `useCardPresentationShortcuts` run unmocked (with DOM
// shortcut dispatch covered by `cardPresentationShortcuts.test.ts`), while only
// `useSessionInputVisibility` (which requires a mounted DOM `InputVisibilityProvider`)
// is stubbed here.
const hooks = vi.hoisted(() => ({
	cursor: 0,
	state: [] as unknown[],
	spellingWrapperState: [] as unknown[],
	spellingKey: null as string | null,
	changed: false,
}));
const inputVisibility = vi.hoisted(() => ({
	question: "",
	current: true,
	focus: vi.fn(),
	captureReturn: vi.fn(),
	keepInputVisible: vi.fn(),
	handleInputBlur: vi.fn(),
	bind: vi.fn(),
}));
vi.mock("../../hooks/useSessionInputVisibility", () => ({
	useSessionInputVisibility: (
		inputRef: unknown,
		viewRef: unknown,
		question: string,
		focusOnEntry = true,
	) => {
		inputVisibility.question = question;
		inputVisibility.bind(inputRef, viewRef, question, focusOnEntry);
		return {
			keepInputVisible: inputVisibility.keepInputVisible,
			handleInputBlur: inputVisibility.handleInputBlur,
			captureReturn: () => {
				inputVisibility.captureReturn();
				return {
					isCurrent: () =>
						inputVisibility.current && inputVisibility.question === question,
					focus: inputVisibility.focus,
				};
			},
		};
	},
}));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	useState: (initial: unknown) => {
		const index = hooks.cursor++;
		const state = hooks.state;
		if (!(index in state)) state[index] = initial;
		return [
			state[index],
			(next: unknown) => {
				state[index] = next;
				hooks.changed = true;
			},
		];
	},
	useMemo: (build: () => unknown) => build(),
	useCallback: (callback: unknown) => callback,
	useId: () => "spelling-feedback",
	useEffect: () => {},
	useLayoutEffect: () => {},
	useRef: () => ({ current: null }),
}));
vi.mock("obsidian", () => ({ Notice: vi.fn() }));
vi.mock("../../../strings/context", () => ({
	useFlashcardI18n: () => ({ language: "en", t: (key: string) => key }),
}));
const presentation = vi.hoisted(() => ({
	markdownRenderer: vi.fn(),
	pronunciationRuntime: { stop: vi.fn(), speak: vi.fn() },
	onCardContextMenu: vi.fn(),
}));
vi.mock("../../presentation/context", () => ({
	useCardPresentationDependencies: () => presentation,
}));

beforeEach(() => {
	hooks.cursor = 0;
	hooks.state = [];
	hooks.spellingWrapperState = [];
	hooks.spellingKey = null;
	hooks.changed = false;
	inputVisibility.question = "";
	inputVisibility.current = true;
	inputVisibility.focus.mockClear();
	inputVisibility.captureReturn.mockClear();
	presentation.pronunciationRuntime.stop.mockClear();
	presentation.pronunciationRuntime.speak.mockClear();
	inputVisibility.bind.mockClear();
});

type NodeProps = {
	children?: React.ReactNode;
	header?: React.ReactNode;
	footer?: React.ReactNode;
	content?: string;
	id?: string;
	role?: string;
	className?: string;
	ref?: unknown;
	onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
};
function elements(node: React.ReactNode): React.ReactElement<NodeProps>[] {
	const result: React.ReactElement<NodeProps>[] = [];
	React.Children.forEach(node, (child) => {
		if (!React.isValidElement<NodeProps>(child)) return;
		result.push(
			child,
			...elements(child.props.header),
			...elements(child.props.children),
			...elements(child.props.footer),
		);
	});
	return result;
}
function find<P>(node: React.ReactNode, type: unknown, index = 0): P {
	const matches = elements(node).filter((element) => element.type === type);
	if (!matches[index]) throw new Error("Expected session element");
	return matches[index].props as P;
}
function renderMemo<P>(component: unknown, props: P): React.ReactNode {
	hooks.cursor = 0;
	return (component as { type: (props: P) => React.ReactNode }).type(props);
}
type StudyViewProps = Omit<React.ComponentProps<typeof CardView>, "presentedCard"> & {
	presentedCard?: PresentedCard;
};
type PracticeViewProps = Omit<React.ComponentProps<typeof PracticeView>, "presentedCard"> & {
	presentedCard?: PresentedCard;
};
function renderStudyView(props: StudyViewProps): React.ReactNode {
	return renderMemo(CardView, {
		...props,
		presentedCard: props.presentedCard ?? presentedCardFor(props.session),
	});
}
function renderPracticeView(props: PracticeViewProps): React.ReactNode {
	return renderMemo(PracticeView, {
		...props,
		presentedCard: props.presentedCard ?? presentedCardFor(props.session),
	});
}
function markdown(node: React.ReactNode): (string | undefined)[] {
	const elementsInTree = elements(node);
	const surface = elementsInTree.find((element) => element.type === CardSurface);
	if (surface) {
		const rendered = (CardSurface as unknown as (props: unknown) => React.ReactNode)(
			surface.props,
		);
		return markdown(rendered);
	}
	const questionBlocks = elementsInTree
		.filter((element) => element.type === CardQuestionPanel)
		.map(
			(element) =>
				(
					element.props as unknown as {
						block: { content: string };
					}
				).block.content,
		);
	const answerSections = elementsInTree
		.filter((element) => element.type === CardAnswerSection)
		.flatMap((element) => {
			const { answer, explanation } = element.props as unknown as {
				answer: { content: string };
				explanation: { content: string } | null;
			};
			return explanation ? [answer.content, explanation.content] : [answer.content];
		});
	return [...questionBlocks, ...answerSections];
}
type ButtonProps = React.ComponentProps<typeof FlashcardButton>;
function buttons(node: React.ReactNode): ButtonProps[] {
	return elements(node)
		.filter((element) => element.type === FlashcardButton)
		.map((element) => element.props as ButtonProps);
}
async function click(button: ButtonProps): Promise<void> {
	button.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
	await Promise.resolve();
}
const base = {
	kind: "active" as const,
	revision: 1,
	originDeck: { id: "deck", name: "Words" },
	startTime: 100,
	currentCard: {
		identity: "card",
		currentDeckId: "deck",
		front: "front",
		back: "back",
		explanation: "explanation",
		sourceFile: "deck.md",
		indexInFile: 0,
	},
	progress: { current: 1, completed: 0, total: 10, percent: 0, label: "1/10" },
	answerEventCount: 1,
};
const study: ActiveStudySnapshot = {
	...base,
	mode: "study",
	reference: { kind: "active", mode: "study", revision: 1, key: "study" },
	direction: "normal",
	canPrevious: true,
};
const practice: ActivePracticeSnapshot = {
	...base,
	mode: "practice",
	reference: { kind: "active", mode: "practice", revision: 1, key: "practice" },
	direction: "normal",
	canPrevious: true,
};
const spelling: ActiveSpellingSnapshot = {
	...base,
	mode: "spelling",
	reference: { kind: "active", mode: "spelling", revision: 1, key: "spelling" },
	phase: "retrieval",
};
const challenge: ActiveChallengeSnapshot = {
	...base,
	mode: "challenge",
	reference: { kind: "active", mode: "challenge", revision: 1, key: "challenge" },
	sourceDeck: base.originDeck,
	questionMode: "normal",
	phase: "question",
	feedback: null,
	removedCardCount: 1,
	roundProgress: {
		level: 2,
		totalLevels: 5,
		passedInLevel: 0,
		currentLevelTotal: 10,
		completedAcrossRound: 10,
		totalAcrossRound: 50,
	},
};
type SessionSnapshot = typeof study | typeof practice | typeof spelling | typeof challenge;

function presentedCardFor(
	session: SessionSnapshot,
	presentationKey = "presentation",
): PresentedCard {
	const direction =
		session.mode === "study" || session.mode === "practice"
			? session.direction
			: session.mode === "challenge" && session.questionMode === "normal"
				? "normal"
				: "reversed";
	return {
		kind: session.mode,
		card: session.currentCard,
		direction,
		...(session.mode === "challenge" ? { questionMode: session.questionMode } : {}),
		encounterKey: presentationKey,
		presentationKey,
	};
}

function fixture() {
	const act = vi
		.fn<AnswerPresentationTransition["act"]>()
		.mockResolvedValue({ kind: "applied", studyCompleted: false });
	const transition: AnswerPresentationTransition = {
		act,
		pronounce: vi.fn(),
		getSnapshot: () => {
			throw new Error("View must use its presented snapshot");
		},
		subscribe: () => () => {},
		setWordLearningDecks: vi.fn(),
	};
	const common = {
		transition,
		isTransitioning: false,
		onEditCard: vi.fn(),
		onDeleteCard: vi.fn(),
		onClose: vi.fn(),
	};
	const cardPresentation = {
		answerVisible: false,
		autoPronunciationEnabled: false,
		pronunciationEnabled: true,
		pronunciationWord: "front",
	};
	return { act, common, cardPresentation };
}

describe("study and practice presentation", () => {
	it.each(["study", "practice"] as const)(
		"does not expose the %s answer until revealed, including reverse cards",
		async (mode) => {
			const { act, common, cardPresentation } = fixture();
			for (const direction of ["normal", "reversed"] as const) {
				const tree =
					mode === "study"
						? renderStudyView({
								...common,
								cardPresentation,
								session: { ...study, direction },
								onComplete: vi.fn(),
							})
						: renderPracticeView({
								...common,
								cardPresentation,
								session: { ...practice, direction },
							});
				expect(markdown(tree)).toEqual([direction === "normal" ? "front" : "back"]);
				const footerButtons = buttons(tree);
				if (mode === "study") {
					expect(footerButtons).toHaveLength(2);
					await click(footerButtons[0]!);
					expect(act).toHaveBeenLastCalledWith({
						kind: "study-previous",
						reference: study.reference,
					});
					await click(footerButtons[1]!);
				} else {
					expect(footerButtons).toHaveLength(1);
					await click(footerButtons[0]!);
				}
				expect(act).toHaveBeenLastCalledWith({
					kind: "card-reveal",
					reference: mode === "study" ? study.reference : practice.reference,
				});
			}
		},
	);
	it("dispatches all five study ratings and undo with the presented reference", async () => {
		const { act, common, cardPresentation } = fixture();
		const onComplete = vi.fn();
		const tree = renderStudyView({
			...common,
			session: study,
			onComplete,
			cardPresentation: { ...cardPresentation, answerVisible: true },
		});
		expect(markdown(tree)).toEqual(["front", "back", "explanation"]);
		const fixedIntervals = elements(tree).filter((element) =>
			element.props.className?.split(" ").includes("flashcard-rating-duration"),
		);
		expect(fixedIntervals.map((element) => element.props.children)).toEqual([
			"This session",
			"1 d",
			"3 d",
			"12 d",
			"36 d",
		]);
		for (const button of buttons(tree)) await click(button);
		expect(act.mock.calls.map(([action]) => action)).toEqual([
			{ kind: "study-previous", reference: study.reference },
			...[1, 2, 3, 4, 5].map((rating) => ({
				kind: "study-answer",
				reference: study.reference,
				rating,
			})),
		]);
		expect(onComplete).not.toHaveBeenCalled();
		act.mockResolvedValueOnce({ kind: "applied", studyCompleted: true });
		await click(buttons(tree)[1]!);
		expect(onComplete).toHaveBeenCalledOnce();
		expect(
			typeof find<React.ComponentProps<typeof SessionLayout>>(tree, SessionLayout).rootRef,
		).toBe("function");
	});
	it("displays dynamic FSRS interval previews and opens deck settings from pronunciation hint", () => {
		const { common, cardPresentation } = fixture();
		const onOpenDeckSettings = vi.fn();
		const tree = renderStudyView({
			...common,
			session: {
				...study,
				intervalPreviews: { 1: 0, 2: 5, 3: 14, 4: 29, 5: 36 },
			},
			onComplete: vi.fn(),
			onOpenDeckSettings,
			cardPresentation: {
				...cardPresentation,
				answerVisible: true,
				pronunciationEnabled: false,
				pronunciationWord: null,
			},
		});
		const durations = elements(tree).filter((element) =>
			element.props.className?.split(" ").includes("flashcard-rating-duration"),
		);
		expect(durations.map((element) => element.props.children)).toEqual([
			"This session",
			"5 d",
			"14 d",
			"29 d",
			"36 d",
		]);
		const toolbar = find<React.ComponentProps<typeof SessionToolbar>>(tree, SessionToolbar);
		toolbar.pronunciationHint?.onClick();
		expect(onOpenDeckSettings).toHaveBeenCalledWith("deck");
	});
	it("dispatches practice undo, wrong and correct, and keeps edit/delete attached to the current card", async () => {
		const { act, common, cardPresentation } = fixture();
		const tree = renderPracticeView({
			...common,
			session: practice,
			cardPresentation: { ...cardPresentation, answerVisible: true },
		});
		expect(
			typeof find<React.ComponentProps<typeof SessionLayout>>(tree, SessionLayout).rootRef,
		).toBe("function");
		expect(markdown(tree)).toEqual(["front", "back", "explanation"]);
		for (const button of buttons(tree)) await click(button);
		expect(act.mock.calls.map(([action]) => action)).toEqual([
			{ kind: "practice-previous", reference: practice.reference },
			{ kind: "practice-answer", reference: practice.reference, correct: false },
			{ kind: "practice-answer", reference: practice.reference, correct: true },
		]);
		const toolbar = find<React.ComponentProps<typeof SessionToolbar>>(tree, SessionToolbar);
		toolbar.onEdit?.();
		toolbar.onDelete?.();
		expect(common.onEditCard).toHaveBeenCalledWith("deck", "card");
		expect(common.onDeleteCard).toHaveBeenCalledWith("deck", "card");
		toolbar.autoPronunciation?.onToggle();
		expect(act).toHaveBeenLastCalledWith({
			kind: "card-toggle-auto-pronunciation",
			reference: practice.reference,
		});
	});
	it.each(["study", "practice"] as const)(
		"disables %s reveal and pronunciation toggle while busy",
		async (mode) => {
			const { common, cardPresentation } = fixture();
			const props = { ...common, isTransitioning: true, cardPresentation };
			const tree =
				mode === "study"
					? renderStudyView({ ...props, session: study, onComplete: vi.fn() })
					: renderPracticeView({ ...props, session: practice });
			expect(buttons(tree)[0]!.disabled).toBe(true);
			expect(
				find<React.ComponentProps<typeof SessionToolbar>>(tree, SessionToolbar).busy,
			).toBe(true);
			expect(markdown(tree)).toEqual(["front"]);
		},
	);
	it.each(["study", "practice"] as const)(
		"disables revealed %s actions while busy",
		async (mode) => {
			const { common, cardPresentation } = fixture();
			const props = {
				...common,
				isTransitioning: true,
				cardPresentation: { ...cardPresentation, answerVisible: true },
			};
			const tree =
				mode === "study"
					? renderStudyView({ ...props, session: study, onComplete: vi.fn() })
					: renderPracticeView({ ...props, session: practice });
			for (const button of buttons(tree)) expect(button.disabled).toBe(true);
			expect(
				find<React.ComponentProps<typeof SessionToolbar>>(tree, SessionToolbar).busy,
			).toBe(true);
		},
	);
});

function typeInput(tree: React.ReactNode, value: string): void {
	find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput).onChange?.({
		target: { value },
	} as React.ChangeEvent<HTMLInputElement>);
}
function enter(tree: React.ReactNode, options: { isComposing?: boolean; repeat?: boolean } = {}) {
	const preventDefault = vi.fn();
	find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput).onKeyDown?.({
		key: "Enter",
		nativeEvent: { isComposing: options.isComposing ?? false },
		repeat: options.repeat ?? false,
		preventDefault,
	} as unknown as React.KeyboardEvent<HTMLInputElement>);
	return preventDefault;
}

// Separate wrapper and question hooks and discard renders updated by render-time state.
type SpellingViewProps = Omit<React.ComponentProps<typeof SpellingView>, "presentedCard"> & {
	presentedCard?: PresentedCard;
};
function renderSpellingWrapper(props: SpellingViewProps) {
	const questionState = hooks.state;
	hooks.state = hooks.spellingWrapperState;
	let wrapper: React.ReactElement<React.ComponentProps<typeof SpellingView>>;
	let renders = 0;
	const withCard = {
		...props,
		presentedCard: props.presentedCard ?? presentedCardFor(props.session),
	};
	do {
		hooks.changed = false;
		wrapper = renderMemo(SpellingView, withCard) as typeof wrapper;
		if (++renders > 3) throw new Error("Spelling wrapper did not settle");
	} while (hooks.changed);
	hooks.state = questionState;
	return wrapper;
}
function renderSpelling(props: SpellingViewProps): React.ReactNode {
	const wrapper = renderSpellingWrapper(props);
	if (hooks.spellingKey !== wrapper.key) {
		hooks.state = [];
		hooks.spellingKey = wrapper.key;
	}
	return renderMemo(wrapper.type, wrapper.props);
}

const incorrectFeedback: SpellingLifecycleFeedback = {
	kind: "retrieval-incorrect",
	submittedInput: "fron",
	expectedAnswer: "front",
	diff: [{ kind: "missing", value: "t", expected: "t" }],
};

describe("spelling retrieval and correction", () => {
	it("captures the input return before submission and clears/focuses a current incorrect result", async () => {
		const { act, common } = fixture();
		const props = { ...common, session: spelling, feedback: null };
		typeInput(renderSpelling(props), "fron");
		act.mockImplementationOnce(async () => {
			expect(inputVisibility.captureReturn).toHaveBeenCalledOnce();
			return { kind: "applied", studyCompleted: false, feedback: incorrectFeedback };
		});
		await click(buttons(renderSpelling(props))[1]!);
		expect(
			find<React.ComponentProps<typeof FlashcardInput>>(renderSpelling(props), FlashcardInput)
				.value,
		).toBe("");
		expect(inputVisibility.focus).toHaveBeenCalledOnce();
	});
	it.each(["expired", "replacement"] as const)(
		"ignores an old incorrect result after %s without clearing the latest draft or focusing",
		async (reason) => {
			const { act, common } = fixture();
			const props = { ...common, session: spelling, feedback: null };
			typeInput(renderSpelling(props), "fron");
			let resolve!: (
				outcome: Awaited<ReturnType<AnswerPresentationTransition["act"]>>,
			) => void;
			act.mockReturnValueOnce(
				new Promise((done) => {
					resolve = done;
				}),
			);
			const pending = click(buttons(renderSpelling(props))[1]!);
			const nextProps =
				reason === "replacement"
					? {
							...props,
							session: {
								...spelling,
								currentCard: { ...spelling.currentCard, identity: "next" },
							},
							presentedCard: presentedCardFor(
								{
									...spelling,
									currentCard: { ...spelling.currentCard, identity: "next" },
								},
								"next encounter",
							),
						}
					: props;
			if (reason === "expired") inputVisibility.current = false;
			typeInput(renderSpelling(nextProps), "latest draft");
			resolve({ kind: "applied", studyCompleted: false, feedback: incorrectFeedback });
			await pending;
			expect(
				find<React.ComponentProps<typeof FlashcardInput>>(
					renderSpelling(nextProps),
					FlashcardInput,
				).value,
			).toBe("latest draft");
			expect(inputVisibility.focus).not.toHaveBeenCalled();
		},
	);
	it("keys the surface from the presented presentation key", () => {
		const { common } = fixture();
		const props = {
			...common,
			session: spelling,
			feedback: null,
			presentedCard: presentedCardFor(spelling, "first encounter"),
		};
		const wrapper = renderSpellingWrapper(props);
		void renderSpelling(props);
		expect(wrapper.key).toBe("first encounter");
		expect(inputVisibility.bind.mock.lastCall?.[2]).toBe(wrapper.key);

		const correction = renderSpellingWrapper({
			...props,
			session: { ...spelling, phase: "correction" as const },
			presentedCard: presentedCardFor(spelling, "first encounter"),
		}) as React.ReactElement;
		expect(correction.key).toBe(wrapper.key);

		const next = renderSpellingWrapper({
			...props,
			presentedCard: presentedCardFor(spelling, "second encounter"),
		}) as React.ReactElement;
		expect(next.key).not.toBe(wrapper.key);
	});

	it("starts a fresh encounter when the presented key changes and keeps drafts within one encounter", () => {
		const { common } = fixture();
		const props = {
			...common,
			session: spelling,
			feedback: null,
			presentedCard: presentedCardFor(spelling, "first encounter"),
		};
		typeInput(renderSpelling(props), "retrieval draft");
		const firstQuestion = inputVisibility.question;
		const correction = {
			...props,
			session: { ...spelling, phase: "correction" as const },
			presentedCard: presentedCardFor(spelling, "first encounter"),
		};
		let tree = renderSpelling(correction);
		expect(inputVisibility.question).toBe(firstQuestion);
		expect(find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput).value).toBe(
			"retrieval draft",
		);
		typeInput(tree, "correction draft");
		tree = renderSpelling({
			...props,
			presentedCard: presentedCardFor(spelling, "second encounter"),
		});
		expect(inputVisibility.question).not.toBe(firstQuestion);
		expect(find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput).value).toBe(
			"",
		);
		const nextQuestion = inputVisibility.question;
		typeInput(tree, "next retrieval draft");
		tree = renderSpelling({
			...props,
			session: {
				...spelling,
				currentCard: { ...spelling.currentCard, explanation: "updated explanation" },
			},
			presentedCard: presentedCardFor(spelling, "second encounter"),
		});
		expect(inputVisibility.question).toBe(nextQuestion);
		expect(find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput).value).toBe(
			"next retrieval draft",
		);
	});

	it("submits unknown only during retrieval, and ignores empty, IME and repeated Enter", async () => {
		const { act, common } = fixture();
		const render = () => renderSpelling({ ...common, session: spelling, feedback: null });
		let tree = render();
		expect(markdown(tree)).toEqual(["back"]);
		expect(buttons(tree)).toHaveLength(2);
		for (const button of buttons(tree)) {
			expect(button).toHaveProperty("data-session-input-action", "");
		}
		const input = find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput);
		expect(input.onFocus).toBe(inputVisibility.keepInputVisible);
		expect(input.onBlur).toBe(inputVisibility.handleInputBlur);
		expect(buttons(tree)[1]!.disabled).toBe(true);
		enter(tree);
		expect(act).not.toHaveBeenCalled();
		await click(buttons(tree)[0]!);
		expect(act).toHaveBeenLastCalledWith({
			kind: "spelling-answer",
			reference: spelling.reference,
			input: "",
		});
		act.mockClear();
		typeInput(tree, "front");
		tree = render();
		expect(enter(tree, { isComposing: true })).not.toHaveBeenCalled();
		expect(enter(tree, { repeat: true })).not.toHaveBeenCalled();
		expect(act).not.toHaveBeenCalled();
		expect(enter(tree)).toHaveBeenCalledOnce();
		expect(act).toHaveBeenCalledExactlyOnceWith({
			kind: "spelling-answer",
			reference: spelling.reference,
			input: "front",
		});
	});
	it("connects incorrect feedback to the correction input and preserves the explanation then correction order", async () => {
		const { act, common } = fixture();
		const feedback: SpellingLifecycleFeedback = {
			kind: "retrieval-incorrect",
			submittedInput: "fron",
			expectedAnswer: "front",
			diff: [{ kind: "missing", value: "t", expected: "t" }],
		};
		const props = {
			...common,
			session: { ...spelling, phase: "correction" as const },
			feedback,
		};
		let tree = renderSpelling(props);
		const input = find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput);
		expect(input["aria-invalid"]).toBe(true);
		const nodes = elements(tree);
		const feedbackIndex = nodes.findIndex((element) => element.props.role === "status");
		const inputIndex = nodes.findIndex((element) => element.type === FlashcardInput);
		const explanationIndex = nodes.findIndex(
			(element) => element.props.content === "explanation",
		);
		expect(nodes[feedbackIndex]!.props.id).toBe(input["aria-describedby"]);
		expect(feedbackIndex).toBeLessThan(inputIndex);
		expect(explanationIndex).toBeLessThan(inputIndex);
		expect(buttons(tree)).toHaveLength(1);
		expect(buttons(tree)[0]!.children).toBe("spelling.confirmCorrection");
		typeInput(tree, "front");
		tree = renderSpelling(props);
		await click(buttons(tree)[0]!);
		expect(act).toHaveBeenCalledExactlyOnceWith({
			kind: "spelling-answer",
			reference: spelling.reference,
			input: "front",
		});
	});
	it("plays pronunciation on Ctrl+P and equips explanation panel with pronunciationWord", () => {
		const { common } = fixture();
		const feedback: SpellingLifecycleFeedback = {
			kind: "retrieval-incorrect",
			submittedInput: "fron",
			expectedAnswer: "front",
			diff: [{ kind: "missing", value: "t", expected: "t" }],
		};
		const props = {
			...common,
			session: { ...spelling, phase: "correction" as const },
			feedback,
		};
		const tree = renderSpelling(props);
		const input = find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput);
		const preventDefault = vi.fn();
		input.onKeyDown?.({
			key: "p",
			ctrlKey: true,
			nativeEvent: { isComposing: false },
			repeat: false,
			preventDefault,
		} as unknown as React.KeyboardEvent<HTMLInputElement>);
		expect(preventDefault).toHaveBeenCalledOnce();
		expect(presentation.pronunciationRuntime.speak).toHaveBeenCalledWith("front", "manual");

		const explanationPanel = elements(tree).find((el) => el.type === CardExplanationPanel);
		expect(explanationPanel).toBeDefined();
		const block = (explanationPanel!.props as { block: { pronunciationWord: string | null } })
			.block;
		expect(block.pronunciationWord).toBe("front");
	});
	it("closes spelling on Escape when not composing or repeating", () => {
		const { common } = fixture();
		const tree = renderSpelling({ ...common, session: spelling, feedback: null });
		const input = find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput);
		const preventDefault = vi.fn();
		input.onKeyDown?.({
			key: "Escape",
			nativeEvent: { isComposing: true },
			repeat: false,
			preventDefault,
		} as unknown as React.KeyboardEvent<HTMLInputElement>);
		expect(common.onClose).not.toHaveBeenCalled();

		input.onKeyDown?.({
			key: "Escape",
			nativeEvent: { isComposing: false },
			repeat: false,
			preventDefault,
		} as unknown as React.KeyboardEvent<HTMLInputElement>);
		expect(preventDefault).toHaveBeenCalledOnce();
		expect(common.onClose).toHaveBeenCalledOnce();
	});
	it("populates the input with the expected answer when fill button is clicked", () => {
		const { common } = fixture();
		const feedback: SpellingLifecycleFeedback = {
			kind: "retrieval-incorrect",
			submittedInput: "fron",
			expectedAnswer: "front",
			diff: [{ kind: "missing", value: "t", expected: "t" }],
		};
		const props = {
			...common,
			session: { ...spelling, phase: "correction" as const },
			feedback,
		};
		const tree = renderSpelling(props);
		const fillButton = elements(tree).find(
			(element) =>
				element.type === "button" && element.props.className?.includes("fillButton"),
		);
		expect(fillButton).toBeDefined();
		fillButton?.props.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
		const updatedTree = renderSpelling(props);
		expect(
			find<React.ComponentProps<typeof FlashcardInput>>(updatedTree, FlashcardInput).value,
		).toBe("front");
	});
	it("disables submission and input while a transition is pending", () => {
		const { common } = fixture();
		const props = { ...common, session: spelling, feedback: null };
		typeInput(renderSpelling(props), "front");
		const tree = renderSpelling({ ...props, isTransitioning: true });
		expect(
			find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput).disabled,
		).toBe(true);
		for (const button of buttons(tree)) expect(button.disabled).toBe(true);
	});
});

type ChallengeViewProps = Omit<
	React.ComponentProps<typeof ChallengeView>,
	"presentedCard" | "cardPresentation"
> & {
	presentedCard?: PresentedCard;
	cardPresentation?: React.ComponentProps<typeof ChallengeView>["cardPresentation"];
};
function renderChallenge(props: ChallengeViewProps): React.ReactNode {
	const withCard = {
		...props,
		cardPresentation: props.cardPresentation ?? {
			answerVisible: false,
			autoPronunciationEnabled: false,
			pronunciationEnabled: false,
			pronunciationWord: null,
		},
		presentedCard: props.presentedCard ?? presentedCardFor(props.session),
	};
	const wrapper = renderMemo(ChallengeView, withCard) as React.ReactElement<
		React.ComponentProps<typeof ChallengeView>
	>;
	return renderMemo(wrapper.type, wrapper.props);
}

describe("challenge questions and feedback", () => {
	it("binds the presentation key and requests entry focus only for spelling questions", () => {
		const { common, cardPresentation } = fixture();
		for (const questionMode of ["normal", "spelling"] as const) {
			for (const phase of ["question", "feedback"] as const) {
				const props = {
					...common,
					cardPresentation,
					session: { ...challenge, questionMode, phase },
					presentedCard: presentedCardFor(
						{ ...challenge, questionMode, phase },
						"challenge encounter",
					),
				};
				const wrapper = renderMemo(ChallengeView, props) as React.ReactElement;
				const tree = renderChallenge(props);
				expect(inputVisibility.bind.mock.lastCall?.slice(2)).toEqual([
					wrapper.key,
					questionMode === "spelling" && phase === "question",
				]);
				if (questionMode === "spelling" || phase === "feedback") {
					for (const button of buttons(tree)) {
						expect(button).toHaveProperty("data-session-input-action", "");
					}
				}
			}
		}
	});

	it("disables the challenge reveal while busy", () => {
		const { common } = fixture();
		const props = { ...common, isTransitioning: true, session: challenge };
		const tree = renderChallenge(props);
		expect(buttons(tree)[0]!.disabled).toBe(true);
		expect(markdown(tree)).toEqual(["front"]);
	});
	it.each(["normal", "reversed"] as const)(
		"reveals the %s answer through transition, then dispatches a result without edit tools",
		async (questionMode) => {
			const { act, common, cardPresentation } = fixture();
			const props = { ...common, session: { ...challenge, questionMode } };
			let tree = renderChallenge(props);
			expect(markdown(tree)).toEqual([questionMode === "normal" ? "front" : "back"]);
			const toolbar = find<React.ComponentProps<typeof SessionToolbar>>(tree, SessionToolbar);
			expect(toolbar.onEdit).toBeUndefined();
			expect(toolbar.onDelete).toBeUndefined();
			expect(buttons(tree)).toHaveLength(1);
			await click(buttons(tree)[0]!);
			expect(act).toHaveBeenCalledExactlyOnceWith({
				kind: "card-reveal",
				reference: challenge.reference,
			});
			act.mockClear();
			tree = renderChallenge({
				...props,
				cardPresentation: { ...cardPresentation, answerVisible: true },
			});
			expect(markdown(tree)).toEqual([
				questionMode === "normal" ? "front" : "back",
				questionMode === "normal" ? "back" : "front",
				"explanation",
			]);
			const revealedButtons = buttons(tree);
			expect(revealedButtons).toHaveLength(2);
			expect(revealedButtons[0]!.className).toContain("btnWrong");
			expect(revealedButtons[1]!.className).toContain("btnCorrect");
			await click(revealedButtons[1]!);
			expect(act).toHaveBeenCalledExactlyOnceWith({
				kind: "challenge-answer",
				reference: challenge.reference,
				correct: true,
			});
		},
	);
	it("dispatches challenge wrong answer on clicking wrong button", async () => {
		const { act, common, cardPresentation } = fixture();
		const tree = renderChallenge({
			...common,
			session: challenge,
			cardPresentation: { ...cardPresentation, answerVisible: true },
		});
		expect(
			typeof find<React.ComponentProps<typeof SessionLayout>>(tree, SessionLayout).rootRef,
		).toBe("function");
		const revealedButtons = buttons(tree);
		expect(revealedButtons).toHaveLength(2);
		await click(revealedButtons[0]!);
		expect(act).toHaveBeenCalledExactlyOnceWith({
			kind: "challenge-answer",
			reference: challenge.reference,
			correct: false,
		});
	});
	it("offers only continue during error feedback and guards it while busy", async () => {
		const { act, common } = fixture();
		const props = {
			...common,
			session: {
				...challenge,
				phase: "feedback" as const,
				feedback: { correct: false as const },
			},
		};
		let tree = renderChallenge(props);
		expect(markdown(tree)).toEqual(["front", "back", "explanation"]);
		expect(
			elements(tree).some(
				(element) => element.type === "output" || element.props.role === "status",
			),
		).toBe(true);
		expect(buttons(tree)).toHaveLength(1);
		expect(buttons(tree)[0]!.children).toBe("challenge.continueAnswer");
		await click(buttons(tree)[0]!);
		expect(act).toHaveBeenCalledExactlyOnceWith({
			kind: "challenge-continue",
			reference: challenge.reference,
		});
		act.mockClear();
		tree = renderChallenge({ ...props, isTransitioning: true });
		expect(buttons(tree)[0]!.disabled).toBe(true);
	});
	it("uses spelling input without revealing answers and filters IME/repeat submissions", async () => {
		const { act, common } = fixture();
		const props = { ...common, session: { ...challenge, questionMode: "spelling" as const } };
		let tree = renderChallenge(props);
		expect(markdown(tree)).toEqual(["back"]);
		await click(buttons(tree)[0]!);
		expect(act).toHaveBeenLastCalledWith({
			kind: "challenge-reveal",
			reference: challenge.reference,
		});
		act.mockClear();
		typeInput(tree, "front");
		tree = renderChallenge(props);
		enter(tree, { isComposing: true });
		enter(tree, { repeat: true });
		expect(act).not.toHaveBeenCalled();
		enter(tree);
		expect(act).toHaveBeenCalledExactlyOnceWith({
			kind: "challenge-answer",
			reference: challenge.reference,
			input: "front",
		});
		act.mockClear();
		tree = renderChallenge({ ...props, isTransitioning: true });
		for (const button of buttons(tree)) expect(button.disabled).toBe(true);
		expect(
			find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput).disabled,
		).toBe(true);
	});
	it("closes challenge spelling on Escape and renders toolbar metrics", () => {
		const { common } = fixture();
		const props = { ...common, session: { ...challenge, questionMode: "spelling" as const } };
		const tree = renderChallenge(props);
		const input = find<React.ComponentProps<typeof FlashcardInput>>(tree, FlashcardInput);
		const preventDefault = vi.fn();
		input.onKeyDown?.({
			key: "Escape",
			nativeEvent: { isComposing: false },
			repeat: false,
			preventDefault,
		} as unknown as React.KeyboardEvent<HTMLInputElement>);
		expect(preventDefault).toHaveBeenCalledOnce();
		expect(common.onClose).toHaveBeenCalledOnce();

		const toolbarProps = find<React.ComponentProps<typeof SessionToolbar>>(
			tree,
			SessionToolbar,
		);
		const toolbarTree = SessionToolbar(toolbarProps);
		const metricsEl = elements(toolbarTree).find((el) =>
			el.props.className?.split(" ").includes("flashcard-session-metrics"),
		);
		expect(metricsEl).toBeDefined();
	});
});
