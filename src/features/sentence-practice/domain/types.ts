import type { AiFailureCode } from "../../../core/ai";

/** Outbound modes for generating a sentence practice set. */
export type SentencePracticeMode = "free" | "words";

/** Five-tier difficulty scale: 1 is easiest (A1), 5 is hardest (C1). */
export type SentenceDifficulty = 1 | 2 | 3 | 4 | 5;

export type SentenceVerdict = "correct" | "mostly-correct" | "needs-work" | "unanswered";

export const MIN_QUESTION_COUNT = 1;
export const MAX_QUESTION_COUNT = 10;
export const DEFAULT_QUESTION_COUNT = 5;
export const MAX_TARGET_WORDS = 10;
export const DEFAULT_DIFFICULTY: SentenceDifficulty = 2;
export const DEFAULT_LOG_FILE_PATH = "Study Studio/造句练习记录.md";

export interface DifficultyLevelDescriptor {
	readonly level: SentenceDifficulty;
	readonly cefr: "A1" | "A2" | "B1" | "B2" | "C1";
	readonly promptGuidance: string;
}

export const DIFFICULTY_LEVELS: readonly DifficultyLevelDescriptor[] = [
	{
		level: 1,
		cefr: "A1",
		promptGuidance:
			"入门级（CEFR A1）：仅使用高频基础日常词汇和最简单的单一主谓宾/主系表句型，常见一般现在时、现在进行时或一般过去时，句长短、语境直观。",
	},
	{
		level: 2,
		cefr: "A2",
		promptGuidance:
			"基础级（CEFR A2）：使用常见日常交流词汇，可包含简单并列句、基本时间/原因连接词、常见介词短语与基础固定搭配。",
	},
	{
		level: 3,
		cefr: "B1",
		promptGuidance:
			"进阶级（CEFR B1）：贴近真实生活或工作语境，包含常见定语从句、状语从句、宾语从句、被动语态或常用惯用表达。",
	},
	{
		level: 4,
		cefr: "B2",
		promptGuidance:
			"熟练级（CEFR B2）：地道职场、观点表达或细腻生活场景，适合运用非谓语动词、虚拟语气、倒装/强调或精准动词搭配。",
	},
	{
		level: 5,
		cefr: "C1",
		promptGuidance:
			"高阶级（CEFR C1）：书面精炼、逻辑紧凑或地道修辞表达，考察复杂多层次句式、抽象概念表达与近义词精细辨析。",
	},
] as const;

export const DIFFICULTY_LEVEL_VALUES: readonly SentenceDifficulty[] = DIFFICULTY_LEVELS.map(
	(descriptor) => descriptor.level,
);

export interface SentencePracticeQuestion {
	readonly id: string;
	readonly index: number;
	readonly promptZh: string;
	readonly targetWord?: string;
}

export interface SentencePracticeSet {
	readonly id: string;
	readonly createdAt: number;
	readonly mode: SentencePracticeMode;
	readonly difficulty: SentenceDifficulty;
	readonly topic: string;
	readonly targetWords: readonly string[];
	readonly questions: readonly SentencePracticeQuestion[];
}

export interface GradedSentenceItem {
	readonly index: number;
	readonly promptZh: string;
	readonly targetWord?: string;
	readonly userAnswer: string;
	readonly score: number;
	readonly verdict: SentenceVerdict;
	readonly feedback: string;
	readonly referenceAnswers: readonly string[];
	readonly targetWordFeedback?: string;
}

export interface SentencePracticeRecord {
	readonly id: string;
	readonly createdAt: number;
	readonly mode: SentencePracticeMode;
	readonly difficulty: SentenceDifficulty;
	readonly topic: string;
	readonly targetWords: readonly string[];
	readonly averageScore: number;
	readonly summary: string;
	readonly weakPoints: readonly string[];
	readonly items: readonly GradedSentenceItem[];
}

export interface GenerateQuestionsRequest {
	readonly mode: SentencePracticeMode;
	readonly difficulty: SentenceDifficulty;
	readonly questionCount: number;
	readonly topic: string;
	readonly targetWords: readonly string[];
	readonly engineId: string;
}

export interface GradeSetRequest {
	readonly set: SentencePracticeSet;
	readonly answers: Readonly<Record<string, string>>;
	readonly engineId: string;
}

export interface SentencePracticeAiPort {
	generateQuestions(
		request: GenerateQuestionsRequest,
		signal: AbortSignal,
	): Promise<readonly SentencePracticeQuestion[]>;
	gradeSet(request: GradeSetRequest, signal: AbortSignal): Promise<SentencePracticeRecord>;
}

export type SentencePracticeLogErrorReason =
	| "invalid-path"
	| "path-is-folder"
	| "read-failed"
	| "write-failed";

export class SentencePracticeLogError extends Error {
	constructor(readonly reason: SentencePracticeLogErrorReason) {
		super(reason);
		this.name = "SentencePracticeLogError";
	}
}

export interface SentencePracticeLogReadResult {
	readonly exists: boolean;
	readonly records: readonly SentencePracticeRecord[];
	readonly malformedCount: number;
}

export interface SentencePracticeLogStore {
	load(path: string): Promise<SentencePracticeLogReadResult>;
	append(path: string, record: SentencePracticeRecord): Promise<void>;
	remove(path: string, recordId: string): Promise<boolean>;
}

export interface SentencePracticePreferencesPatch {
	readonly defaultMode?: SentencePracticeMode;
	readonly defaultDifficulty?: SentenceDifficulty;
	readonly defaultQuestionCount?: number;
	readonly hideTargetWords?: boolean;
}

export interface SentencePracticeSettingsSnapshot {
	readonly enabled: boolean;
	readonly engineId: string;
	readonly logFilePath: string;
	readonly defaultMode: SentencePracticeMode;
	readonly defaultDifficulty: SentenceDifficulty;
	readonly defaultQuestionCount: number;
	readonly hideTargetWords: boolean;
}

export type SentencePracticeFailure =
	| { readonly kind: "ai"; readonly code: AiFailureCode }
	| { readonly kind: "log"; readonly reason: SentencePracticeLogErrorReason }
	| { readonly kind: "vocabulary-empty" }
	| { readonly kind: "vocabulary-too-many"; readonly count: number; readonly max: number }
	| { readonly kind: "vocabulary-invalid"; readonly tokens: readonly string[] }
	| { readonly kind: "unexpected" };

export function clampQuestionCount(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_QUESTION_COUNT;
	return Math.min(MAX_QUESTION_COUNT, Math.max(MIN_QUESTION_COUNT, Math.round(value)));
}

export function normalizeDifficulty(value: unknown): SentenceDifficulty {
	if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5) {
		return value as SentenceDifficulty;
	}
	return DEFAULT_DIFFICULTY;
}

export function getDifficultyDescriptor(difficulty: SentenceDifficulty): DifficultyLevelDescriptor {
	return DIFFICULTY_LEVELS[difficulty - 1] ?? DIFFICULTY_LEVELS[DEFAULT_DIFFICULTY - 1]!;
}

export function verdictForScore(score: number): Exclude<SentenceVerdict, "unanswered"> {
	if (score >= 9) return "correct";
	if (score >= 6) return "mostly-correct";
	return "needs-work";
}

export function computeRecordScoreTotals(record: SentencePracticeRecord): {
	readonly totalScore: number;
	readonly maxScore: number;
} {
	const totalScore = record.items.reduce((sum, item) => sum + item.score, 0);
	return {
		totalScore,
		maxScore: record.items.length * 10,
	};
}
