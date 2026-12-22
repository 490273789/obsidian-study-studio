import React from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { PresentedCard, PresentedCardKind } from "../../answerPresentationTransition";
import type { ChallengeQuestionMode } from "../../../domain/sessions/challengeSessionEngine";
import { CardSurface } from "../CardSurface";
import { CardAnswerSection, CardQuestionPanel } from "../CardPanels";

const contextMenuHandler = vi.hoisted(() => vi.fn());

vi.mock("obsidian", () => ({ Component: class Component {} }));
vi.mock("../../../strings/context", () => ({
	useFlashcardI18n: () => ({ language: "en", t: (key: string) => key }),
}));
vi.mock("../context", () => ({
	useCardPresentationDependencies: () => ({
		markdownRenderer: vi.fn(),
		pronunciationRuntime: { stop: vi.fn() },
		onCardContextMenu: contextMenuHandler,
	}),
}));

const card = {
	identity: "hello",
	currentDeckId: "deck",
	front: "front",
	back: "back",
	explanation: "explanation",
	sourceFile: "deck.md",
	indexInFile: 0,
};

function presented(kind: PresentedCardKind, overrides: Partial<PresentedCard> = {}): PresentedCard {
	return {
		kind,
		card,
		direction: "normal",
		encounterKey: "encounter",
		presentationKey: "presentation",
		...overrides,
	};
}

interface SurfaceInput {
	kind: PresentedCardKind;
	answerVisible: boolean;
	questionMode?: ChallengeQuestionMode;
	pronunciationWord?: string | null;
	children?: React.ReactNode;
	overrides?: Partial<PresentedCard>;
}

function surface(input: SurfaceInput) {
	const liveRegion = CardSurface({
		presented: presented(input.kind, {
			...(input.questionMode ? { questionMode: input.questionMode } : {}),
			...input.overrides,
		}),
		answerVisible: input.answerVisible,
		pronunciationWord: input.pronunciationWord ?? null,
		children: input.children,
	}) as React.ReactElement<{
		className?: string;
		"aria-live"?: string;
		children: React.ReactElement<{
			className?: string;
			onContextMenu?: unknown;
			children: React.ReactNode;
		}>;
	}>;
	expect(liveRegion.type).toBe("div");
	expect(liveRegion.props.className).toBe("flashcard-card-live");
	expect(liveRegion.props["aria-live"]).toBe("polite");
	expect(liveRegion.key).toBeNull();
	const rendered = liveRegion.props.children;
	expect(rendered.type).toBe("div");
	expect(rendered.props.className).toBe("flashcard-card-stack");
	expect(rendered.props.onContextMenu).toBe(contextMenuHandler);
	const children = React.Children.toArray(rendered.props.children) as React.ReactElement[];
	const question = children.find((child) => child.type === CardQuestionPanel) as
		| React.ReactElement<{
				block: { label: string; content: string; pronunciationWord: string | null };
		  }>
		| undefined;
	const answer = children.find((child) => child.type === CardAnswerSection) as
		| React.ReactElement<{
				answer: { content: string; pronunciationWord: string | null };
				explanation: { content: string } | null;
		  }>
		| undefined;
	const extraChildren = children.filter(
		(child) => child.type !== CardQuestionPanel && child.type !== CardAnswerSection,
	);
	return {
		key: rendered.key,
		questionLabel: question?.props.block.label,
		question: question?.props.block,
		answer: answer?.props.answer,
		explanation: answer?.props.explanation,
		childCount: extraChildren.length,
	};
}

describe("CardSurface", () => {
	it("keys the stack by the presented presentation key", () => {
		expect(surface({ kind: "study", answerVisible: false }).key).toBe("presentation");
	});

	it("pauses live region announcements when liveRegionPaused is true", () => {
		const liveRegion = CardSurface({
			presented: presented("study"),
			answerVisible: true,
			liveRegionPaused: true,
		}) as React.ReactElement<{ "aria-live"?: string }>;
		expect(liveRegion.props["aria-live"]).toBe("off");
	});

	it("shows only the question before the answer is revealed", () => {
		const result = surface({ kind: "study", answerVisible: false });
		expect(result.question?.content).toBe("front");
		expect(result.answer).toBeUndefined();
	});

	it("renders the answer and explanation for a revealed study card", () => {
		const result = surface({ kind: "study", answerVisible: true });
		expect(result.question?.content).toBe("front");
		expect(result.answer?.content).toBe("back");
		expect(result.explanation?.content).toBe("explanation");
	});

	it("never renders a spelling answer panel and keeps mode children", () => {
		const child = React.createElement("output", { role: "status" }, "feedback");
		const result = surface({
			kind: "spelling",
			answerVisible: true,
			overrides: { direction: "reversed" },
			children: child,
		});
		expect(result.questionLabel).toBe("spelling.meaningPrompt");
		expect(result.question?.content).toBe("back");
		expect(result.answer).toBeUndefined();
		expect(result.childCount).toBe(1);
	});

	it("labels a challenge spelling question and reveals its answer from feedback", () => {
		const hidden = surface({
			kind: "challenge",
			answerVisible: false,
			questionMode: "spelling",
			overrides: { direction: "reversed" },
		});
		expect(hidden.questionLabel).toBe("challenge.spellingPrompt");
		expect(hidden.question?.content).toBe("back");
		expect(hidden.answer).toBeUndefined();

		const revealed = surface({
			kind: "challenge",
			answerVisible: true,
			questionMode: "reversed",
			overrides: { direction: "reversed" },
		});
		expect(revealed.questionLabel).toBe("common.question");
		expect(revealed.answer?.content).toBe("front");
	});

	it("places pronunciationWord on the exposed side and omits empty pronunciation or explanation", () => {
		const normal = surface({
			kind: "study",
			answerVisible: true,
			pronunciationWord: "front",
		});
		expect(normal.question?.pronunciationWord).toBe("front");
		expect(normal.answer?.pronunciationWord).toBeNull();

		const reversed = surface({
			kind: "study",
			answerVisible: true,
			pronunciationWord: "front",
			overrides: { direction: "reversed" },
		});
		expect(reversed.question?.pronunciationWord).toBeNull();
		expect(reversed.question?.content).toBe("back");
		expect(reversed.answer?.content).toBe("front");
		expect(reversed.answer?.pronunciationWord).toBe("front");

		const emptyWordAndExplanation = surface({
			kind: "study",
			answerVisible: true,
			pronunciationWord: "",
			overrides: { card: { ...card, explanation: "" } },
		});
		expect(emptyWordAndExplanation.question?.pronunciationWord).toBeNull();
		expect(emptyWordAndExplanation.explanation).toBeNull();
	});
});
