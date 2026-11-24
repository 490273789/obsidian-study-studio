import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { PenLine } from "lucide-react";
import type { AiEngineConfig, AiService } from "../../../core/ai";
import { DEFAULT_SETTINGS } from "../../../core/host/settingsSlices";
import { AI_ENGINE_SECTION_ID } from "../../../core/host/sectionIds";
import { createFakeWorkbenchHost } from "../../../core/host/__tests__/fakeWorkbenchHost";
import { createSentencePracticeFeature, SENTENCE_PRACTICE_VIEW } from "../feature";
import { sentencePracticeStrings } from "../strings/sentencePractice";

const { notices, pickerCallbacks } = vi.hoisted(() => ({
	notices: vi.fn(),
	pickerCallbacks: [] as Array<(path: string) => void>,
}));

vi.mock("obsidian", () => ({
	ItemView: class {},
	FuzzySuggestModal: class {
		setPlaceholder() {}
		open() {}
		constructor(_app: unknown) {}
	},
	Notice: class {
		constructor(message: string) {
			notices(message);
		}
	},
	TFile: class {},
	TFolder: class {},
	normalizePath: (value: string) => value,
}));

vi.mock("../obsidian/logPathPickerModal", () => ({
	LogPathPickerModal: class {
		constructor(
			_app: unknown,
			_placeholder: string,
			private readonly onChoose: (path: string) => void,
		) {
			pickerCallbacks.push(onChoose);
		}
		open() {}
	},
}));

vi.mock("../../../core/host/reactItemView", () => ({
	createReactItemView: vi.fn((definition: unknown) => definition),
}));

const llmEngines: AiEngineConfig[] = [
	{
		id: "llm-deepseek",
		kind: "llm",
		name: "DeepSeek",
		provider: "deepseek",
		baseUrl: "https://api.deepseek.com",
		secretId: "deepseek-secret",
		model: "deepseek-chat",
	},
	{
		id: "asr-bailian",
		kind: "asr",
		name: "Bailian ASR",
		provider: "bailian",
		baseUrl: "",
		workspaceId: "",
		workspaceSecretId: "",
		secretId: "asr-secret",
		model: "fun-asr",
	},
];

function createAi() {
	const listeners = new Set<() => void>();
	const ai = {
		getSnapshot: () => ({
			settings: { engines: llmEngines, defaults: { llm: "llm-deepseek", asr: null } },
			models: {},
			loadingModels: [],
			testing: [],
		}),
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		generate: vi.fn(),
		emit: () => {
			for (const listener of listeners) listener();
		},
	};
	return ai as unknown as AiService & { emit: () => void };
}

describe("Sentence Practice workbench feature", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		pickerCallbacks.length = 0;
	});

	it("registers its view, catalog entry, and learning settings section", () => {
		const fake = createFakeWorkbenchHost("sentencePractice", {
			sentencePractice: { ...DEFAULT_SETTINGS.sentencePractice, enabled: true },
		});
		const feature = createSentencePracticeFeature({ ai: createAi() });
		feature.render(fake.host);

		expect(fake.views.has(SENTENCE_PRACTICE_VIEW)).toBe(true);
		const entry = fake.catalog.get("sentence-practice")!;
		expect(entry.title("zh")).toBe(sentencePracticeStrings("zh").title);
		expect(entry.icon).toBe(PenLine);
		expect(entry.openCommandId).toBe("open-sentence-practice");
		expect(entry.shortcutKey).toBe("sentencePractice");
		expect(entry.settingsSectionId).toBe("sentence-practice");
		expect(entry.available()).toBe(true);

		const section = fake.sections.get("sentence-practice")!;
		expect(section.category).toBe("learning");
		expect(section.order).toBe(6);
		feature.stop();
	});

	it("lists only LLM engines, uses functional updater, and refreshes settings tab on path edits", async () => {
		const ai = createAi();
		const fake = createFakeWorkbenchHost("sentencePractice", {
			sentencePractice: { ...DEFAULT_SETTINGS.sentencePractice, enabled: true },
		});
		const feature = createSentencePracticeFeature({ ai });
		feature.render(fake.host);

		const section = fake.sections.get("sentence-practice")!;
		section.activate?.();
		ai.emit();
		expect(fake.settingsTab.refresh).toHaveBeenCalledWith("sentence-practice");

		const presentation = section.presentation("zh");
		const engineControl = presentation.snapshot.groups[0]!.rows.find(
			(row) => row.key === "engine",
		)!.controls[0]!;
		if (engineControl.kind !== "select") throw new Error("Expected select");
		expect(engineControl.options.map((o) => o.value)).toEqual(["", "llm-deepseek"]);

		await presentation.invoke({ action: engineControl.action, value: "llm-deepseek" });
		expect(fake.updateSettings).toHaveBeenCalledWith(expect.any(Function));
		expect(fake.host.settings.read().sentencePractice.engineId).toBe("llm-deepseek");

		// Invalid log file path triggers notice + settings tab refresh without mutating path.
		const logRow = presentation.snapshot.groups[1]!.rows.find(
			(row) => row.key === "log-file-path",
		)!;
		const pathControl = logRow.controls.find((c) => c.kind === "text")!;
		if (pathControl.kind !== "text") throw new Error("Expected text");
		fake.settingsTab.refresh.mockClear();
		await presentation.invoke({ action: pathControl.action, value: "../bad.md" });
		expect(notices).toHaveBeenCalledWith(sentencePracticeStrings("zh").settings.logFileInvalid);
		expect(fake.settingsTab.refresh).toHaveBeenCalledWith("sentence-practice");

		// Valid path normalizes `.md` and refreshes settings tab.
		fake.settingsTab.refresh.mockClear();
		await presentation.invoke({ action: pathControl.action, value: "English/Log" });
		expect(fake.host.settings.read().sentencePractice.logFilePath).toBe("English/Log.md");
		expect(fake.settingsTab.refresh).toHaveBeenCalledWith("sentence-practice");

		// Modal picker selection updates path and refreshes settings tab.
		const pickBtn = logRow.controls.filter((c) => c.kind === "button")[0]!;
		await presentation.invoke({ action: pickBtn.action, value: undefined });
		expect(pickerCallbacks).toHaveLength(1);
		fake.settingsTab.refresh.mockClear();
		pickerCallbacks[0]!("Picked/Practice.md");
		await vi.waitFor(() => {
			expect(fake.host.settings.read().sentencePractice.logFilePath).toBe(
				"Picked/Practice.md",
			);
			expect(fake.settingsTab.refresh).toHaveBeenCalledWith("sentence-practice");
		});

		const openAiButton = presentation.snapshot.groups[0]!.rows.find(
			(row) => row.key === "open-ai-settings",
		)!.controls[0]!;
		if (openAiButton.kind !== "button") throw new Error("Expected button");
		await presentation.invoke({ action: openAiButton.action, value: undefined });
		expect(fake.settingsTab.open).toHaveBeenCalledWith(AI_ENGINE_SECTION_ID);

		section.hide?.();
		feature.stop();
	});

	it("persists enabled toggle and default practice preferences, and keeps stale engine ids visible", async () => {
		const fake = createFakeWorkbenchHost("sentencePractice", {
			sentencePractice: {
				...DEFAULT_SETTINGS.sentencePractice,
				enabled: true,
				engineId: "deleted-llm",
			},
		});
		const feature = createSentencePracticeFeature({ ai: createAi() });
		feature.render(fake.host);

		const section = fake.sections.get("sentence-practice")!;
		const presentation = section.presentation("zh");

		const generalRows = presentation.snapshot.groups[0]!.rows;
		const engineControl = generalRows.find((row) => row.key === "engine")!.controls[0]!;
		if (engineControl.kind !== "select") throw new Error("Expected engine select");
		expect(engineControl.value).toBe("deleted-llm");
		expect(engineControl.options[0]).toEqual({
			value: "deleted-llm",
			label: `${sentencePracticeStrings("zh").settings.missingEngine}: deleted-llm`,
		});

		const enabledToggle = generalRows.find((row) => row.key === "enabled")!.controls[0]!;
		if (enabledToggle.kind !== "toggle") throw new Error("Expected enabled toggle");
		await presentation.invoke({ action: enabledToggle.action, value: false });
		expect(fake.host.settings.read().sentencePractice.enabled).toBe(false);

		const defaultsRows = presentation.snapshot.groups[2]!.rows;
		const difficultySelect = defaultsRows.find((row) => row.key === "default-difficulty")!
			.controls[0]!;
		const countInput = defaultsRows.find((row) => row.key === "default-question-count")!
			.controls[0]!;
		if (difficultySelect.kind !== "select" || countInput.kind !== "integer") {
			throw new Error("Expected default preference controls");
		}
		await presentation.invoke({ action: difficultySelect.action, value: "3" });
		expect(fake.host.settings.read().sentencePractice.defaultDifficulty).toBe(3);

		expect(await presentation.invoke({ action: countInput.action, value: "0" })).toMatchObject({
			status: "failed",
		});
		expect(await presentation.invoke({ action: countInput.action, value: "11" })).toMatchObject(
			{
				status: "failed",
			},
		);
		await presentation.invoke({ action: countInput.action, value: "8" });
		expect(fake.host.settings.read().sentencePractice.defaultQuestionCount).toBe(8);

		feature.stop();
	});
});
