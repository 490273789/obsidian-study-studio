import { describe, expect, it, vi } from "vite-plus/test";
import { Notice } from "obsidian";
import type { AiEngineConfig, AiService, AiSnapshot } from "../../../../core/ai";
import type { SettingsPresentation } from "../../../../core/settings/presentation";
import type { TranslationSettings, TranslationSnapshot } from "../../domain/types";
import { TranslationSettingsEditor, type TranslationSettingsRuntime } from "../settingsEditor";

vi.mock("obsidian", () => ({ Notice: vi.fn() }));

function snapshot(settings: TranslationSettings): TranslationSnapshot {
	return {
		settings,
		input: "",
		translatedInput: "",
		translatedDirection: settings.direction,
		stale: false,
		clearUndoId: null,
		results: [],
		status: "idle",
		saving: false,
	};
}

function createRuntime(initial: TranslationSettings) {
	let settings = initial;
	const configure = vi.fn(async (next: TranslationSettings) => {
		settings = next;
	});
	const runtime: TranslationSettingsRuntime = {
		getSnapshot: () => snapshot(settings),
		subscribe: vi.fn(() => () => {}),
		configure,
	};
	return { runtime, configure, settings: () => settings };
}

const defaultEngines: AiEngineConfig[] = [
	{
		id: "deepseek",
		kind: "llm",
		name: "DeepSeek",
		provider: "deepseek",
		baseUrl: "https://api.deepseek.com",
		secretId: "secret",
		model: "chat",
	},
	{
		id: "youdao-engine",
		kind: "translation",
		name: "Youdao",
		provider: "youdao",
		baseUrl: "https://openapi.youdao.com/api",
		appKeySecretId: "app-key",
		appSecretSecretId: "app-secret",
	},
	{
		id: "speech",
		kind: "asr",
		name: "Speech",
		provider: "openai-compatible",
		baseUrl: "https://api.openai.com/v1",
		workspaceId: "",
		workspaceSecretId: "",
		secretId: "speech-key",
		model: "whisper-1",
	},
];

function createAi(engines: AiEngineConfig[] = defaultEngines): AiService {
	const aiSnapshot: AiSnapshot = {
		settings: {
			engines,
			defaults: { llm: "deepseek", asr: "speech" },
		},
		models: {},
		loadingModels: [],
		testing: [],
	};
	return {
		getSnapshot: () => aiSnapshot,
		subscribe: vi.fn(() => () => {}),
	} as unknown as AiService;
}

const initial: TranslationSettings = {
	enabled: false,
	direction: "zh-en",
	profiles: [{ id: "first", name: "First", enabled: true, engineId: "deepseek" }],
	promptTemplate: "Prompt",
	thinkingEnabled: false,
};

function findControl(presentation: SettingsPresentation, kind: string, label?: string) {
	return presentation.snapshot.groups
		.flatMap((group) => group.rows)
		.flatMap((row) => row.controls)
		.find(
			(control) =>
				control.kind === kind &&
				(label === undefined || ("label" in control && control.label === label)),
		);
}

describe("TranslationSettingsEditor", () => {
	it("offers only non-ASR engines, hides credential fields, and exposes four groups", () => {
		const { runtime } = createRuntime(initial);
		const editor = new TranslationSettingsEditor(runtime, createAi(), () => "zh", vi.fn());
		const presentation = editor.presentation();
		expect(presentation.snapshot.groups.map((group) => group.heading)).toEqual([
			"常规设置",
			"翻译方案管理",
			"提示词模板",
			"保存设置",
		]);
		const cards = findControl(presentation, "cards");
		if (cards?.kind !== "cards") throw new Error("Missing profile cards");
		const engineSelect = cards.items[0]?.fields
			.find((field) => field.key === "engine")
			?.controls.find((control) => control.key === "engine");
		if (engineSelect?.kind !== "select") throw new Error("Missing engine select");
		expect(engineSelect.options.map((option) => option.value)).toEqual([
			"",
			"deepseek",
			"youdao-engine",
		]);
		expect(
			presentation.snapshot.groups
				.flatMap((group) => group.rows)
				.flatMap((row) => row.controls)
				.some((control) => control.kind === "text" || control.kind === "secret"),
		).toBe(false);
	});

	it("keeps a missing selected engine available for repair", () => {
		const { runtime } = createRuntime({
			...initial,
			profiles: [{ id: "first", name: "First", enabled: true, engineId: "deleted" }],
		});
		const editor = new TranslationSettingsEditor(runtime, createAi(), () => "en", vi.fn());
		const cards = findControl(editor.presentation(), "cards");
		if (cards?.kind !== "cards") throw new Error("Missing profile cards");
		const select = cards.items[0]?.fields
			.find((field) => field.key === "engine")
			?.controls.find((control) => control.key === "engine");
		if (select?.kind !== "select") throw new Error("Missing engine select");
		expect(select.value).toBe("deleted");
		expect(select.options[0]).toEqual({
			value: "deleted",
			label: "Deleted engine configuration",
		});
	});

	it("explains when no non-ASR engine can be selected yet", () => {
		const { runtime } = createRuntime(initial);
		const editor = new TranslationSettingsEditor(runtime, createAi([]), () => "zh", vi.fn());
		const cards = findControl(editor.presentation(), "cards");
		if (cards?.kind !== "cards") throw new Error("Missing profile cards");
		const engineField = cards.items[0]?.fields.find((field) => field.key === "engine");
		expect(engineField?.description).toBe(
			"尚无可用于翻译的 AI 引擎配置，请先在 AI 引擎设置中添加。",
		);
	});

	it("stores only the shared engine id in a profile draft", async () => {
		const { runtime, settings } = createRuntime(initial);
		const editor = new TranslationSettingsEditor(runtime, createAi(), () => "zh", vi.fn());
		const engineSelect = (presentation: SettingsPresentation) => {
			const cards = findControl(presentation, "cards");
			if (cards?.kind !== "cards") throw new Error("Missing profile cards");
			const select = cards.items[0]?.fields
				.find((field) => field.key === "engine")
				?.controls.find((control) => control.key === "engine");
			if (select?.kind !== "select") throw new Error("Missing engine select");
			return select;
		};
		const presentation = editor.presentation();
		await presentation.invoke({
			action: engineSelect(presentation).action,
			value: "youdao-engine",
		});
		expect(engineSelect(editor.presentation()).value).toBe("youdao-engine");
		// The committed runtime is untouched until Save.
		expect(settings().profiles[0]).toEqual({
			id: "first",
			name: "First",
			enabled: true,
			engineId: "deepseek",
		});
	});

	it("moves profiles and restores the default prompt in the draft", async () => {
		const { runtime } = createRuntime({
			...initial,
			profiles: [
				{ id: "first", name: "First", enabled: true, engineId: "deepseek" },
				{ id: "second", name: "Second", enabled: true, engineId: "youdao-engine" },
			],
		});
		const editor = new TranslationSettingsEditor(runtime, createAi(), () => "en", vi.fn());
		const presentation = editor.presentation();
		const cards = findControl(presentation, "cards");
		const reset = findControl(presentation, "button", "Restore default prompt");
		if (cards?.kind !== "cards" || reset?.kind !== "button")
			throw new Error("Expected cards and reset controls");
		const moveDown = cards.items[0]?.actions.find((action) => action.icon === "move-down");
		if (!moveDown) throw new Error("Expected move-down action");
		await presentation.invoke({ action: moveDown.action, value: undefined });
		await presentation.invoke({ action: reset.action, value: undefined });
		const nextPresentation = editor.presentation();
		const nextCards = findControl(nextPresentation, "cards");
		if (nextCards?.kind !== "cards") throw new Error("Expected next cards");
		expect(nextCards.items.map((item) => item.key)).toEqual(["second", "first"]);
		const textarea = findControl(nextPresentation, "textarea");
		if (textarea?.kind !== "textarea") throw new Error("Expected prompt textarea");
		expect(textarea.value).not.toBe("Prompt");
	});

	it("holds a draft and persists it only through Save", async () => {
		const { runtime, configure, settings } = createRuntime(initial);
		const editor = new TranslationSettingsEditor(runtime, createAi(), () => "zh", vi.fn());
		let presentation = editor.presentation();
		const enabled = findControl(presentation, "toggle");
		const add = findControl(presentation, "button", "新增翻译方案");
		if (enabled?.kind !== "toggle" || add?.kind !== "button")
			throw new Error("Missing draft actions");
		await presentation.invoke({ action: enabled.action, value: true });
		await presentation.invoke({ action: add.action, value: undefined });
		expect(configure).not.toHaveBeenCalled();

		presentation.dispose();
		presentation = editor.presentation();
		const save = findControl(presentation, "button", "保存翻译设置");
		if (save?.kind !== "button") throw new Error("Missing save action");
		await presentation.invoke({ action: save.action, value: undefined });
		expect(configure).toHaveBeenCalledOnce();
		expect(settings().enabled).toBe(true);
		expect(settings().profiles).toHaveLength(2);
		expect(settings().profiles[1]?.engineId).toBe("");
		expect(Notice).toHaveBeenCalledWith("翻译设置已保存");
	});

	it("disables removal below one profile and opens AI engine settings without saving", async () => {
		const { runtime, configure } = createRuntime(initial);
		const openAiSettings = vi.fn();
		const editor = new TranslationSettingsEditor(
			runtime,
			createAi(),
			() => "en",
			vi.fn(),
			openAiSettings,
		);
		const presentation = editor.presentation();
		const cards = findControl(presentation, "cards");
		const open = findControl(presentation, "button", "Open AI engine settings");
		if (cards?.kind !== "cards" || open?.kind !== "button") throw new Error("Missing controls");
		expect(cards.items[0]?.actions.find((action) => action.icon === "remove")?.disabled).toBe(
			true,
		);
		await presentation.invoke({ action: open.action, value: undefined });
		expect(openAiSettings).toHaveBeenCalledOnce();
		expect(configure).not.toHaveBeenCalled();
	});

	it("reports persistence failures without losing the draft", async () => {
		const { runtime, configure } = createRuntime(initial);
		const editor = new TranslationSettingsEditor(runtime, createAi(), () => "zh", vi.fn());
		configure.mockRejectedValueOnce(new Error("disk"));
		const presentation = editor.presentation();
		const save = findControl(presentation, "button", "保存翻译设置");
		if (save?.kind !== "button") throw new Error("Missing save action");
		await presentation.invoke({ action: save.action, value: undefined });
		expect(Notice).toHaveBeenCalledWith(expect.stringContaining("翻译设置操作失败："));
	});
});
