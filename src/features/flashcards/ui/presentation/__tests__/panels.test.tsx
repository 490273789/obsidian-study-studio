import React from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { MarkdownContent, PronounceableMarkdown } from "../../primitives/Markdown";
import {
	CardAnswerPanel,
	CardAnswerSection,
	CardExplanationPanel,
	CardQuestionPanel,
	type CardPresentationBlock,
} from "../CardPanels";

const deps = vi.hoisted(() => ({
	markdownRenderer: vi.fn(),
	pronunciationRuntime: { stop: vi.fn() },
}));

vi.mock("obsidian", () => ({ Component: class Component {} }));
vi.mock("../../../strings/context", () => ({
	useFlashcardI18n: () => ({ language: "en", t: (key: string) => key }),
}));
vi.mock("../context", () => ({
	useCardPresentationDependencies: () => deps,
}));

type BlockElement = React.ReactElement<{ block: CardPresentationBlock }>;
type TextElement = React.ReactElement<{ children: React.ReactNode }>;
type PanelChrome = React.ReactElement<{ className: string; children: React.ReactNode }>;

function childrenOf(node: React.ReactNode): React.ReactElement[] {
	const children: React.ReactElement[] = [];
	React.Children.forEach(node, (child) => {
		if (React.isValidElement(child)) children.push(child);
	});
	return children;
}

describe("card presentation panels", () => {
	it("renders the shared question panel shape", () => {
		const block: CardPresentationBlock = {
			label: "common.question",
			content: "front",
			pronunciationWord: null,
		};
		const tree = CardQuestionPanel({ block, sourcePath: "Deck/source.md" }) as PanelChrome;
		expect(tree.props.className).toBe("flashcard-question fc-panel");
		const [label, body] = childrenOf(tree.props.children);
		expect((label as TextElement).props.children).toBe("common.question");
		expect(body?.type).toBe(MarkdownContent);
		expect((body as React.ReactElement<{ content: string }>).props.content).toBe("front");
	});

	it("uses the pronounceable body when the block exposes a word", () => {
		const block: CardPresentationBlock = {
			label: "common.question",
			content: "front",
			pronunciationWord: "front",
		};
		const tree = CardQuestionPanel({ block, sourcePath: "Deck/source.md" }) as PanelChrome;
		const body = childrenOf(tree.props.children)[1] as React.ReactElement<{
			word: string;
			sourcePath: string;
			runtime: unknown;
		}>;
		expect(body?.type).toBe(PronounceableMarkdown);
		expect(body?.props.word).toBe("front");
		expect(body?.props.sourcePath).toBe("Deck/source.md");
		expect(body?.props.runtime).toBe(deps.pronunciationRuntime);
	});

	it("renders the answer section as divider, answer and optional explanation", () => {
		const answer: CardPresentationBlock = {
			label: "common.answer",
			content: "back",
			pronunciationWord: null,
		};
		const explanation: CardPresentationBlock = {
			label: "common.explanation",
			content: "why",
			pronunciationWord: null,
		};
		const tree = CardAnswerSection({
			answer,
			explanation,
			sourcePath: "Deck/source.md",
		}) as PanelChrome;
		expect(tree.props.className).toBe("flashcard-answer-section");
		const [divider, answerPanel, explanationPanel] = childrenOf(tree.props.children);
		expect((divider as PanelChrome).props.className).toBe("flashcard-divider");
		expect(answerPanel?.type).toBe(CardAnswerPanel);
		expect((answerPanel as BlockElement).props.block).toBe(answer);
		expect(explanationPanel?.type).toBe(CardExplanationPanel);
		expect((explanationPanel as BlockElement).props.block).toBe(explanation);
	});

	it("omits the source anchor when it matches the session deck name and renders it when different", () => {
		const answer: CardPresentationBlock = {
			label: "common.answer",
			content: "back",
			pronunciationWord: null,
		};
		const sameDeck = CardAnswerSection({
			answer,
			explanation: null,
			sourcePath: "Notes/SeniorHeighSchool.md",
			sessionDeckName: "SeniorHeighSchool",
		}) as PanelChrome;
		expect(
			childrenOf(sameDeck.props.children).some(
				(child) =>
					(child.props as { className?: string }).className === "flashcard-source-anchor",
			),
		).toBe(false);

		const differentDeck = CardAnswerSection({
			answer,
			explanation: null,
			sourcePath: "Notes/Unit1.md",
			sessionDeckName: "SeniorHeighSchool",
		}) as PanelChrome;
		const anchor = childrenOf(differentDeck.props.children).find(
			(child) =>
				(child.props as { className?: string }).className === "flashcard-source-anchor",
		) as TextElement | undefined;
		expect(anchor?.props.children).toBe("Unit1");
	});

	it("renders the explanation panel standalone", () => {
		const block: CardPresentationBlock = {
			label: "common.explanation",
			content: "why",
			pronunciationWord: null,
		};
		const tree = CardExplanationPanel({ block, sourcePath: "Deck/source.md" }) as PanelChrome;
		expect(tree.props.className).toBe("flashcard-explanation fc-panel");
		const [label, body] = childrenOf(tree.props.children);
		expect((label as TextElement).props.children).toBe("common.explanation");
		expect((body as React.ReactElement<{ content: string }>).props.content).toBe("why");
	});
});
