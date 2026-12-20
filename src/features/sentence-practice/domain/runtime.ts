import { AiError, aiFailureCode, type AiService } from "../../../core/ai";
import { TransportError } from "../../../core/net/types";
import {
	buildGenerationMessages,
	buildGradingMessages,
	parseGeneratedQuestions,
	parseGradingResult,
} from "./prompts";
import {
	clampQuestionCount,
	normalizeDifficulty,
	SentencePracticeLogError,
	type GenerateQuestionsRequest,
	type GradeSetRequest,
	type SentenceDifficulty,
	type SentencePracticeFailure,
	type SentencePracticeLogStore,
	type SentencePracticeMode,
	type SentencePracticePreferencesPatch,
	type SentencePracticeQuestion,
	type SentencePracticeRecord,
	type SentencePracticeSet,
	type SentencePracticeSettingsSnapshot,
} from "./types";
import { parseTargetVocabulary, type TargetVocabularyResult } from "./vocabulary";

export type SentencePracticePhase = "setup" | "generating" | "answering" | "grading" | "result";
export type SentencePracticeSaveState = "idle" | "saving" | "saved" | "failed";

export interface SentencePracticeDraftConfig {
	readonly mode: SentencePracticeMode;
	readonly difficulty: SentenceDifficulty;
	readonly questionCount: number;
	readonly topic: string;
	readonly wordsInput: string;
	readonly hideTargetWords: boolean;
	readonly parsedVocabulary: TargetVocabularyResult;
}

export type SentencePracticeConfigPatch = Partial<
	Pick<
		SentencePracticeDraftConfig,
		"mode" | "difficulty" | "questionCount" | "topic" | "wordsInput" | "hideTargetWords"
	>
>;

export interface SentencePracticeHistorySnapshot {
	readonly status: "idle" | "loading" | "ready" | "error";
	readonly fileExists: boolean;
	readonly path: string;
	readonly records: readonly SentencePracticeRecord[];
	readonly malformedCount: number;
	readonly filterMode: "all" | SentencePracticeMode;
	readonly filterDifficulty: "all" | SentenceDifficulty;
	readonly selectedRecordId: string | null;
	readonly deletingRecordId: string | null;
	readonly error: SentencePracticeFailure | null;
}

interface SentencePracticeSnapshot {
	readonly phase: SentencePracticePhase;
	readonly config: SentencePracticeDraftConfig;
	readonly activeSet: SentencePracticeSet | null;
	readonly answers: Readonly<Record<string, string>>;
	readonly answeredCount: number;
	readonly result: SentencePracticeRecord | null;
	readonly saveState: SentencePracticeSaveState;
	readonly saveError: SentencePracticeFailure | null;
	readonly practiceError: SentencePracticeFailure | null;
	readonly history: SentencePracticeHistorySnapshot;
}

interface SentencePracticeRuntimeDeps {
	readonly ai: Pick<AiService, "generate">;
	readonly logStore: SentencePracticeLogStore;
	readonly initialSettings: SentencePracticeSettingsSnapshot;
	readonly persistPreferences: (patch: SentencePracticePreferencesPatch) => Promise<void>;
	readonly createId: () => string;
	readonly now?: () => number;
}

function mapErrorToFailure(error: unknown): SentencePracticeFailure {
	if (error instanceof SentencePracticeLogError) {
		return { kind: "log", reason: error.reason };
	}
	const code = aiFailureCode(error);
	if (code) {
		return { kind: "ai", code };
	}
	return { kind: "unexpected" };
}

function countAnswered(
	set: SentencePracticeSet | null,
	answers: Readonly<Record<string, string>>,
): number {
	if (!set) return 0;
	let count = 0;
	for (const question of set.questions) {
		if ((answers[question.id] ?? "").trim().length > 0) {
			count++;
		}
	}
	return count;
}

/**
 * Single authoritative state machine for Sentence Practice.
 *
 * Preserves in-progress question sets and learner answers across tab switches
 * and view reopens during the Obsidian session, guards async AI/file operations
 * against stale completions and disposal, and delegates Markdown log persistence
 * to `SentencePracticeLogStore`.
 */
export class SentencePracticeRuntime {
	private settings: SentencePracticeSettingsSnapshot;
	private readonly listeners = new Set<() => void>();
	private snapshot: SentencePracticeSnapshot;
	private activeController: AbortController | null = null;
	private generationToken = 0;
	private historyToken = 0;
	private saveToken = 0;
	private disposed = false;

	constructor(private readonly deps: SentencePracticeRuntimeDeps) {
		this.settings = { ...deps.initialSettings };
		this.snapshot = {
			phase: "setup",
			config: {
				mode: this.settings.defaultMode,
				difficulty: normalizeDifficulty(this.settings.defaultDifficulty),
				questionCount: clampQuestionCount(this.settings.defaultQuestionCount),
				topic: "",
				wordsInput: "",
				hideTargetWords: this.settings.hideTargetWords,
				parsedVocabulary: parseTargetVocabulary(""),
			},
			activeSet: null,
			answers: {},
			answeredCount: 0,
			result: null,
			saveState: "idle",
			saveError: null,
			practiceError: null,
			history: {
				status: "idle",
				fileExists: false,
				path: this.settings.logFilePath,
				records: [],
				malformedCount: 0,
				filterMode: "all",
				filterDifficulty: "all",
				selectedRecordId: null,
				deletingRecordId: null,
				error: null,
			},
		};
	}

	getSnapshot = (): SentencePracticeSnapshot => {
		return this.snapshot;
	};

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	private emit(next: SentencePracticeSnapshot): void {
		if (this.disposed) return;
		this.snapshot = next;
		for (const listener of this.listeners) {
			listener();
		}
	}

	private updateHistory(
		patch: Partial<SentencePracticeHistorySnapshot>,
	): SentencePracticeHistorySnapshot {
		return { ...this.snapshot.history, ...patch };
	}

	syncSettings(nextSettings: SentencePracticeSettingsSnapshot): void {
		if (this.disposed) return;
		const pathChanged = this.settings.logFilePath !== nextSettings.logFilePath;
		this.settings = { ...nextSettings };

		const config =
			this.snapshot.phase === "setup"
				? {
						...this.snapshot.config,
						mode: nextSettings.defaultMode,
						difficulty: normalizeDifficulty(nextSettings.defaultDifficulty),
						questionCount: clampQuestionCount(nextSettings.defaultQuestionCount),
						hideTargetWords: nextSettings.hideTargetWords,
					}
				: {
						...this.snapshot.config,
						hideTargetWords: nextSettings.hideTargetWords,
					};

		this.emit({
			...this.snapshot,
			config,
			history: this.updateHistory({
				path: nextSettings.logFilePath,
				...(pathChanged ? { status: "idle", selectedRecordId: null } : {}),
			}),
		});

		if (pathChanged) {
			void this.refreshHistory();
		}
	}

	updateConfig(patch: SentencePracticeConfigPatch): void {
		if (this.disposed) return;
		const prev = this.snapshot.config;
		const wordsInput = patch.wordsInput ?? prev.wordsInput;
		const nextConfig: SentencePracticeDraftConfig = {
			mode: patch.mode ?? prev.mode,
			difficulty:
				patch.difficulty !== undefined
					? normalizeDifficulty(patch.difficulty)
					: prev.difficulty,
			questionCount:
				patch.questionCount !== undefined
					? clampQuestionCount(patch.questionCount)
					: prev.questionCount,
			topic: patch.topic ?? prev.topic,
			wordsInput,
			hideTargetWords: patch.hideTargetWords ?? prev.hideTargetWords,
			parsedVocabulary:
				patch.wordsInput !== undefined
					? parseTargetVocabulary(wordsInput)
					: prev.parsedVocabulary,
		};

		this.emit({
			...this.snapshot,
			config: nextConfig,
			practiceError: null,
		});

		const prefPatch: SentencePracticePreferencesPatch = {
			...(nextConfig.mode !== this.settings.defaultMode
				? { defaultMode: nextConfig.mode }
				: {}),
			...(nextConfig.difficulty !== this.settings.defaultDifficulty
				? { defaultDifficulty: nextConfig.difficulty }
				: {}),
			...(nextConfig.questionCount !== this.settings.defaultQuestionCount
				? { defaultQuestionCount: nextConfig.questionCount }
				: {}),
			...(nextConfig.hideTargetWords !== this.settings.hideTargetWords
				? { hideTargetWords: nextConfig.hideTargetWords }
				: {}),
		};
		if (Object.keys(prefPatch).length > 0) {
			this.settings = { ...this.settings, ...prefPatch };
			void this.deps.persistPreferences(prefPatch).catch(() => undefined);
		}
	}

	async generate(): Promise<void> {
		if (
			this.disposed ||
			this.snapshot.phase === "generating" ||
			this.snapshot.phase === "grading"
		) {
			return;
		}
		const { config } = this.snapshot;
		let targetWords: readonly string[] = [];
		if (config.mode === "words") {
			const parsed = parseTargetVocabulary(config.wordsInput);
			if (!parsed.ok) {
				const failure: SentencePracticeFailure =
					parsed.reason === "empty"
						? { kind: "vocabulary-empty" }
						: parsed.reason === "too-many"
							? { kind: "vocabulary-too-many", count: parsed.count, max: parsed.max }
							: { kind: "vocabulary-invalid", tokens: parsed.invalidTokens };
				this.emit({
					...this.snapshot,
					config: { ...config, parsedVocabulary: parsed },
					practiceError: failure,
				});
				return;
			}
			targetWords = parsed.words;
		}

		this.cancelRequest();
		const controller = new AbortController();
		this.activeController = controller;
		const token = ++this.generationToken;

		this.emit({
			...this.snapshot,
			phase: "generating",
			practiceError: null,
			history: this.updateHistory({
				selectedRecordId: null,
			}),
		});

		try {
			const questions = await this.requestQuestions(
				{
					mode: config.mode,
					difficulty: config.difficulty,
					questionCount:
						config.mode === "words" ? targetWords.length : config.questionCount,
					topic: config.mode === "free" ? config.topic.trim() : "",
					targetWords,
					engineId: this.settings.engineId,
				},
				controller.signal,
			);
			if (this.disposed || token !== this.generationToken) return;
			this.activeController = null;

			const now = this.deps.now ?? Date.now;
			const activeSet: SentencePracticeSet = {
				id: this.deps.createId(),
				createdAt: now(),
				mode: config.mode,
				difficulty: config.difficulty,
				topic: config.mode === "free" ? config.topic.trim() : "",
				targetWords,
				questions,
			};
			this.emit({
				...this.snapshot,
				phase: "answering",
				activeSet,
				answers: {},
				answeredCount: 0,
				result: null,
				saveState: "idle",
				saveError: null,
				practiceError: null,
			});
		} catch (error) {
			if (this.disposed || token !== this.generationToken) return;
			this.activeController = null;
			const failure = mapErrorToFailure(error);
			const cancelled =
				controller.signal.aborted ||
				(failure.kind === "ai" && failure.code === "cancelled");
			this.emit({
				...this.snapshot,
				phase: "setup",
				practiceError: cancelled ? null : failure,
			});
		}
	}

	cancelRequest(): void {
		if (!this.activeController) return;
		const controller = this.activeController;
		this.activeController = null;
		controller.abort();
	}

	setAnswer(questionId: string, text: string): void {
		if (this.disposed || !this.snapshot.activeSet || this.snapshot.phase !== "answering") {
			return;
		}
		const answers = { ...this.snapshot.answers, [questionId]: text };
		this.emit({
			...this.snapshot,
			answers,
			answeredCount: countAnswered(this.snapshot.activeSet, answers),
		});
	}

	hasAnyAnswer(): boolean {
		return this.snapshot.answeredCount > 0;
	}

	abandonPractice(): void {
		if (this.disposed) return;
		this.cancelRequest();
		this.generationToken++;
		this.emit({
			...this.snapshot,
			phase: "setup",
			activeSet: null,
			answers: {},
			answeredCount: 0,
			practiceError: null,
		});
	}

	async submitForGrading(): Promise<void> {
		if (this.disposed || this.snapshot.phase !== "answering" || !this.snapshot.activeSet) {
			return;
		}
		const activeSet = this.snapshot.activeSet;
		const answers = this.snapshot.answers;

		this.cancelRequest();
		const controller = new AbortController();
		this.activeController = controller;
		const token = ++this.generationToken;

		this.emit({
			...this.snapshot,
			phase: "grading",
			practiceError: null,
		});

		try {
			const record = await this.requestGrading(
				{
					set: activeSet,
					answers,
					engineId: this.settings.engineId,
				},
				controller.signal,
			);
			if (this.disposed || token !== this.generationToken) return;
			this.activeController = null;

			this.emit({
				...this.snapshot,
				phase: "result",
				activeSet: null,
				answers: {},
				answeredCount: 0,
				result: record,
				saveState: "saving",
				saveError: null,
				practiceError: null,
			});

			await this.saveCurrentResult(record);
		} catch (error) {
			if (this.disposed || token !== this.generationToken) return;
			this.activeController = null;
			const failure = mapErrorToFailure(error);
			const cancelled =
				controller.signal.aborted ||
				(failure.kind === "ai" && failure.code === "cancelled");
			// Preserve activeSet and all typed answers so the learner can retry immediately.
			this.emit({
				...this.snapshot,
				phase: "answering",
				practiceError: cancelled ? null : failure,
			});
		}
	}

	private async requestQuestions(
		request: GenerateQuestionsRequest,
		signal: AbortSignal,
	): Promise<readonly SentencePracticeQuestion[]> {
		if (request.mode === "words" && request.targetWords.length === 0) {
			throw new AiError("invalid-input");
		}
		const result = await this.deps.ai.generate({
			configId: request.engineId.trim() || undefined,
			signal,
			jsonMode: true,
			thinkingEnabled: false,
			messages: buildGenerationMessages(request),
		});
		try {
			return parseGeneratedQuestions(result.text, request, this.deps.createId);
		} catch {
			throw new TransportError("invalid-response");
		}
	}

	private async requestGrading(
		request: GradeSetRequest,
		signal: AbortSignal,
	): Promise<SentencePracticeRecord> {
		if (request.set.questions.length === 0) {
			throw new AiError("invalid-input");
		}
		const result = await this.deps.ai.generate({
			configId: request.engineId.trim() || undefined,
			signal,
			jsonMode: true,
			thinkingEnabled: false,
			messages: buildGradingMessages(request),
		});
		try {
			return parseGradingResult(
				result.text,
				request,
				this.deps.createId(),
				(this.deps.now ?? Date.now)(),
			);
		} catch {
			throw new TransportError("invalid-response");
		}
	}

	private async saveCurrentResult(record: SentencePracticeRecord): Promise<void> {
		const token = ++this.saveToken;
		const path = this.settings.logFilePath;
		try {
			await this.deps.logStore.append(path, record);
			if (this.disposed || token !== this.saveToken) return;
			this.emit({
				...this.snapshot,
				saveState: "saved",
				saveError: null,
			});
			void this.refreshHistory();
		} catch (error) {
			if (this.disposed || token !== this.saveToken) return;
			this.emit({
				...this.snapshot,
				saveState: "failed",
				saveError: mapErrorToFailure(error),
			});
		}
	}

	async retrySave(): Promise<void> {
		if (
			this.disposed ||
			this.snapshot.phase !== "result" ||
			!this.snapshot.result ||
			this.snapshot.saveState === "saving"
		) {
			return;
		}
		this.emit({
			...this.snapshot,
			saveState: "saving",
			saveError: null,
		});
		await this.saveCurrentResult(this.snapshot.result);
	}

	startAnotherRound(options?: { discardUnsaved: boolean }): void {
		if (this.disposed || this.snapshot.phase !== "result") return;
		if (this.snapshot.saveState === "saving") return;
		if (this.snapshot.saveState === "failed" && !options?.discardUnsaved) return;
		this.saveToken++;
		this.emit({
			...this.snapshot,
			phase: "setup",
			activeSet: null,
			answers: {},
			answeredCount: 0,
			result: null,
			saveState: "idle",
			saveError: null,
			practiceError: null,
		});
	}

	async refreshHistory(): Promise<void> {
		if (this.disposed) return;
		const token = ++this.historyToken;
		const path = this.settings.logFilePath;
		this.emit({
			...this.snapshot,
			history: this.updateHistory({
				status: "loading",
				path,
				error: null,
			}),
		});

		try {
			const loaded = await this.deps.logStore.load(path);
			if (this.disposed || token !== this.historyToken) return;
			const selectedStillExists = loaded.records.some(
				(record) => record.id === this.snapshot.history.selectedRecordId,
			);
			this.emit({
				...this.snapshot,
				history: this.updateHistory({
					status: "ready",
					fileExists: loaded.exists,
					path,
					records: loaded.records,
					malformedCount: loaded.malformedCount,
					selectedRecordId: selectedStillExists
						? this.snapshot.history.selectedRecordId
						: null,
					error: null,
				}),
			});
		} catch (error) {
			if (this.disposed || token !== this.historyToken) return;
			this.emit({
				...this.snapshot,
				history: this.updateHistory({
					status: "error",
					path,
					error: mapErrorToFailure(error),
				}),
			});
		}
	}

	setHistoryFilter(filter: {
		readonly mode?: "all" | SentencePracticeMode;
		readonly difficulty?: "all" | SentenceDifficulty;
	}): void {
		if (this.disposed) return;
		this.emit({
			...this.snapshot,
			history: this.updateHistory({
				...(filter.mode !== undefined ? { filterMode: filter.mode } : {}),
				...(filter.difficulty !== undefined ? { filterDifficulty: filter.difficulty } : {}),
			}),
		});
	}

	openHistoryDetail(recordId: string): void {
		if (this.disposed) return;
		const exists = this.snapshot.history.records.some((record) => record.id === recordId);
		if (!exists || this.snapshot.history.selectedRecordId === recordId) return;
		this.emit({
			...this.snapshot,
			history: this.updateHistory({
				selectedRecordId: recordId,
			}),
		});
	}

	closeHistoryDetail(): void {
		if (this.disposed || this.snapshot.history.selectedRecordId === null) return;
		this.emit({
			...this.snapshot,
			history: this.updateHistory({
				selectedRecordId: null,
			}),
		});
	}

	async deleteHistoryRecord(recordId: string): Promise<void> {
		if (this.disposed || this.snapshot.history.deletingRecordId) return;
		const path = this.settings.logFilePath;
		this.emit({
			...this.snapshot,
			history: this.updateHistory({
				deletingRecordId: recordId,
				error: null,
			}),
		});
		try {
			await this.deps.logStore.remove(path, recordId);
			if (this.disposed) return;
			const remaining = this.snapshot.history.records.filter(
				(record) => record.id !== recordId,
			);
			this.emit({
				...this.snapshot,
				history: this.updateHistory({
					records: remaining,
					deletingRecordId: null,
					selectedRecordId:
						this.snapshot.history.selectedRecordId === recordId
							? null
							: this.snapshot.history.selectedRecordId,
				}),
			});
		} catch (error) {
			if (this.disposed) return;
			this.emit({
				...this.snapshot,
				history: this.updateHistory({
					deletingRecordId: null,
					error: mapErrorToFailure(error),
				}),
			});
		}
	}

	notifyLogFileChanged(): void {
		if (this.disposed) return;
		if (this.snapshot.history.status !== "idle") {
			void this.refreshHistory();
		}
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.generationToken++;
		this.historyToken++;
		this.saveToken++;
		this.cancelRequest();
		this.listeners.clear();
	}
}
