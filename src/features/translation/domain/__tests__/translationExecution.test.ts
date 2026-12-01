import { describe, expect, it, vi } from "vite-plus/test";
import {
	AiService,
	type AsrEngineConfig,
	type LlmEngineConfig,
	type TranslationEngineConfig,
} from "../../../../core/ai";
import { TransportError, type OutboundPort } from "../../../../core/net/types";
import { normalizeTranslationSettings } from "../configuration";
import {
	TranslationConfigurationChangedError,
	TranslationExecution,
} from "../translationExecution";

function setup() {
	const llmEngine: LlmEngineConfig = {
		id: "engine",
		kind: "llm",
		name: "Engine",
		provider: "deepseek",
		baseUrl: "https://api.deepseek.com",
		secretId: "credential-reference",
		model: "model",
	};
	const translationEngine: TranslationEngineConfig = {
		id: "youdao-engine",
		kind: "translation",
		name: "Youdao",
		provider: "youdao",
		baseUrl: "https://openapi.youdao.com/api",
		appKeySecretId: "app-key-reference",
		appSecretSecretId: "app-secret-reference",
	};
	const request = vi.fn<OutboundPort["request"]>(async (req) =>
		req.url === translationEngine.baseUrl
			? {
					status: 200,
					text: JSON.stringify({ errorCode: "0", translation: ["Youdao translation"] }),
				}
			: {
					status: 200,
					text: JSON.stringify({
						choices: [{ finish_reason: "stop", message: { content: "Translation" } }],
					}),
				},
	);
	const readSecret = vi.fn<(id: string) => string>((id) =>
		id === translationEngine.appKeySecretId
			? "youdao-app-key"
			: id === translationEngine.appSecretSecretId
				? "youdao-app-secret"
				: "credential-value",
	);
	const net: Pick<OutboundPort, "request" | "readSecret"> = { request, readSecret };
	const ai = new AiService(
		{
			engines: [llmEngine, translationEngine],
			defaults: { llm: llmEngine.id, asr: null },
		},
		{
			net,
			persist: async () => {},
			createId: () => "other-engine",
		},
	);
	const settings = normalizeTranslationSettings({
		enabled: true,
		profiles: [
			{
				id: "engine-profile",
				name: "Engine",
				enabled: true,
				engineId: llmEngine.id,
			},
			{
				id: "youdao-profile",
				name: "Youdao",
				enabled: true,
				engineId: translationEngine.id,
			},
		],
	});
	const execution = new TranslationExecution({ ai, readSettings: () => settings, net });
	return { ai, llmEngine, translationEngine, settings, execution, net, request, readSecret };
}

describe("translation execution", () => {
	it("keeps discovery request-free and defaults only an unselected profile", async () => {
		const { ai, execution, settings, request } = setup();
		try {
			expect(execution.listProfiles().map((profile) => profile.id)).toEqual([
				"engine-profile",
				"youdao-profile",
			]);
			expect(execution.getProfileId("")).toBe("engine-profile");
			settings.profiles[0]!.enabled = false;
			expect(execution.getProfileId("")).toBe("youdao-profile");
			await expect(
				execution.translate("Hello", { profileId: "engine-profile" }),
			).rejects.toMatchObject({ code: "config-not-found" });
			settings.profiles[1]!.enabled = false;
			expect(execution.getSignature("")).toBe("none");
			expect(request).not.toHaveBeenCalled();
		} finally {
			ai.dispose();
		}
	});

	it("routes a translation engine to Youdao with the captured engine and direction", async () => {
		const { ai, execution, translationEngine, request } = setup();
		try {
			const signal = new AbortController().signal;
			const signature = execution.getSignature("youdao-profile", "en-zh");
			await expect(
				execution.translate("Hello", {
					profileId: "youdao-profile",
					direction: "en-zh",
					signal,
				}),
			).resolves.toEqual({
				text: "Youdao translation",
				usage: null,
			});
			expect(request).toHaveBeenCalledTimes(1);
			expect(request).toHaveBeenCalledWith(
				expect.objectContaining({
					url: translationEngine.baseUrl,
					method: "POST",
					timeoutMs: 120_000,
					headers: { "Content-Type": "application/x-www-form-urlencoded" },
					signal,
				}),
			);
			const enZhForm = new URLSearchParams(String(request.mock.calls[0]![0].body ?? ""));
			expect(enZhForm.get("q")).toBe("Hello");
			expect(enZhForm.get("from")).toBe("en");
			expect(enZhForm.get("to")).toBe("zh-CHS");
			expect(enZhForm.get("signType")).toBe("v3");
			expect(enZhForm.get("appKey")).toBe("youdao-app-key");
			expect(signature).not.toContain("app-key-reference");
			expect(signature).not.toContain("app-secret-reference");

			await execution.translate("你好", {
				profileId: "youdao-profile",
				direction: "zh-en",
			});
			const zhEnForm = new URLSearchParams(String(request.mock.calls[1]![0].body ?? ""));
			expect(zhEnForm.get("from")).toBe("zh-CHS");
			expect(zhEnForm.get("to")).toBe("en");
		} finally {
			ai.dispose();
		}
	});

	it("maps Youdao error codes, timeouts, and invalid credentials or endpoints", async () => {
		const { ai, execution, settings, translationEngine, request, readSecret } = setup();
		try {
			request.mockResolvedValueOnce({
				status: 200,
				text: JSON.stringify({ errorCode: "411" }),
			});
			await expect(
				execution.translate("Hello", { profileId: "youdao-profile" }),
			).rejects.toMatchObject({ code: "rate-limited" });

			request.mockResolvedValueOnce({
				status: 200,
				text: JSON.stringify({ errorCode: "120" }),
			});
			await expect(
				execution.translate("Hello", { profileId: "youdao-profile" }),
			).rejects.toMatchObject({ code: "server" });

			request.mockRejectedValueOnce(new TransportError("timeout"));
			await expect(
				execution.translate("Hello", { profileId: "youdao-profile" }),
			).rejects.toMatchObject({ code: "timeout" });

			request.mockClear();
			readSecret.mockReturnValueOnce("");
			await expect(
				execution.translate("Hello", { profileId: "youdao-profile" }),
			).rejects.toMatchObject({ code: "missing-key" });
			expect(request).not.toHaveBeenCalled();

			const brokenAi = new AiService(
				{
					engines: [{ ...translationEngine, baseUrl: "not a url" }],
					defaults: { llm: null, asr: null },
				},
				{ net: { request, readSecret }, persist: async () => {}, createId: () => "broken" },
			);
			try {
				const brokenExecution = new TranslationExecution({
					ai: brokenAi,
					readSettings: () => settings,
					net: { request, readSecret },
				});
				await expect(
					brokenExecution.translate("Hello", { profileId: "youdao-profile" }),
				).rejects.toMatchObject({ code: "invalid-config" });
				expect(request).not.toHaveBeenCalled();
			} finally {
				brokenAi.dispose();
			}
		} finally {
			ai.dispose();
		}
	});

	it("routes an LLM engine through the shared generate request", async () => {
		const { ai, execution, llmEngine, request } = setup();
		try {
			await expect(
				execution.translate("Hello", { profileId: "engine-profile" }),
			).resolves.toMatchObject({ text: "Translation" });
			expect(request).toHaveBeenCalledTimes(1);
			expect(request).toHaveBeenCalledWith(
				expect.objectContaining({
					url: `${llmEngine.baseUrl}/chat/completions`,
					headers: expect.objectContaining({ Authorization: "Bearer credential-value" }),
				}),
			);
		} finally {
			ai.dispose();
		}
	});

	it("rejects an operation when its Youdao engine changes before execution", async () => {
		const { ai, execution, translationEngine, request } = setup();
		try {
			const initialSignature = execution.getSignature("youdao-profile");
			await ai.saveEngine({
				...translationEngine,
				appSecretSecretId: "replacement-reference",
			});
			await expect(
				execution.translate("Hello", {
					profileId: "youdao-profile",
					expectedSignature: initialSignature,
				}),
			).rejects.toBeInstanceOf(TranslationConfigurationChangedError);
			expect(request).not.toHaveBeenCalled();
		} finally {
			ai.dispose();
		}
	});

	it("rejects prepared AI work after the selected engine changes and never falls back to a default", async () => {
		const { ai, llmEngine, execution, request } = setup();
		try {
			const initialSignature = execution.getSignature("engine-profile");
			await ai.saveEngine({ ...llmEngine, model: "replacement" });
			await expect(
				execution.translate("Hello", {
					profileId: "engine-profile",
					expectedSignature: initialSignature,
				}),
			).rejects.toBeInstanceOf(TranslationConfigurationChangedError);
			const fallbackId = ai.createEngineId();
			await ai.saveEngine({ ...llmEngine, id: fallbackId, name: "Fallback" });
			await ai.setDefault("llm", fallbackId);
			await ai.deleteEngine(llmEngine.id);
			await expect(
				execution.translate("Hello", { profileId: "engine-profile" }),
			).rejects.toMatchObject({ code: "config-not-found" });
			expect(request).not.toHaveBeenCalled();
		} finally {
			ai.dispose();
		}
	});

	it("never substitutes an ASR engine for a translation profile", async () => {
		const { ai, net, request } = setup();
		try {
			const asr: AsrEngineConfig = {
				id: "speech",
				kind: "asr",
				name: "Speech",
				provider: "openai-compatible",
				baseUrl: "https://api.openai.com/v1",
				workspaceId: "",
				workspaceSecretId: "",
				secretId: "speech-key",
				model: "whisper-1",
			};
			await ai.saveEngine(asr);
			const settings = normalizeTranslationSettings({
				enabled: true,
				profiles: [
					{ id: "speech-profile", name: "Speech", enabled: true, engineId: asr.id },
				],
			});
			const asrExecution = new TranslationExecution({
				ai,
				readSettings: () => settings,
				net,
			});
			await expect(
				asrExecution.translate("Hello", { profileId: "speech-profile" }),
			).rejects.toMatchObject({ code: "config-not-found" });
			expect(request).not.toHaveBeenCalled();
		} finally {
			ai.dispose();
		}
	});

	it("borrows a fixed translation direction independently of the translator view's enabled state and direction", async () => {
		const { ai, execution, settings, request } = setup();
		try {
			const signature = execution.getSignature("engine-profile", "en-zh");
			settings.enabled = false;
			settings.direction = "en-zh";
			await execution.translate("Hello", { profileId: "engine-profile", direction: "en-zh" });
			expect(request).toHaveBeenCalledOnce();
			expect(request.mock.calls[0]![0].body).toContain("英文翻译为中文");
			expect(signature).not.toContain("credential-reference");
		} finally {
			ai.dispose();
		}
	});

	it("uses injected defaultDirection when direction is omitted", async () => {
		const { ai, settings, net, request } = setup();
		try {
			settings.direction = "zh-en";
			const subtitleExecution = new TranslationExecution({
				ai,
				readSettings: () => settings,
				defaultDirection: "en-zh",
				net,
			});
			const signature = subtitleExecution.getSignature("engine-profile");
			await subtitleExecution.translate("Hello", { profileId: "engine-profile" });
			expect(request).toHaveBeenCalledOnce();
			expect(request.mock.calls[0]![0].body).toContain("英文翻译为中文");
			expect(signature).toBe(subtitleExecution.getSignature("engine-profile", "en-zh"));
		} finally {
			ai.dispose();
		}
	});

	it("rejects old task identities instead of treating an incomplete signature as current configuration", async () => {
		const { ai, execution, request } = setup();
		try {
			await expect(
				execution.translate("Hello", {
					profileId: "engine-profile",
					expectedSignature: "8de0aced",
				}),
			).rejects.toBeInstanceOf(TranslationConfigurationChangedError);
			expect(request).not.toHaveBeenCalled();
		} finally {
			ai.dispose();
		}
	});

	it("does not send cancelled requests", async () => {
		const { ai, execution, request } = setup();
		try {
			const controller = new AbortController();
			controller.abort();
			await expect(
				execution.translate("Hello", {
					profileId: "engine-profile",
					signal: controller.signal,
				}),
			).rejects.toMatchObject({ code: "cancelled" });
			expect(request).not.toHaveBeenCalled();
		} finally {
			ai.dispose();
		}
	});
});
