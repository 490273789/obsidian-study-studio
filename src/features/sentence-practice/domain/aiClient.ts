import { AiError, type AiService } from "../../../core/ai";
import { TransportError } from "../../../core/net/types";
import {
	buildGenerationMessages,
	buildGradingMessages,
	parseGeneratedQuestions,
	parseGradingResult,
} from "./prompts";
import type {
	GenerateQuestionsRequest,
	GradeSetRequest,
	SentencePracticeAiPort,
	SentencePracticeQuestion,
	SentencePracticeRecord,
} from "./types";

/**
 * Adapts the shared `AiService` LLM gateway for sentence generation and grading.
 * Response schema violations are mapped to `TransportError("invalid-response")`
 * so all downstream error handling reuses `aiFailureCode` and `aiErrorText`.
 */
export function createSentencePracticeAiClient(
	ai: Pick<AiService, "generate">,
	createId: () => string,
	now: () => number = () => Date.now(),
): SentencePracticeAiPort {
	return {
		async generateQuestions(
			request: GenerateQuestionsRequest,
			signal: AbortSignal,
		): Promise<readonly SentencePracticeQuestion[]> {
			if (request.mode === "words" && request.targetWords.length === 0) {
				throw new AiError("invalid-input");
			}
			const result = await ai.generate({
				configId: request.engineId.trim() || undefined,
				signal,
				jsonMode: true,
				thinkingEnabled: false,
				messages: buildGenerationMessages(request),
			});
			try {
				return parseGeneratedQuestions(result.text, request, createId);
			} catch {
				throw new TransportError("invalid-response");
			}
		},

		async gradeSet(
			request: GradeSetRequest,
			signal: AbortSignal,
		): Promise<SentencePracticeRecord> {
			if (request.set.questions.length === 0) {
				throw new AiError("invalid-input");
			}
			const result = await ai.generate({
				configId: request.engineId.trim() || undefined,
				signal,
				jsonMode: true,
				thinkingEnabled: false,
				messages: buildGradingMessages(request),
			});
			try {
				return parseGradingResult(result.text, request, createId(), now());
			} catch {
				throw new TransportError("invalid-response");
			}
		},
	};
}
