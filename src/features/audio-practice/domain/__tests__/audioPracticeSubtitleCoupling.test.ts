import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { AudioPracticeRuntime } from "../audioPracticeRuntime";
import { emptyAudioPracticeData } from "../repository";
import { SubtitleDraftEngine, type SubtitleTranscriptionEngine } from "../subtitleDraftEngine";
import type {
	AudioChunk,
	GenerationDraft,
	GenerationDraftStore,
	PrepareAudio,
} from "../transcriptionTypes";
import type {
	AudioFileChange,
	AudioPracticeData,
	AudioPracticeFiles,
	AudioPracticeRepository,
} from "../types";

function createAudioBytes(fill: number, length = 128): ArrayBuffer {
	const view = new Uint8Array(length);
	view.fill(fill);
	return view.buffer;
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<T>((done, fail) => {
		resolve = done;
		reject = fail;
	});
	return { promise, resolve, reject };
}

function createCoupledHarness(
	options: { transcribeImpl?: SubtitleTranscriptionEngine["transcribe"] } = {},
) {
	let savedData: AudioPracticeData = emptyAudioPracticeData();
	let externalSync = () => {};
	let emitFileChange = (_change: AudioFileChange) => {};

	const textFiles = new Map<string, string>();
	const binaryFiles = new Map<string, { bytes: ArrayBuffer; mtime: number }>([
		["lesson.mp3", { bytes: createAudioBytes(1), mtime: 100 }],
	]);
	const savedDrafts = new Map<string, GenerationDraft>();

	const repository: AudioPracticeRepository = {
		load: () => savedData,
		save: vi.fn(async (next: AudioPracticeData) => {
			savedData = next;
		}),
		subscribeExternal: (listener) => {
			externalSync = listener;
			return () => {};
		},
	};

	const files: AudioPracticeFiles = {
		exists: (path) => binaryFiles.has(path) || textFiles.has(path),
		stat: (path) => {
			const entry = binaryFiles.get(path);
			if (entry) return { size: entry.bytes.byteLength, mtime: entry.mtime };
			const text = textFiles.get(path);
			if (text !== undefined) return { size: text.length, mtime: 100 };
			return null;
		},
		mediaUrl: (path) => `app://vault/${path}`,
		readText: async (path) => {
			const text = textFiles.get(path);
			if (text === undefined) throw new Error(`Missing text: ${path}`);
			return text;
		},
		readBinary: async (path) => {
			const entry = binaryFiles.get(path);
			if (!entry) throw new Error(`Missing binary: ${path}`);
			return entry.bytes;
		},
		writeSubtitle: async (audioPath, contents) => {
			const srtPath = audioPath.replace(/\.mp3$/i, ".srt");
			textFiles.set(srtPath, contents);
			return srtPath;
		},
		subscribe: (listener) => {
			emitFileChange = listener;
			return () => {};
		},
	};

	const drafts: GenerationDraftStore = {
		load: async (key) => savedDrafts.get(key) ?? null,
		save: async (draft) => {
			savedDrafts.set(draft.taskKey, structuredClone(draft));
		},
		remove: async (key) => {
			savedDrafts.delete(key);
		},
	};

	const prepare: PrepareAudio = async () => ({
		duration: 10,
		chunks: [{ index: 0, start: 0, end: 10, wav: createAudioBytes(2) }],
	});

	const defaultTranscribe: SubtitleTranscriptionEngine["transcribe"] = async ({ audio }) => {
		void (audio as AudioChunk);
		return {
			cues: [
				{ id: "cue-1", text: "Hello world.", start: 1, end: 2, needsReview: true },
				{ id: "cue-2", text: "Nice to meet you.", start: 3, end: 5, needsReview: true },
			],
			words: [
				{ text: "hello", start: 1, end: 1.4 },
				{ text: "world", start: 1.5, end: 2 },
				{ text: "nice", start: 3, end: 3.4 },
				{ text: "to", start: 3.5, end: 3.8 },
				{ text: "meet", start: 3.9, end: 4.4 },
				{ text: "you", start: 4.5, end: 5 },
			],
			duration: 5,
			signature: "sig-test",
		};
	};

	const transcription: SubtitleTranscriptionEngine = {
		getSignature: async () => "sig-test",
		transcribe: options.transcribeImpl ?? defaultTranscribe,
	};

	const runtime = new AudioPracticeRuntime({ repository, files });
	const engine = new SubtitleDraftEngine({
		prepare,
		transcription,
		drafts,
		source: files,
		commitSubtitles: (id, cues, timings) => runtime.saveSubtitles(id, cues, timings),
	});
	const detach = runtime.attachObserver(engine.asMaterialObserver());

	return {
		runtime,
		engine,
		savedDrafts,
		textFiles,
		updateAudioFile(path: string, bytes: ArrayBuffer, mtime: number) {
			binaryFiles.set(path, { bytes, mtime });
			emitFileChange({ kind: "change", path });
		},
		syncExternal(next: AudioPracticeData) {
			savedData = next;
			externalSync();
		},
		dispose() {
			detach();
			engine.dispose();
			runtime.dispose();
		},
	};
}

const cleanups: Array<() => void> = [];
function track<T extends { dispose: () => void }>(harness: T): T {
	cleanups.push(() => harness.dispose());
	return harness;
}

afterEach(() => {
	while (cleanups.length) cleanups.pop()?.();
});

describe("AudioPracticeRuntime and SubtitleDraftEngine coupling", () => {
	it("handles re-entrant commitSubtitles -> bindSubtitle -> onMaterialSelected without corrupting state", async () => {
		const h = track(createCoupledHarness());
		await h.runtime.addMaterial({
			title: "Lesson",
			audioPath: "lesson.mp3",
			originalText: "Hello world.\nNice to meet you.",
		});
		const material = h.runtime.getSnapshot().currentMaterial!;

		expect(await h.engine.generateForMaterial(material)).toBe(true);
		expect(h.engine.getSnapshot().status).toBe("review");
		expect(h.engine.isSourceValidated()).toBe(true);

		h.engine.act({ type: "confirm-all-cues" });
		const committed = await h.engine.commitForMaterial(h.runtime.getSnapshot().currentMaterial);
		expect(committed).toBe(true);

		const snap = h.runtime.getSnapshot();
		expect(snap.currentMaterial?.subtitlePath).toBe("lesson.srt");
		expect(snap.cues.map((cue) => cue.text)).toEqual(["Hello world.", "Nice to meet you."]);
		expect(Object.keys(snap.currentMaterial?.wordTimings ?? {})).toHaveLength(2);
		expect(h.textFiles.get("lesson.srt")).toContain("Hello world.");

		await h.engine.discard(material.id);
		expect(h.engine.getSnapshot()).toMatchObject({ status: "idle", taskKey: null });
		expect(h.savedDrafts.size).toBe(0);
	});

	it("blocks material edits while SubtitleDraftEngine is generating and allows edits afterward", async () => {
		const gate = deferred<Awaited<ReturnType<SubtitleTranscriptionEngine["transcribe"]>>>();
		const h = track(createCoupledHarness({ transcribeImpl: () => gate.promise }));
		await h.runtime.addMaterial({
			title: "Lesson",
			audioPath: "lesson.mp3",
		});
		const material = h.runtime.getSnapshot().currentMaterial!;

		const generating = h.engine.generateForMaterial(material);
		await vi.waitFor(() => expect(h.engine.isGenerating(material.id)).toBe(true));

		const patch = {
			title: "Renamed",
			audioPath: material.audioPath,
			subtitlePath: material.subtitlePath,
			originalText: material.originalText,
		};
		await expect(h.runtime.editMaterial(material.id, patch, material)).rejects.toMatchObject({
			failure: { kind: "busy" },
		});
		expect(h.runtime.getSnapshot().currentMaterial?.title).toBe("Lesson");

		gate.resolve({
			cues: [{ id: "cue-1", text: "Hello", start: 0, end: 1, needsReview: true }],
			words: [],
			duration: 1,
			signature: "sig-test",
		});
		await generating;

		await h.runtime.editMaterial(material.id, patch, material);
		expect(h.runtime.getSnapshot().currentMaterial?.title).toBe("Renamed");
	});

	it("cancels and discards the draft when removing a material during generation", async () => {
		const gate = deferred<Awaited<ReturnType<SubtitleTranscriptionEngine["transcribe"]>>>();
		const h = track(
			createCoupledHarness({
				transcribeImpl: ({ signal }) => {
					signal?.addEventListener(
						"abort",
						() => gate.reject(new DOMException("Aborted", "AbortError")),
						{ once: true },
					);
					return gate.promise;
				},
			}),
		);
		await h.runtime.addMaterial({
			title: "Lesson",
			audioPath: "lesson.mp3",
		});
		const material = h.runtime.getSnapshot().currentMaterial!;

		const generating = h.engine.generateForMaterial(material);
		await vi.waitFor(() => expect(h.engine.isGenerating(material.id)).toBe(true));

		await h.runtime.removeMaterial(material.id);
		await generating;

		expect(h.runtime.getSnapshot().materials).toEqual([]);
		expect(h.engine.getSnapshot()).toMatchObject({ status: "idle", taskKey: null });
		expect(h.savedDrafts.size).toBe(0);
	});

	it("invalidates review validation on vault audio change and external repository sync", async () => {
		const h = track(createCoupledHarness());
		await h.runtime.addMaterial({
			title: "Lesson",
			audioPath: "lesson.mp3",
			originalText: "Hello world.",
		});
		const material = h.runtime.getSnapshot().currentMaterial!;

		expect(await h.engine.generateForMaterial(material)).toBe(true);
		expect(h.engine.isSourceValidated()).toBe(true);

		h.updateAudioFile("lesson.mp3", createAudioBytes(9, 256), 200);
		expect(h.engine.isSourceValidated()).toBe(false);
		expect(await h.engine.commitForMaterial(h.runtime.getSnapshot().currentMaterial)).toBe(
			false,
		);
		expect(h.engine.getSnapshot().failure).toMatchObject({ kind: "source-changed" });

		// Re-generate on the updated file, then simulate external sync changing originalText
		expect(await h.engine.generateForMaterial(material, { force: true })).toBe(true);
		expect(h.engine.isSourceValidated()).toBe(true);

		const current = h.runtime.getSnapshot();
		h.syncExternal({
			schemaVersion: 1,
			materials: [{ ...material, originalText: "Synced reference text." }],
			currentMaterialId: material.id,
			progress: current.progress,
			playbackRate: current.playbackRate,
			mode: current.mode,
			blind: current.blind,
			difficultOnly: current.difficultOnly,
		});
		expect(h.engine.isSourceValidated()).toBe(false);
	});
});
