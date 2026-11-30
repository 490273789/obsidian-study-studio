import { describe, expect, it } from "vite-plus/test";
import { MediaFailureError, type MediaFailure } from "../../failures";
import { buildMultipartBody } from "../multipart";
import { parseOpenAiCompatibleResponse } from "../openAiCompatibleProvider";
import {
	openAiCompatibleAudioUrl,
	transcriptionConfigFingerprint,
	validateTranscriptionConfig,
} from "../transcriptionConfig";
import type { OpenAiCompatibleTranscriptionConfig } from "../../transcriptionTypes";

const config: OpenAiCompatibleTranscriptionConfig = {
	provider: "openai-compatible",
	baseUrl: "https://api.example.test/v1",
	secretId: "secret",
	model: "whisper-1",
};

function contains(bytes: Uint8Array, needle: readonly number[]): boolean {
	for (let start = 0; start <= bytes.length - needle.length; start++) {
		if (needle.every((value, offset) => bytes[start + offset] === value)) return true;
	}
	return false;
}

function failureOf(run: () => unknown): MediaFailure {
	try {
		run();
	} catch (error) {
		if (error instanceof MediaFailureError) return error.failure;
		throw error;
	}
	throw new Error("Expected an audio failure");
}

describe("OpenAI-compatible transcription", () => {
	it("reads top-level words and segment cues", () => {
		const transcript = parseOpenAiCompatibleResponse(
			JSON.stringify({
				text: "Hello world.",
				words: [
					{ word: "Hello", start: 0, end: 0.5 },
					{ word: " world.", start: 0.5, end: 1 },
				],
				segments: [{ id: 0, text: " Hello world.", start: 0, end: 1 }],
			}),
		);
		expect(transcript.cues).toMatchObject([
			{ text: "Hello world.", start: 0, end: 1, needsReview: true },
		]);
		expect(transcript.words).toHaveLength(2);
	});

	it("flattens word timestamps nested inside segments", () => {
		const transcript = parseOpenAiCompatibleResponse(
			JSON.stringify({
				segments: [
					{
						id: 0,
						text: "Hello world.",
						start: 0,
						end: 1,
						words: [
							{ word: "Hello", start: 0, end: 0.4 },
							{ word: "world.", start: 0.5, end: 1 },
						],
					},
				],
			}),
		);
		expect(transcript.words.map((word) => word.text)).toEqual(["Hello", "world."]);
	});

	it("builds cues from word timestamps when the service omits segments", () => {
		const transcript = parseOpenAiCompatibleResponse(
			JSON.stringify({
				text: "Hello world. Next one",
				words: [
					{ word: "Hello", start: 0, end: 0.4 },
					{ word: "world.", start: 0.4, end: 0.9 },
					{ word: "Next", start: 1.1, end: 1.4 },
					{ word: "one", start: 1.4, end: 1.8 },
				],
			}),
		);
		expect(transcript.cues.map((cue) => cue.text)).toEqual(["Hello world.", "Next one"]);
	});

	it("rejects responses without any timing instead of inventing subtitles", () => {
		expect(
			failureOf(() => parseOpenAiCompatibleResponse(JSON.stringify({ text: "Hello" }))),
		).toMatchObject({
			kind: "provider-failure",
			code: "invalid-response",
			reason: "missing-word-timestamps",
		});
	});

	it("never exposes raw malformed response fragments", () => {
		expect(
			failureOf(() => parseOpenAiCompatibleResponse('{"private-key":"sensitive" broken')),
		).toMatchObject({
			kind: "provider-failure",
			code: "invalid-response",
			reason: "invalid-payload",
		});
	});

	it("keeps multipart framing intact around the audio bytes", () => {
		const body = buildMultipartBody(
			[{ name: "model", value: "whisper-1" }],
			{
				name: "file",
				filename: "a.wav",
				contentType: "audio/wav",
				bytes: new Uint8Array([0x80, 0xff, 0x00]).buffer,
			},
			"B",
		);
		const text = new TextDecoder().decode(body);
		expect(text).toContain('--B\r\nContent-Disposition: form-data; name="model"');
		expect(text.endsWith("--B--\r\n")).toBe(true);
		expect(contains(new Uint8Array(body), [0x80, 0xff, 0x00])).toBe(true);
	});
});

describe("transcription configuration", () => {
	it("builds the endpoint from an API base URL with or without a path", () => {
		expect(openAiCompatibleAudioUrl("https://api.openai.com/v1")).toBe(
			"https://api.openai.com/v1/audio/transcriptions",
		);
		expect(openAiCompatibleAudioUrl("http://127.0.0.1:8080/v1/")).toBe(
			"http://127.0.0.1:8080/v1/audio/transcriptions",
		);
	});

	it("allows https and loopback http but rejects other plaintext endpoints", () => {
		expect(() => validateTranscriptionConfig(config)).not.toThrow();
		expect(() =>
			validateTranscriptionConfig({
				...config,
				baseUrl: "http://127.0.0.1:8080/v1",
			}),
		).not.toThrow();
		expect(() =>
			validateTranscriptionConfig({ ...config, baseUrl: "http://api.example.test/v1" }),
		).toThrow();
	});

	it("rejects incomplete or malformed configurations", () => {
		expect(
			failureOf(() => validateTranscriptionConfig({ ...config, model: " " })),
		).toMatchObject({ kind: "config-invalid", field: "model" });
		expect(
			failureOf(() => validateTranscriptionConfig({ ...config, secretId: "" })),
		).toMatchObject({ kind: "config-invalid", field: "secret" });
		expect(
			failureOf(() => validateTranscriptionConfig({ ...config, baseUrl: "not-a-url" })),
		).toMatchObject({ kind: "config-invalid", field: "base-url" });
	});

	it("changes the fingerprint when the provider or model changes", async () => {
		expect(await transcriptionConfigFingerprint(config)).not.toBe(
			await transcriptionConfigFingerprint({ ...config, model: "gpt-4o-transcribe" }),
		);
		expect(await transcriptionConfigFingerprint(config)).not.toContain("secret");
	});
});
