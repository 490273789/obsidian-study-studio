import { describe, expect, it, vi } from "vite-plus/test";
import { TransportError, type OutboundPort } from "../../../net/types";
import type { AiSettings, AsrEngineConfig } from "../../../ai/types";
import { MediaTranscriptionEngine } from "../mediaTranscriptionEngine";
import type { AudioChunk } from "../../transcriptionTypes";

type TranscriptionOutbound = Pick<OutboundPort, "request" | "readSecret">;

function createFakeOutbound() {
	const request = vi.fn<TranscriptionOutbound["request"]>();
	const readSecret = vi.fn<TranscriptionOutbound["readSecret"]>();
	const outbound: TranscriptionOutbound = {
		request,
		readSecret,
	};
	return {
		outbound,
		request,
		readSecret,
	};
}

function containsBytes(bytes: Uint8Array, needle: readonly number[]): boolean {
	for (let start = 0; start <= bytes.length - needle.length; start++) {
		if (needle.every((value, offset) => bytes[start + offset] === value)) return true;
	}
	return false;
}

const bailian: AsrEngineConfig = {
	id: "asr-bailian",
	kind: "asr",
	name: "Bailian",
	provider: "bailian",
	baseUrl: "",
	workspaceId: "llm-test-ws",
	workspaceSecretId: "",
	secretId: "secret-bailian-key",
	model: "fun-asr-flash-2026-06-15",
};

const openAi: AsrEngineConfig = {
	id: "asr-openai",
	kind: "asr",
	name: "Whisper",
	provider: "openai-compatible",
	baseUrl: "https://api.openai.com/v1",
	workspaceId: "",
	workspaceSecretId: "",
	secretId: "secret-openai-key",
	model: "whisper-1",
};

function registry(
	engines: AsrEngineConfig[] = [bailian],
	defaultId = engines[0]?.id ?? "",
): AiSettings {
	return { engines: [...engines], defaults: { llm: null, asr: defaultId || null } };
}

function createEngine(
	settings: AiSettings = registry(),
	select: () => string = () => "",
	readSecret: (id: string) => string | null = () => "valid-key",
) {
	const fake = createFakeOutbound();
	fake.readSecret.mockImplementation((id) => readSecret(id));
	const engine = new MediaTranscriptionEngine({
		readRegistry: () => settings,
		resolveEngineId: select,
		outbound: fake.outbound,
	});
	return { engine, fake };
}

describe("MediaTranscriptionEngine", () => {
	it("computes a deterministic signature from the selected ASR engine", async () => {
		const { engine, fake } = createEngine();

		const signature = await engine.getSignature();
		expect(signature).toMatch(/^bailian\|[a-f0-9]{64}\|fun-asr-flash-2026-06-15$/);
		expect(fake.request).not.toHaveBeenCalled();
	});

	it("resolves a Workspace ID stored in Secret Storage", async () => {
		const secretEngine: AsrEngineConfig = {
			...bailian,
			workspaceId: "",
			workspaceSecretId: "workspace-secret",
		};
		const { engine, fake } = createEngine(
			registry([secretEngine]),
			() => "",
			(id) => (id === "workspace-secret" ? "resolved-workspace" : "valid-key"),
		);
		const signature = await engine.getSignature();
		expect(fake.readSecret).toHaveBeenCalledWith("workspace-secret");
		expect(signature).toMatch(/^bailian\|[a-f0-9]{64}\|fun-asr-flash-2026-06-15$/);
	});

	it("fails with config-invalid (engine) when no ASR engine is configured", async () => {
		const { engine, fake } = createEngine(registry([]));
		await expect(engine.transcribe({ audio: new ArrayBuffer(16) })).rejects.toMatchObject({
			failure: { kind: "config-invalid", field: "engine" },
		});
		expect(fake.request).not.toHaveBeenCalled();
	});

	it("honours an explicit engine override and the configured selection", async () => {
		const { engine } = createEngine(registry([bailian, openAi]), () => "asr-openai");
		expect(await engine.getSignature()).toMatch(/^openai-compatible\|/);
		expect(await engine.getSignature("asr-bailian")).toMatch(/^bailian\|/);
	});

	describe("transcribe validation and preflight", () => {
		it("fails before any request when the API key cannot be resolved", async () => {
			const { engine, fake } = createEngine(
				registry(),
				() => "",
				() => null,
			);
			await expect(engine.transcribe({ audio: new ArrayBuffer(16) })).rejects.toMatchObject({
				failure: { kind: "config-invalid", field: "secret" },
			});
			expect(fake.request).not.toHaveBeenCalled();
		});

		it("fails with config-invalid (workspace) when the Bailian workspace id is invalid", async () => {
			const invalid: AsrEngineConfig = { ...bailian, workspaceId: "invalid space!" };
			const { engine, fake } = createEngine(registry([invalid]));
			await expect(engine.transcribe({ audio: new ArrayBuffer(16) })).rejects.toMatchObject({
				failure: { kind: "config-invalid", field: "workspace" },
			});
			expect(fake.request).not.toHaveBeenCalled();
		});

		it("fails with config-invalid (security) for a non-loopback HTTP Base URL", async () => {
			const invalid: AsrEngineConfig = {
				...openAi,
				baseUrl: "http://api.remote.com/v1",
			};
			const { engine, fake } = createEngine(registry([invalid]));
			await expect(engine.transcribe({ audio: new ArrayBuffer(16) })).rejects.toMatchObject({
				failure: { kind: "config-invalid", field: "security" },
			});
			expect(fake.request).not.toHaveBeenCalled();
		});

		it("fails with config-drift before sending requests when the expected signature is stale", async () => {
			const { engine, fake } = createEngine();
			await expect(
				engine.transcribe({
					audio: new ArrayBuffer(16),
					expectedSignature: "bailian|stale-hash|old-model",
				}),
			).rejects.toMatchObject({ failure: { kind: "config-drift" } });
			expect(fake.request).not.toHaveBeenCalled();
		});
	});

	describe("transcribe execution", () => {
		it("sends only audio through outbound for Bailian and pins workspace host and language", async () => {
			const { engine, fake } = createEngine(
				registry([bailian]),
				() => "",
				() => "private-key",
			);
			fake.request.mockResolvedValueOnce({
				status: 200,
				text: JSON.stringify({
					output: {
						sentence: {
							sentence_id: 1,
							sentence_end: true,
							begin_time: 0,
							end_time: 1000,
							text: "hello",
							words: [],
						},
					},
				}),
			});

			const result = await engine.transcribe({ audio: new ArrayBuffer(4) });
			expect(result.cues.map((cue) => cue.text)).toEqual(["hello"]);
			const spec = fake.request.mock.calls[0]?.[0];
			expect(spec?.url).toContain("llm-test-ws.cn-beijing.maas.aliyuncs.com");
			expect(spec?.headers?.Authorization).toBe("Bearer private-key");
			expect(JSON.parse(spec?.body as string).parameters.language_hints).toEqual(["en"]);
			expect(JSON.parse(spec?.body as string).input.messages).toHaveLength(1);
		});

		it("posts a binary multipart body to the OpenAI-compatible endpoint", async () => {
			const { engine, fake } = createEngine(
				registry([openAi]),
				() => "",
				() => "private-key",
			);
			fake.request.mockResolvedValueOnce({
				status: 200,
				text: JSON.stringify({
					text: "Hello world.",
					words: [{ word: "Hello", start: 0, end: 0.5 }],
					segments: [{ text: "Hello world.", start: 0, end: 1 }],
				}),
			});

			const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x80, 0xff]).buffer;
			const result = await engine.transcribe({
				audio: { index: 0, start: 0, end: 2, wav },
			});
			expect(result.cues.map((cue) => cue.text)).toEqual(["Hello world."]);

			const spec = fake.request.mock.calls[0]?.[0];
			expect(spec?.url).toBe("https://api.openai.com/v1/audio/transcriptions");
			expect(spec?.headers?.Authorization).toBe("Bearer private-key");
			expect(spec?.headers?.["Content-Type"]).toMatch(/^multipart\/form-data; boundary=/);
			expect(spec?.body).toBeInstanceOf(ArrayBuffer);
			const bytes = new Uint8Array(spec?.body as ArrayBuffer);
			expect(containsBytes(bytes, [0x52, 0x49, 0x46, 0x46, 0x80, 0xff])).toBe(true);
			const text = new TextDecoder().decode(bytes);
			expect(text).toContain('Content-Disposition: form-data; name="model"');
			expect(text).toContain("whisper-1");
			expect(text).toContain("verbose_json");
			expect(text).toContain('name="file"; filename="chunk.wav"');
			expect((text.match(/name="timestamp_granularities\[\]"/g) ?? []).length).toBe(2);
		});

		it("maps transport failures without leaking response bodies", async () => {
			const { engine, fake } = createEngine(registry([openAi]));
			fake.request.mockRejectedValueOnce(
				new TransportError("unauthorized", { responseText: "private-key" }),
			);

			await expect(engine.transcribe({ audio: new ArrayBuffer(16) })).rejects.toMatchObject({
				failure: { kind: "provider-failure", code: "unauthorized" },
			});
		});

		it("maps TransportError('cancelled') to cancelled and unexpected errors to unknown", async () => {
			const { engine, fake } = createEngine();
			fake.request.mockRejectedValueOnce(new TransportError("cancelled"));
			await expect(engine.transcribe({ audio: new ArrayBuffer(16) })).rejects.toMatchObject({
				failure: { kind: "cancelled" },
			});

			fake.request.mockRejectedValueOnce(new Error("raw-secret-leak"));
			await expect(engine.transcribe({ audio: new ArrayBuffer(16) })).rejects.toMatchObject({
				failure: { kind: "unknown" },
			});
		});

		it("transcribes a chunk, sanitizing dirty cues and extracting words", async () => {
			const event = (
				id: number,
				start: number,
				end: number,
				text: string,
				words: [string, number, number][],
			) =>
				`data:${JSON.stringify({
					output: {
						sentence: {
							sentence_id: id,
							sentence_end: true,
							begin_time: start,
							end_time: end,
							text,
							words: words.map(([w, b, e]) => ({
								text: w,
								begin_time: b,
								end_time: e,
							})),
						},
					},
					usage: { duration: 3 },
				})}\n\n`;

			const { engine, fake } = createEngine();
			fake.request.mockResolvedValueOnce({
				status: 200,
				headers: {},
				text:
					event(1, 0, 1500, "  Hello world.  ", [
						["Hello", 0, 800],
						["world", 800, 1500],
					]) + event(2, 1500, 3000, "Second valid sentence.", [["Second", 1500, 2000]]),
				arrayBuffer: new ArrayBuffer(0),
			});

			const chunk: AudioChunk = {
				index: 0,
				start: 0,
				end: 3,
				wav: new ArrayBuffer(32),
			};

			const result = await engine.transcribe({ audio: chunk });
			expect(result.cues).toEqual([
				{
					id: "chunk-0-cue-0",
					start: 0,
					end: 1.5,
					text: "Hello world.",
					needsReview: true,
				},
				{
					id: "chunk-0-cue-1",
					start: 1.5,
					end: 3,
					text: "Second valid sentence.",
					needsReview: true,
				},
			]);
			expect(result.words).toEqual([
				{ start: 0, end: 0.8, text: "Hello" },
				{ start: 0.8, end: 1.5, text: "world" },
				{ start: 1.5, end: 2, text: "Second" },
			]);
			expect(result.duration).toBe(3);
			expect(result.signature).toMatch(/^bailian\|[a-f0-9]{64}\|fun-asr-flash-2026-06-15$/);
		});

		it("respects cancellation via AbortSignal", async () => {
			const controller = new AbortController();
			controller.abort();

			const { engine } = createEngine();
			await expect(
				engine.transcribe({
					audio: new ArrayBuffer(16),
					signal: controller.signal,
				}),
			).rejects.toMatchObject({ failure: { kind: "cancelled" } });
		});
	});
});
