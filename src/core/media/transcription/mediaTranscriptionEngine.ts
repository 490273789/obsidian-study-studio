import type { OutboundPort, OutboundRequest } from "../../net/types";
import { TransportError } from "../../net/types";
import { mediaFailure, MediaFailureError, toProviderFailure } from "../failures";
import { selectedEngine } from "../../ai/configuration";
import type { AiSettings, AsrEngineConfig } from "../../ai/types";
import { buildBailianRequest, parseBailianResponse } from "./bailianProvider";
import {
	buildOpenAiCompatibleRequest,
	parseOpenAiCompatibleResponse,
} from "./openAiCompatibleProvider";
import { transcriptionConfigFingerprint, validateTranscriptionConfig } from "./transcriptionConfig";
import type {
	AudioChunk,
	BailianTranscriptionConfig,
	DraftCue,
	OpenAiCompatibleTranscriptionConfig,
	TimedWord,
	Transcript,
	TranscriptionConfig,
} from "../transcriptionTypes";

const TRANSCRIPTION_REQUEST_LABEL = "media-transcription";
const TRANSCRIPTION_TIMEOUT_MS = 120_000;
const TRANSCRIPTION_MAX_BYTES = 8 * 1024 * 1024;

interface TranscriptionProviderCodec<TConfig extends TranscriptionConfig = TranscriptionConfig> {
	buildRequest(
		chunk: AudioChunk,
		config: TConfig,
		secret: string,
	): Pick<OutboundRequest, "url" | "method" | "headers" | "body">;
	parseResponse(text: string): Transcript;
}

const PROVIDER_CODECS: {
	readonly [K in TranscriptionConfig["provider"]]: TranscriptionProviderCodec<
		Extract<TranscriptionConfig, { provider: K }>
	>;
} = {
	bailian: {
		buildRequest: (chunk: AudioChunk, config: BailianTranscriptionConfig, secret: string) =>
			buildBailianRequest(chunk, config, secret),
		parseResponse: parseBailianResponse,
	},
	"openai-compatible": {
		buildRequest: (
			chunk: AudioChunk,
			config: OpenAiCompatibleTranscriptionConfig,
			secret: string,
		) => buildOpenAiCompatibleRequest(chunk, config, secret),
		parseResponse: parseOpenAiCompatibleResponse,
	},
};

export interface MediaTranscriptionEngineDeps {
	/** The committed AI engine registry; ASR engines are selected from it. */
	readonly readRegistry: () => AiSettings;
	/** The use-site selection; an empty id means the default ASR engine. */
	readonly resolveEngineId: () => string;
	readonly outbound: Pick<OutboundPort, "request" | "readSecret">;
}

export interface TranscribeMediaInput {
	readonly audio: ArrayBuffer | AudioChunk;
	/** Explicit ASR engine override; omitted uses this engine instance's selection. */
	readonly engineId?: string;
	readonly expectedSignature?: string;
	readonly signal?: AbortSignal;
}

export interface MediaTranscriptionResult {
	readonly cues: readonly DraftCue[];
	readonly words: readonly TimedWord[];
	readonly duration: number;
	readonly signature: string;
}

function isAudioChunk(audio: ArrayBuffer | AudioChunk): audio is AudioChunk {
	return typeof audio === "object" && audio !== null && "wav" in audio && "index" in audio;
}

/**
 * Filters out invalid cues: rejects nulls, non-finite bounds, negative start times,
 * zero/inverted intervals (end <= start), and empty or whitespace-only text.
 */
function sanitizeTranscriptCues(cues: readonly DraftCue[], chunkIndex: number): DraftCue[] {
	let index = 0;
	return cues.flatMap((cue) => {
		const trimmed = cue.text.trim();
		if (
			cue.start !== null &&
			cue.end !== null &&
			Number.isFinite(cue.start) &&
			Number.isFinite(cue.end) &&
			cue.start >= 0 &&
			cue.end > cue.start &&
			trimmed.length > 0
		) {
			const sanitized: DraftCue = {
				id: `chunk-${chunkIndex}-cue-${index++}`,
				start: cue.start,
				end: cue.end,
				text: trimmed,
				needsReview: cue.needsReview ?? false,
			};
			return [sanitized];
		}
		return [];
	});
}

/**
 * Deep core module managing speech recognition execution, secret resolution,
 * configuration drift detection, and cue timestamp hygiene (ADR-0012). Engine
 * identity comes from the shared AI engine registry (ADR-0016); both listening
 * practice and video shadowing execute the same ASR engine kind.
 */
export class MediaTranscriptionEngine {
	constructor(private readonly deps: MediaTranscriptionEngineDeps) {}

	private resolveConfig(engineIdOverride?: string): TranscriptionConfig {
		const selection = (
			engineIdOverride === undefined ? this.deps.resolveEngineId() : engineIdOverride
		).trim();
		const engine = selectedEngine(this.deps.readRegistry(), "asr", selection);
		if (!engine || engine.kind !== "asr")
			throw mediaFailure({ kind: "config-invalid", field: "engine" });
		return this.configFor(engine);
	}

	private configFor(engine: AsrEngineConfig): TranscriptionConfig {
		if (engine.provider === "bailian") {
			const workspaceId = engine.workspaceSecretId
				? (this.deps.outbound.readSecret(engine.workspaceSecretId) ?? "")
				: engine.workspaceId;
			return {
				provider: "bailian",
				workspaceId,
				secretId: engine.secretId,
				model: engine.model,
			};
		}
		return {
			provider: "openai-compatible",
			baseUrl: engine.baseUrl,
			secretId: engine.secretId,
			model: engine.model,
		};
	}

	/** Pure computation of deterministic configuration fingerprint. */
	async getSignature(engineId?: string): Promise<string> {
		const config = this.resolveConfig(engineId);
		return transcriptionConfigFingerprint(config);
	}

	/** Preflight settings and SecretStorage credentials without media I/O. */
	private async prepare(
		options: {
			engineId?: string;
			expectedSignature?: string;
			signal?: AbortSignal;
		} = {},
	): Promise<{ signature: string; config: TranscriptionConfig; secret: string }> {
		if (options.signal?.aborted) throw mediaFailure({ kind: "cancelled" });

		const config = this.resolveConfig(options.engineId);
		validateTranscriptionConfig(config);

		const secret = this.deps.outbound.readSecret(config.secretId);
		if (!secret || !secret.trim()) {
			throw mediaFailure({ kind: "config-invalid", field: "secret" });
		}

		const signature = await transcriptionConfigFingerprint(config);
		if (options.signal?.aborted) throw mediaFailure({ kind: "cancelled" });

		if (options.expectedSignature && signature !== options.expectedSignature) {
			throw mediaFailure({ kind: "config-drift" });
		}

		return { signature, config, secret };
	}

	/** Authority transcription execution. */
	async transcribe(input: TranscribeMediaInput): Promise<MediaTranscriptionResult> {
		if (input.signal?.aborted) throw mediaFailure({ kind: "cancelled" });

		const { signature, config, secret } = await this.prepare({
			engineId: input.engineId,
			expectedSignature: input.expectedSignature,
			signal: input.signal,
		});

		try {
			const chunkInput = isAudioChunk(input.audio);
			// A raw buffer already contains one segment prepared by the caller.
			const chunk: AudioChunk = chunkInput
				? input.audio
				: { index: 0, start: 0, end: 0, wav: input.audio };
			const signal = input.signal ?? new AbortController().signal;
			const codec = PROVIDER_CODECS[config.provider] as TranscriptionProviderCodec;
			const request: OutboundRequest = {
				label: TRANSCRIPTION_REQUEST_LABEL,
				...codec.buildRequest(chunk, config, secret),
				signal,
				timeoutMs: TRANSCRIPTION_TIMEOUT_MS,
				maxBytes: TRANSCRIPTION_MAX_BYTES,
			};
			const response = await this.deps.outbound.request(request);
			const transcript = codec.parseResponse(response.text);
			const cues = sanitizeTranscriptCues(transcript.cues, chunk.index);
			const words = [...transcript.words].sort((a, b) => a.start - b.start);
			const duration = chunkInput
				? chunk.end > chunk.start
					? chunk.end - chunk.start
					: 0
				: words.length > 0
					? words[words.length - 1]!.end
					: 0;
			return { cues, words, duration, signature };
		} catch (error) {
			if (error instanceof MediaFailureError) throw error;
			if (
				input.signal?.aborted ||
				(error instanceof TransportError && error.code === "cancelled")
			) {
				throw mediaFailure({ kind: "cancelled" });
			}
			throw mediaFailure(toProviderFailure(error));
		}
	}
}
