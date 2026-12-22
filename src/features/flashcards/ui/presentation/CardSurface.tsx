import React from "react";
import type { CardDirection, FlashCard } from "../../../../core/shared/types";
import { getDisplayCardContent } from "../../domain/cards/cardDisplay";
import type { TranslationKey } from "../../strings";
import type { PresentedCard } from "../answerPresentationTransition";
import { CardAnswerSection, type CardPresentationBlock, CardQuestionPanel } from "./CardPanels";
import { useCardPresentationDependencies } from "./context";

interface CardSurfaceProps {
	/** The encounter resolved by `AnswerPresentationTransition`. */
	readonly presented: PresentedCard;
	/** Answer visibility owned by `AnswerPresentationTransition`. */
	readonly answerVisible: boolean;
	readonly pronunciationWord?: string | null;
	readonly sessionDeckName?: string;
	/** Pause card live-region announcements while a rating feedback message is active. */
	readonly liveRegionPaused?: boolean;
	/** Mode-specific feedback, input, or extra panels rendered inside the encounter stack. */
	readonly children?: React.ReactNode;
}

/** The only assembly of a presented card: question, answer, explanation + mode children. */
export const CardSurface: React.FC<CardSurfaceProps> = ({
	presented,
	answerVisible,
	pronunciationWord,
	sessionDeckName,
	liveRegionPaused = false,
	children,
}) => {
	const { onCardContextMenu } = useCardPresentationDependencies();
	const spelled = presented.kind === "spelling";
	const model = deriveCardPresentation({
		card: presented.card,
		direction: presented.direction,
		answerVisible: spelled ? false : answerVisible,
		questionLabel: questionLabelFor(presented),
		pronunciationWord: pronunciationWord ?? null,
	});

	return (
		<div
			className="flashcard-card-live"
			aria-live={liveRegionPaused ? "off" : "polite"}
			aria-atomic="false"
		>
			<div
				key={presented.presentationKey}
				className="flashcard-card-stack"
				onContextMenu={onCardContextMenu}
			>
				<CardQuestionPanel block={model.question} sourcePath={presented.card.sourceFile} />
				{model.answer ? (
					<CardAnswerSection
						answer={model.answer}
						explanation={model.explanation}
						sourcePath={presented.card.sourceFile}
						sessionDeckName={sessionDeckName}
					/>
				) : null}
				{children}
			</div>
		</div>
	);
};

function deriveCardPresentation(input: {
	readonly card: Pick<FlashCard, "front" | "back" | "explanation">;
	readonly direction: CardDirection;
	readonly answerVisible: boolean;
	readonly questionLabel: TranslationKey;
	readonly pronunciationWord: string | null;
}): {
	readonly question: CardPresentationBlock;
	readonly answer: CardPresentationBlock | null;
	readonly explanation: CardPresentationBlock | null;
} {
	const content = getDisplayCardContent(input.card, input.direction);
	const word = input.pronunciationWord ? input.pronunciationWord : null;

	return {
		question: {
			label: input.questionLabel,
			content: content.prompt,
			pronunciationWord: input.direction === "normal" ? word : null,
		},
		answer: input.answerVisible
			? {
					label: "common.answer",
					content: content.answer,
					pronunciationWord: input.direction === "reversed" ? word : null,
				}
			: null,
		explanation:
			input.answerVisible && content.explanation
				? {
						label: "common.explanation",
						content: content.explanation,
						pronunciationWord: null,
					}
				: null,
	};
}

/** Spelling shows the meaning and spells the word; challenge spelling labels its prompt. */
function questionLabelFor(presented: PresentedCard): TranslationKey {
	if (presented.kind === "spelling") return "spelling.meaningPrompt";
	if (presented.kind === "challenge" && presented.questionMode === "spelling") {
		return "challenge.spellingPrompt";
	}
	return "common.question";
}
