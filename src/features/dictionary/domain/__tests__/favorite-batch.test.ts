import { describe, expect, it, vi } from "vite-plus/test";
import type {
	AiGenerateRequest,
	AiService,
	AiTextResult,
	LlmEngineConfig,
} from "../../../../core/ai";
import { TransportError } from "../../../../core/net/types";
import { DEFAULT_DICTIONARY_SETTINGS } from "../configuration";
import {
	FavoriteBatchController,
	FavoriteBatchError,
	parseFavoriteBatchLines,
} from "../favorite-batch";
import { FavoriteCategoryManager } from "../favorite-categories";
import {
	FavoriteSaveError,
	createMemoryDictionaryFavoriteStore,
	formatDictionaryFavorite,
} from "../favorite-file";
import type { DictionarySettingsStore } from "../types";

function makeBatchAiResponse(word: string): string {
	return JSON.stringify({
		definitions: [{ partOfSpeech: "n.", meanings: [`释义 ${word}`] }],
		phonetic: "test",
		morphology: [],
		example: {
			sentence: `Example for ${word}.`,
			translation: "这是一个例句。",
		},
	});
}

function setup(content: string, initialWords: string[] = []) {
	const dictionary = structuredClone(DEFAULT_DICTIONARY_SETTINGS);
	dictionary.favoriteCategories = [{ id: "target", name: "单词", path: "words.md" }];
	dictionary.selectedFavoriteCategoryId = "target";
	dictionary.favoriteAiConfigId = "engine";
	const settings: DictionarySettingsStore = {
		getDictionarySettings: () => dictionary,
		updateDictionarySettings: async () => true,
		getLocalDictionaryAdministrationState: () => dictionary,
	};
	const wordsContent = initialWords
		.map((word) =>
			formatDictionaryFavorite({
				path: "words.md",
				word,
				meaning: "已有释义",
				note: "",
			}),
		)
		.join("\n");
	const store = createMemoryDictionaryFavoriteStore({
		"list.txt": content,
		"list.md": content,
		"words.md": wordsContent,
	});
	const categories = new FavoriteCategoryManager(settings, store, () => undefined);
	const read = vi.spyOn(store, "readWordList");
	const inspect = vi.spyOn(store, "inspect");
	const saveNew = vi.spyOn(store, "saveNew");
	const generate = vi.fn(async (request: AiGenerateRequest): Promise<AiTextResult> => ({
		text: makeBatchAiResponse(request.messages[1]?.text ?? ""),
		configId: "engine",
		model: "deepseek-chat",
	}));
	const llmEngine: LlmEngineConfig = {
		id: "engine",
		kind: "llm",
		name: "Engine",
		provider: "deepseek",
		baseUrl: "https://api.deepseek.com",
		secretId: "sec",
		model: "deepseek-chat",
	};
	const ai: Pick<AiService, "getSnapshot" | "generate"> = {
		getSnapshot: () => ({
			settings: { engines: [llmEngine], defaults: { llm: null, asr: null } },
			models: {},
			loadingModels: [],
			testing: [],
		}),
		generate,
	};
	const controller = new FavoriteBatchController({
		categories,
		settings,
		store,
		ai,
	});
	return { controller, categories, dictionary, generate, inspect, read, saveNew, store };
}

describe("favorite batch", () => {
	it("keeps physical line numbers, trims the BOM and blanks, and detects invalid or duplicate words", () => {
		expect(parseFavoriteBatchLines("\uFEFF Apple \r\n\r\napple\ntry out\n123\n")).toMatchObject(
			[
				{ line: 1, word: "Apple", kind: "word" },
				{ line: 3, word: "apple", kind: "duplicate" },
				{ line: 4, word: "try out", kind: "word" },
				{ line: 5, word: "123", kind: "invalid" },
			],
		);
		expect(parseFavoriteBatchLines(`${"a".repeat(129)}\n`)[0]?.kind).toBe("invalid");
	});

	it("skips source duplicates and existing favorites before sending AI requests", async () => {
		const { controller, generate, saveNew } = setup("APPLE\napple\nbanana\n123\n", ["apple"]);
		await controller.start("list.txt", "target");
		expect(generate).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				configId: "engine",
				signal: expect.any(AbortSignal),
				jsonMode: true,
				thinkingEnabled: false,
				messages: [
					expect.objectContaining({ role: "system" }),
					{ role: "user", text: "banana" },
				],
			}),
		);
		expect(saveNew).toHaveBeenCalledExactlyOnceWith({
			path: "words.md",
			word: "banana",
			meaning: "n. 释义 banana",
			note: "/test/\n\nExample for banana.\n这是一个例句。",
		});
		expect(controller.getSnapshot()).toMatchObject({
			status: "partial",
			total: 4,
			processed: 4,
			saved: 1,
			skipped: 2,
			failed: 1,
			failures: [{ line: 4, word: "123" }],
		});
	});

	it.each([
		{ words: [], status: "failed" },
		{ words: ["banana"], status: "partial" },
	])(
		"only counts fulfilled words toward $status after a failed generation",
		async ({ words, status }) => {
			const { controller, generate } = setup(["apple", "APPLE", ...words].join("\n"), words);
			generate.mockRejectedValueOnce(new TransportError("invalid-response"));
			await controller.start("list.txt", "target");
			expect(controller.getSnapshot()).toMatchObject({
				status,
				saved: 0,
				skipped: 1 + words.length,
				failed: 1,
				processed: 2 + words.length,
			});
			expect(generate).toHaveBeenCalledTimes(1);
		},
	);

	it("continues after a word's AI failure and reruns only words still absent", async () => {
		const { controller, generate, saveNew } = setup("apple\nbanana\n");
		generate.mockRejectedValueOnce(new TransportError("invalid-response"));
		await controller.start("list.md", "target");
		expect(controller.getSnapshot()).toMatchObject({
			status: "partial",
			saved: 1,
			failed: 1,
			failures: [{ line: 1, word: "apple" }],
		});
		await controller.start("list.md", "target");
		expect(controller.getSnapshot()).toMatchObject({
			status: "success",
			saved: 1,
			skipped: 1,
			failed: 0,
		});
		expect(generate).toHaveBeenCalledTimes(3);
		expect(saveNew).toHaveBeenCalledTimes(2);
	});

	it("preflights a missing or uneditable destination before any AI request", async () => {
		const { controller, generate, inspect } = setup("apple\n");
		inspect.mockRejectedValueOnce(new FavoriteBatchError("target-missing"));
		await controller.start("list.txt", "target");
		expect(controller.getSnapshot()).toMatchObject({ status: "failed", processed: 0 });
		expect(generate).not.toHaveBeenCalled();
		inspect.mockRejectedValueOnce(new FavoriteSaveError("migration-required"));
		await controller.start("list.txt", "target");
		expect(controller.getSnapshot().reason).toBe("migration-required");
		expect(generate).not.toHaveBeenCalled();
	});

	it.each(["", "removed-config"])(
		"rejects unavailable favorite AI configuration %j before reading or generating",
		async (configId) => {
			const { controller, dictionary, read, inspect, generate } = setup("apple\n");
			dictionary.favoriteAiConfigId = configId;
			await controller.start("list.txt", "target");
			expect(controller.getSnapshot()).toMatchObject({ status: "failed", processed: 0 });
			expect(controller.getSnapshot().reason).toBe("ai-config-required");
			expect(read).not.toHaveBeenCalled();
			expect(inspect).not.toHaveBeenCalled();
			expect(generate).not.toHaveBeenCalled();
		},
	);

	it("rejects a source that is the target, and releases the category after an empty input", async () => {
		const { controller, categories, read, generate } = setup("\n\n");
		await controller.start("words.md", "target");
		expect(read).not.toHaveBeenCalled();
		await controller.start("list.txt", "target");
		expect(controller.getSnapshot()).toMatchObject({ status: "failed", total: 0 });
		await expect(categories.runExclusive(async () => true)).resolves.toBe(true);
		expect(generate).not.toHaveBeenCalled();
	});

	it("stops after a target failure but keeps the first saved word", async () => {
		const { controller, generate, saveNew } = setup("apple\nbanana\ncarrot\n");
		saveNew.mockRejectedValueOnce(new FavoriteSaveError("invalid-card-content"));
		saveNew.mockResolvedValueOnce("saved");
		saveNew.mockRejectedValueOnce(new FavoriteSaveError("source-changing"));
		await controller.start("list.txt", "target");
		expect(controller.getSnapshot()).toMatchObject({
			status: "partial",
			processed: 3,
			saved: 1,
			failed: 2,
		});
		expect(generate).toHaveBeenCalledTimes(3);
	});

	it("honors a stop from a progress subscriber before starting the next generation", async () => {
		const { controller, generate } = setup("apple\nbanana");
		controller.subscribe(() => {
			if (controller.getSnapshot().currentWord === "banana") controller.stop();
		});
		await controller.start("list.txt", "target");
		expect(controller.getSnapshot()).toMatchObject({
			status: "stopped",
			processed: 1,
			saved: 1,
		});
		expect(generate).toHaveBeenCalledTimes(1);
	});

	it("aborts the active AI request and leaves accepted writes to settle", async () => {
		const { controller, categories, generate, saveNew } = setup("apple\nbanana\n");
		let resolveGeneration!: (value: AiTextResult) => void;
		generate.mockImplementationOnce(
			() => new Promise((resolve) => (resolveGeneration = resolve)),
		);
		const run = controller.start("list.txt", "target");
		await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
		await expect(categories.runExclusive(async () => true)).rejects.toMatchObject({
			reason: "busy",
		});
		controller.stop();
		resolveGeneration({
			text: makeBatchAiResponse("apple"),
			configId: "engine",
			model: "deepseek-chat",
		});
		await run;
		expect(controller.getSnapshot()).toMatchObject({ status: "stopped", saved: 0 });
		expect(saveNew).not.toHaveBeenCalled();
		await expect(categories.runExclusive(async () => true)).resolves.toBe(true);
	});

	it("reports the last write failure after a stop without starting the next word", async () => {
		const { controller, generate, saveNew } = setup("apple\nbanana");
		let failSave!: (error: Error) => void;
		saveNew.mockImplementationOnce(
			() =>
				new Promise((_, reject) => {
					failSave = reject;
				}),
		);
		const run = controller.start("list.txt", "target");
		await vi.waitFor(() => expect(saveNew).toHaveBeenCalledOnce());
		controller.stop();
		expect(controller.getSnapshot().status).toBe("stopping");
		failSave(new FavoriteSaveError("source-changing"));
		await run;
		expect(controller.getSnapshot()).toMatchObject({
			status: "stopped",
			processed: 1,
			failed: 1,
			saved: 0,
			failures: [{ line: 1, word: "apple", reason: "source-changing" }],
		});
		expect(generate).toHaveBeenCalledOnce();
	});

	it("waits for an accepted save before finishing a stop request", async () => {
		const { controller, generate, saveNew } = setup("apple\nbanana\n");
		let finishSave!: (outcome: "saved" | "skipped") => void;
		saveNew.mockImplementationOnce(() => new Promise((resolve) => (finishSave = resolve)));
		const run = controller.start("list.txt", "target");
		await vi.waitFor(() => expect(saveNew).toHaveBeenCalledTimes(1));
		controller.stop();
		expect(controller.getSnapshot().status).toBe("stopping");
		finishSave("saved");
		await run;
		expect(controller.getSnapshot()).toMatchObject({
			status: "stopped",
			processed: 1,
			saved: 1,
		});
		expect(generate).toHaveBeenCalledTimes(1);
	});

	it("keeps subscribe and getSnapshot bound when detached", () => {
		const { controller } = setup("apple\n");
		const { subscribe, getSnapshot } = controller;
		const listener = vi.fn();
		const unsubscribe = subscribe(listener);
		expect(getSnapshot().status).toBe("idle");
		unsubscribe();
		controller.dispose();
	});
});
