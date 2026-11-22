import { describe, expect, it, vi } from "vite-plus/test";
import { AiError } from "../../../../core/ai";
import { SentencePracticeRuntime } from "../runtime";
import {
	DEFAULT_LOG_FILE_PATH,
	SentencePracticeLogError,
	type SentencePracticeAiPort,
	type SentencePracticeLogStore,
	type SentencePracticeRecord,
	type SentencePracticeSettingsSnapshot,
} from "../types";

function baseSettings(
	overrides: Partial<SentencePracticeSettingsSnapshot> = {},
): SentencePracticeSettingsSnapshot {
	return {
		enabled: true,
		engineId: "",
		logFilePath: DEFAULT_LOG_FILE_PATH,
		defaultMode: "free",
		defaultDifficulty: 2,
		defaultQuestionCount: 5,
		hideTargetWords: false,
		...overrides,
	};
}

function createRecord(id = "rec-1"): SentencePracticeRecord {
	return {
		id,
		createdAt: 1_700_000_000_000,
		mode: "free",
		difficulty: 2,
		topic: "日常",
		targetWords: [],
		averageScore: 8.0,
		summary: "表现不错。",
		weakPoints: [],
		items: [
			{
				index: 1,
				promptZh: "你好。",
				userAnswer: "Hello.",
				score: 8,
				verdict: "mostly-correct",
				feedback: "自然。",
				referenceAnswers: ["Hello."],
			},
		],
	};
}

function createHarness(
	options: {
		ai?: Partial<SentencePracticeAiPort>;
		logStore?: Partial<SentencePracticeLogStore>;
	} = {},
) {
	let idCounter = 0;
	const persistPreferences = vi.fn(async () => undefined);
	const generateQuestionsSpy = vi.fn<SentencePracticeAiPort["generateQuestions"]>(async () => [
		{ id: "q1", index: 1, promptZh: "今天适合散步。" },
	]);
	const gradeSetSpy = vi.fn<SentencePracticeAiPort["gradeSet"]>(async () => createRecord());
	const ai: SentencePracticeAiPort = {
		generateQuestions: generateQuestionsSpy,
		gradeSet: gradeSetSpy,
		...options.ai,
	};
	const records: SentencePracticeRecord[] = [];
	const appendSpy = vi.fn<SentencePracticeLogStore["append"]>(async (_path, record) => {
		records.unshift(record);
	});
	const logStore: SentencePracticeLogStore = {
		load: vi.fn(async () => ({
			exists: true,
			records: [...records],
			malformedCount: 0,
		})),
		append: appendSpy,
		remove: vi.fn(async (_path, id) => {
			const idx = records.findIndex((item) => item.id === id);
			if (idx < 0) return false;
			records.splice(idx, 1);
			return true;
		}),
		...options.logStore,
	};

	const runtime = new SentencePracticeRuntime({
		ai,
		logStore,
		initialSettings: baseSettings(),
		persistPreferences,
		createId: () => `id-${++idCounter}`,
		now: () => 1_700_000_000_000,
	});

	return {
		runtime,
		ai,
		generateQuestionsSpy,
		logStore,
		appendSpy,
		persistPreferences,
		records,
	};
}

describe("SentencePracticeRuntime", () => {
	it("completes the full practice -> grade -> auto-save -> another-round flow", async () => {
		const { runtime, appendSpy } = createHarness();
		await runtime.generate();
		expect(runtime.getSnapshot().phase).toBe("answering");
		expect(runtime.getSnapshot().activeSet?.questions).toHaveLength(1);

		runtime.setAnswer("q1", "It is a nice day for a walk.");
		expect(runtime.hasAnyAnswer()).toBe(true);
		expect(runtime.getSnapshot().answers["q1"]).toBe("It is a nice day for a walk.");

		await runtime.submitForGrading();
		expect(runtime.getSnapshot().phase).toBe("result");
		expect(runtime.getSnapshot().saveState).toBe("saved");
		expect(appendSpy).toHaveBeenCalledTimes(1);

		runtime.startAnotherRound();
		expect(runtime.getSnapshot().phase).toBe("setup");
		expect(runtime.getSnapshot().result).toBeNull();
	});

	it("preserves all typed answers when grading fails and supports retrying", async () => {
		const gradeSet = vi
			.fn<SentencePracticeAiPort["gradeSet"]>()
			.mockRejectedValueOnce(new AiError("invalid-config"))
			.mockResolvedValueOnce(createRecord());

		const { runtime } = createHarness({ ai: { gradeSet } });
		await runtime.generate();
		runtime.setAnswer("q1", "My carefully written answer.");

		await runtime.submitForGrading();
		expect(runtime.getSnapshot().phase).toBe("answering");
		expect(runtime.getSnapshot().answers["q1"]).toBe("My carefully written answer.");
		expect(runtime.getSnapshot().practiceError).toEqual({ kind: "ai", code: "invalid-config" });

		await runtime.submitForGrading();
		expect(runtime.getSnapshot().phase).toBe("result");
	});

	it("retains graded result when auto-save fails and allows retrySave", async () => {
		const append = vi
			.fn<SentencePracticeLogStore["append"]>()
			.mockRejectedValueOnce(new SentencePracticeLogError("write-failed"))
			.mockResolvedValueOnce(undefined);

		const { runtime } = createHarness({ logStore: { append } });
		await runtime.generate();
		runtime.setAnswer("q1", "Answer");
		await runtime.submitForGrading();

		expect(runtime.getSnapshot().phase).toBe("result");
		expect(runtime.getSnapshot().saveState).toBe("failed");
		expect(runtime.getSnapshot().saveError).toEqual({
			kind: "log",
			reason: "write-failed",
		});

		await runtime.retrySave();
		expect(runtime.getSnapshot().saveState).toBe("saved");
		expect(runtime.getSnapshot().saveError).toBeNull();
	});

	it("blocks >10 vocabulary items before calling AI, tracks fileExists, and deletes records", async () => {
		const load = vi
			.fn<SentencePracticeLogStore["load"]>()
			.mockResolvedValueOnce({ exists: false, records: [], malformedCount: 0 })
			.mockResolvedValueOnce({
				exists: true,
				records: [createRecord("rec-del")],
				malformedCount: 1,
			});
		const { runtime, generateQuestionsSpy } = createHarness({ logStore: { load } });
		runtime.updateConfig({
			mode: "words",
			wordsInput: Array.from({ length: 11 }, (_, idx) => `word${idx + 1}`).join(", "),
		});

		await runtime.generate();
		expect(generateQuestionsSpy).not.toHaveBeenCalled();
		expect(runtime.getSnapshot().practiceError).toEqual({
			kind: "vocabulary-too-many",
			count: 11,
			max: 10,
		});

		await runtime.refreshHistory();
		expect(runtime.getSnapshot().history.fileExists).toBe(false);

		await runtime.refreshHistory();
		expect(runtime.getSnapshot().history.fileExists).toBe(true);
		expect(runtime.getSnapshot().history.records).toHaveLength(1);
		await runtime.deleteHistoryRecord("rec-del");
		expect(runtime.getSnapshot().history.records).toHaveLength(0);
	});

	it("opens and closes history detail, and clears selection on delete, missing refresh, path change, or generate", async () => {
		const rec1 = createRecord("rec-1");
		const rec2 = createRecord("rec-2");
		const load = vi
			.fn<SentencePracticeLogStore["load"]>()
			.mockResolvedValueOnce({ exists: true, records: [rec1, rec2], malformedCount: 0 })
			.mockResolvedValueOnce({ exists: true, records: [rec2], malformedCount: 0 })
			.mockResolvedValueOnce({ exists: true, records: [rec2], malformedCount: 0 });
		const { runtime } = createHarness({ logStore: { load } });

		await runtime.refreshHistory();
		runtime.openHistoryDetail("non-existent");
		expect(runtime.getSnapshot().history.selectedRecordId).toBeNull();

		runtime.openHistoryDetail("rec-1");
		expect(runtime.getSnapshot().history.selectedRecordId).toBe("rec-1");

		runtime.closeHistoryDetail();
		expect(runtime.getSnapshot().history.selectedRecordId).toBeNull();

		// Re-open rec-1, then refresh with rec-1 removed -> selection resets to null.
		runtime.openHistoryDetail("rec-1");
		await runtime.refreshHistory();
		expect(runtime.getSnapshot().history.selectedRecordId).toBeNull();

		// Open rec-2, then delete rec-2 -> selection resets to null.
		runtime.openHistoryDetail("rec-2");
		expect(runtime.getSnapshot().history.selectedRecordId).toBe("rec-2");
		await runtime.deleteHistoryRecord("rec-2");
		expect(runtime.getSnapshot().history.selectedRecordId).toBeNull();

		// Changing logFilePath resets selectedRecordId and triggers refreshHistory.
		runtime.syncSettings(baseSettings({ logFilePath: "Other/Log.md" }));
		expect(runtime.getSnapshot().history.path).toBe("Other/Log.md");
		await vi.waitFor(() => {
			expect(load).toHaveBeenCalledTimes(3);
			expect(load).toHaveBeenLastCalledWith("Other/Log.md");
		});

		// Opening detail and generating a new set clears selectedRecordId.
		runtime.openHistoryDetail("rec-2");
		expect(runtime.getSnapshot().history.selectedRecordId).toBe("rec-2");
		await runtime.generate();
		expect(runtime.getSnapshot().history.selectedRecordId).toBeNull();
	});
});
