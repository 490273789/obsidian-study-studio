import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { ShadowingWorkspaceSession } from "../shadowingWorkspaceSession";
import {
	emptyShadowDocument,
	type ShadowAudioChunk,
	type ShadowPracticeRecordsPort,
	type ShadowRecorderPort,
	type ShadowSubtitleCheckpoint,
	type ShadowSubtitleCheckpointStore,
	type ShadowSubtitleCue,
	type ShadowSubtitleDocument,
	type ShadowSubtitlePorts,
	type ShadowSubtitleStore,
	type VideoMediaPort,
} from "../types";
import { VideoPlayerRuntime, emptyState } from "../videoPlayerRuntime";

class FakeMedia extends EventTarget implements VideoMediaPort {
	currentTime = 0;
	duration = 100;
	paused = true;
	seeking = false;
	playbackRate = 1;
	src = "";
	play = vi.fn(async () => {
		this.paused = false;
		this.dispatchEvent(new Event("play"));
	});
	pause = vi.fn(() => {
		this.paused = true;
		this.dispatchEvent(new Event("pause"));
	});
	load = () => undefined;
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

async function until(predicate: () => boolean) {
	await vi.waitFor(() => expect(predicate()).toBe(true));
}

function makeCue(
	id: string,
	start: number,
	end: number,
	text: string,
	translation = "",
): ShadowSubtitleCue {
	return {
		id,
		start,
		end,
		text,
		translation,
		revision: 1,
		textEdited: false,
		translationEdited: false,
	};
}

function initialDocument(sourceId = "video"): ShadowSubtitleDocument {
	const document = emptyShadowDocument(sourceId);
	document.revision = 1;
	document.cues = [makeCue("import-0", 0, 1, "Original"), makeCue("import-1", 1, 2, "Second")];
	return document;
}

interface FixtureOptions {
	initial?: ShadowSubtitleDocument | null;
	extraSources?: readonly { id: string; path: string; document?: ShadowSubtitleDocument }[];
	initialCheckpoints?: ShadowSubtitleCheckpoint[];
	subtitles?: Partial<Omit<ShadowSubtitlePorts, "store" | "checkpoints">>;
	reportDetachedFailure?: (error: unknown) => void;
}

function fixture(options: FixtureOptions = {}) {
	const runtime = new VideoPlayerRuntime({
		store: { load: emptyState, save: () => undefined, clear: () => undefined },
		toMediaUrl: (path) => path,
	});
	const sourceList = [
		{ id: "video", path: "/video.mp4", name: "video" },
		...(options.extraSources ?? []).map((item) => ({
			id: item.id,
			path: item.path,
			name: item.id,
		})),
	];
	runtime.addSources(sourceList);
	runtime.bindMedia(new FakeMedia());

	const documents = new Map<string, ShadowSubtitleDocument>();
	const initial = options.initial === undefined ? initialDocument() : options.initial;
	if (initial) documents.set(initial.sourceId, structuredClone(initial));
	for (const extra of options.extraSources ?? []) {
		if (extra.document) documents.set(extra.id, structuredClone(extra.document));
	}

	const writes: ShadowSubtitleDocument[] = [];
	const publications: Array<readonly { id: string; text: string }[]> = [];
	let nextSave: Promise<void> | null = null;
	const store: ShadowSubtitleStore = {
		load: async (id) => structuredClone(documents.get(id) ?? null),
		save: vi.fn(async (document) => {
			const snapshot = structuredClone(document);
			writes.push(snapshot);
			const waiting = nextSave;
			nextSave = null;
			await waiting;
			documents.set(document.sourceId, snapshot);
		}),
	};

	let savedCheckpoints: ShadowSubtitleCheckpoint[] = structuredClone(
		options.initialCheckpoints ?? [],
	);
	const checkpoints: ShadowSubtitleCheckpointStore = {
		load: () => structuredClone(savedCheckpoints),
		save: vi.fn((next) => {
			savedCheckpoints = structuredClone(next);
		}),
	};

	const records: ShadowPracticeRecordsPort = {
		list: async () => [],
		reload: async () => [],
		markDifficult: async () => {
			throw new Error("unused");
		},
		saveTake: async () => {
			throw new Error("unused");
		},
		remove: async () => undefined,
		readTake: async () => new ArrayBuffer(0),
	};
	const recorder: ShadowRecorderPort = {
		start: async () => undefined,
		stop: async () => new Blob(["voice"]),
		cancel: () => undefined,
		play: async () => undefined,
		dispose: () => undefined,
	};

	const enabled = new Set<string>(sourceList.map((item) => item.id));
	const session = new ShadowingWorkspaceSession({
		runtime,
		subtitles: {
			store,
			checkpoints,
			extract: vi.fn(),
			transcribe: vi.fn(),
			sourceSignature: () => "signature",
			serviceSignature: () => "service",
			...options.subtitles,
		},
		records,
		recorder,
		readEnabled: (id) => enabled.has(id),
		writeEnabled: (id, value) => {
			if (value) enabled.add(id);
			else enabled.delete(id);
		},
		...(options.reportDetachedFailure
			? { reportDetachedFailure: options.reportDetachedFailure }
			: {}),
	});
	session.subscribe(() => {
		publications.push(
			session.getSnapshot().cues.map((cue) => ({ id: cue.id, text: cue.text })),
		);
	});

	return {
		session,
		runtime,
		documents,
		writes,
		publications,
		checkpoints,
		savedCheckpoints: () => savedCheckpoints,
		holdNextSave: () => {
			const save = deferred<void>();
			nextSave = save.promise;
			return save;
		},
	};
}

async function openEditor(
	session: ShadowingWorkspaceSession,
	cueId: string,
	patch?: { text?: string; translation?: string },
) {
	await session.act({ type: "choose-cue", cueId, extend: false });
	await session.act({ type: "toggle-cue-editor" });
	if (patch?.text !== undefined) {
		await session.act({ type: "set-cue-field", field: "text", value: patch.text });
	}
	if (patch?.translation !== undefined) {
		await session.act({
			type: "set-cue-field",
			field: "translation",
			value: patch.translation,
		});
	}
}

const sessions: ShadowingWorkspaceSession[] = [];
function track<T extends { session: ShadowingWorkspaceSession }>(ctx: T): T {
	sessions.push(ctx.session);
	return ctx;
}

afterEach(() => {
	while (sessions.length) sessions.pop()?.dispose();
});

describe("ShadowingWorkspaceSession subtitle tasks and editing", () => {
	it("imports multi-line SRT/VTT literally, validates bilingual lines, and matches translation timestamps", async () => {
		const ctx = track(fixture({ initial: emptyShadowDocument("video") }));
		await ctx.session.act({
			type: "import-file",
			file: {
				name: "sub.srt",
				text: async () => "1\n00:00:01,000 --> 00:00:03,000\nHello\n<script>x</script>",
			},
			role: "original",
		});
		await ctx.session.act({ type: "adopt-candidate" });
		expect(ctx.session.getSnapshot().cues[0]).toMatchObject({
			start: 1,
			end: 3,
			text: "Hello\n<script>x</script>",
		});

		await ctx.session.act({
			type: "import-file",
			file: {
				name: "sub.vtt",
				text: async () => "WEBVTT\n\n00:01.000 --> 00:02.000 align:start\nVTT cue",
			},
			role: "original",
		});
		await ctx.session.act({ type: "adopt-candidate" });
		expect(ctx.session.getSnapshot().cues[0]).toMatchObject({
			start: 1,
			end: 2,
			text: "VTT cue",
		});

		await ctx.session.act({
			type: "import-file",
			file: { name: "bad.srt", text: async () => "1\n00:00:03,000 --> 00:00:01,000\nx" },
			role: "original",
		});
		expect(ctx.session.getSnapshot().taskError).toBeTruthy();

		await ctx.session.act({
			type: "import-file",
			file: { name: "bi.srt", text: async () => "1\n00:00:01,000 --> 00:00:02,000\n仅中文" },
			role: "bilingual",
		});
		expect(ctx.session.getSnapshot().taskError).toContain("双语字幕");

		await ctx.session.act({
			type: "import-file",
			file: {
				name: "tr.srt",
				text: async () => "1\n00:00:01,050 --> 00:00:02,050\nMatched translation",
			},
			role: "translation",
		});
		await ctx.session.act({ type: "adopt-candidate" });
		expect(ctx.session.getSnapshot().cues[0]?.translation).toBe("Matched translation");
	});

	it("requires adoption, preserves previous version, protects manual edits from late translation, and clears candidate on restart", async () => {
		let finish!: (text: string) => void;
		const ctx = track(
			fixture({
				initial: emptyShadowDocument("video"),
				subtitles: {
					extract: async () => ({
						audio: new ArrayBuffer(0),
						duration: 10,
						totalDuration: 10,
						sourceSignature: "signature",
					}),
					transcribe: async () => [{ start: 0, end: 1, text: "Hello" }],
					translate: () =>
						new Promise((resolve) => {
							finish = resolve;
						}),
				},
			}),
		);
		await ctx.session.act({ type: "generate" });
		await until(() => ctx.session.getSnapshot().cues.length === 1);
		const cueId = ctx.session.getSnapshot().cues[0]!.id;
		await openEditor(ctx.session, cueId, { text: "Corrected", translation: "人工译文" });
		await ctx.session.act({ type: "save-cue-edit" });
		finish("自动译文");
		await until(() => ctx.session.getSnapshot().status === "complete");
		expect(ctx.session.getSnapshot().cues[0]).toMatchObject({
			text: "Corrected",
			translation: "人工译文",
		});

		await ctx.session.act({
			type: "import-file",
			file: {
				name: "replace.srt",
				text: async () => "1\n00:00:00,000 --> 00:00:01,000\nReplacement",
			},
			role: "original",
		});
		expect(ctx.session.getSnapshot().cues[0]?.text).toBe("Corrected");
		await ctx.session.act({ type: "adopt-candidate" });
		expect(ctx.session.getSnapshot().cues[0]?.text).toBe("Replacement");
		await ctx.session.act({ type: "restore-previous" });
		expect(ctx.session.getSnapshot().cues[0]?.text).toBe("Corrected");

		await ctx.session.act({
			type: "import-file",
			file: {
				name: "cand.srt",
				text: async () => "1\n00:00:00,000 --> 00:00:01,000\nCandidate",
			},
			role: "original",
		});
		const revisionBeforeRestart = ctx.documents.get("video")!.revision;
		await ctx.session.act({ type: "generate" });
		expect(ctx.documents.get("video")).toMatchObject({
			revision: revisionBeforeRestart + 1,
			candidate: [],
		});
	});

	it("uses one extraction slot, deduplicates chunk overlap, and persists continuation", async () => {
		const offsets: number[] = [];
		const ctx = track(
			fixture({
				initial: emptyShadowDocument("video"),
				subtitles: {
					extract: async (_source, offset) => {
						offsets.push(offset);
						return {
							audio: new ArrayBuffer(offset),
							duration: offset === 0 ? 60 : 11,
							totalDuration: 70,
							sourceSignature: "signature",
						};
					},
					transcribe: async (audio) =>
						audio.byteLength === 0
							? [{ start: 59, end: 60, text: "overlap" }]
							: [
									{ start: 0, end: 1, text: "overlap" },
									{ start: 2, end: 3, text: "next" },
								],
				},
			}),
		);
		await ctx.session.act({ type: "generate" });
		await until(() => ctx.session.getSnapshot().status === "complete");
		expect(offsets).toEqual([0, 59]);
		expect(ctx.session.getSnapshot().cues.map((cue) => cue.text)).toEqual(["overlap", "next"]);
		expect(ctx.savedCheckpoints()[0]?.nextOffset).toBe(70);
	});

	it("resumes restored tasks only on explicit request and rejects a changed video", async () => {
		const extract = vi.fn(async () => ({
			audio: new ArrayBuffer(0),
			duration: 11,
			totalDuration: 70,
			sourceSignature: "changed",
		}));
		const ctx = track(
			fixture({
				initial: emptyShadowDocument("video"),
				initialCheckpoints: [
					{
						source: { id: "video", path: "/video.mp4" },
						config: { sourceSignature: "signature", serviceSignature: "service" },
						nextOffset: 59,
						totalDuration: 70,
						status: "running",
						error: null,
					},
				],
				subtitles: { extract, transcribe: vi.fn() },
			}),
		);
		expect(ctx.session.getSnapshot().status).toBe("paused");
		expect(extract).not.toHaveBeenCalled();
		await ctx.session.act({ type: "resume-generation" });
		await until(() => ctx.session.getSnapshot().status === "error");
		expect(ctx.session.getSnapshot().taskError).toContain("变化");
		expect(ctx.savedCheckpoints()[0]?.nextOffset).toBe(59);
	});

	it("discards late transcription results after pause-generation", async () => {
		let finish!: (cues: { start: number; end: number; text: string }[]) => void;
		const ctx = track(
			fixture({
				initial: emptyShadowDocument("video"),
				subtitles: {
					extract: async () => ({
						audio: new ArrayBuffer(0),
						duration: 10,
						totalDuration: 10,
						sourceSignature: "signature",
					}),
					transcribe: () =>
						new Promise((resolve) => {
							finish = resolve;
						}),
				},
			}),
		);
		await ctx.session.act({ type: "generate" });
		await until(() => !!finish);
		await ctx.session.act({ type: "pause-generation" });
		finish([{ start: 0, end: 1, text: "late" }]);
		await until(() => ctx.session.getSnapshot().status === "paused");
		expect(ctx.session.getSnapshot().cues).toEqual([]);
	});

	it("keeps translation failure visible when later cues succeed and treats empty output as retryable", async () => {
		let failFirst = true;
		let returnEmpty = false;
		const ctx = track(
			fixture({
				initial: emptyShadowDocument("video"),
				subtitles: {
					translate: async (text) => {
						if (returnEmpty) return "  ";
						if (text === "First" && failFirst)
							throw new Error("translation unavailable");
						return `译文 ${text}`;
					},
				},
			}),
		);
		await ctx.session.act({
			type: "import-file",
			file: {
				name: "sub.srt",
				text: async () =>
					"1\n00:00:00,000 --> 00:00:01,000\nFirst\n\n2\n00:00:01,000 --> 00:00:02,000\nSecond",
			},
			role: "original",
		});
		await ctx.session.act({ type: "adopt-candidate" });
		await ctx.session.act({ type: "translate-imported" });
		expect(ctx.session.getSnapshot().translationFailed).toBe(true);
		expect(ctx.session.getSnapshot().taskError).toBe("translation unavailable");
		expect(ctx.session.getSnapshot().cues.map((cue) => cue.translation)).toEqual([
			"",
			"译文 Second",
		]);

		returnEmpty = true;
		await ctx.session.act({ type: "retry-translation" });
		expect(ctx.session.getSnapshot().taskError).toContain("空内容");

		returnEmpty = false;
		failFirst = false;
		await ctx.session.act({ type: "retry-translation" });
		expect(ctx.session.getSnapshot().translationFailed).toBe(false);
		expect(ctx.session.getSnapshot().cues[0]?.translation).toBe("译文 First");
	});

	it("resolves source and service signatures from ports on generate and translate-imported", async () => {
		const sourceSignature = vi.fn(async () => "port-src-sig");
		const serviceSignature = vi.fn(async () => "port-svc-sig");
		const ctx = track(
			fixture({
				initial: emptyShadowDocument("video"),
				extraSources: [
					{ id: "other", path: "/other.mp4", document: emptyShadowDocument("other") },
				],
				subtitles: {
					sourceSignature,
					serviceSignature,
					extract: async () => ({
						audio: new ArrayBuffer(0),
						duration: 10,
						totalDuration: 10,
						sourceSignature: "port-src-sig",
					}),
					transcribe: async () => [{ start: 0, end: 1, text: "Hello" }],
					translate: async (text, task) => `${task.config.serviceSignature}:${text}`,
				},
			}),
		);
		await ctx.session.act({ type: "generate" });
		await until(() => ctx.session.getSnapshot().status === "complete");
		expect(sourceSignature).toHaveBeenCalledWith(
			expect.objectContaining({ id: "video", path: "/video.mp4" }),
		);
		expect(serviceSignature).toHaveBeenCalledWith(
			expect.objectContaining({ id: "video", path: "/video.mp4" }),
		);
		expect(ctx.session.getSnapshot().cues[0]?.translation).toBe("port-svc-sig:Hello");

		await ctx.runtime.selectSource("other");
		await ctx.session.act({
			type: "import-file",
			file: { name: "hi.srt", text: async () => "1\n00:00:00,000 --> 00:00:01,000\nHi" },
			role: "original",
		});
		await ctx.session.act({ type: "adopt-candidate" });
		await ctx.session.act({ type: "translate-imported" });
		expect(sourceSignature).toHaveBeenCalledWith(
			expect.objectContaining({ id: "other", path: "/other.mp4" }),
		);
		expect(serviceSignature).toHaveBeenCalledWith(
			expect.objectContaining({ id: "other", path: "/other.mp4" }),
		);
		expect(ctx.session.getSnapshot().cues[0]?.translation).toBe("port-svc-sig:Hi");
	});

	it("reloads an externally replaced subtitle document instead of reusing its cache", async () => {
		const ctx = track(fixture());
		await until(() => ctx.session.getSnapshot().cues.length === 2);
		const external = structuredClone(ctx.documents.get("video")!);
		external.cues[0]!.text = "Synced";
		ctx.documents.set("video", external);
		await ctx.session.act({ type: "reload-subtitles" });
		expect(ctx.session.getSnapshot().cues[0]?.text).toBe("Synced");
	});

	it("never publishes a pending or failed edit, including through a later background translation, and allows retry", async () => {
		const ctx = track(
			fixture({
				subtitles: { translate: async (text) => `后台 ${text}` },
			}),
		);
		await until(() => ctx.session.getSnapshot().cues.length === 2);
		await openEditor(ctx.session, "import-0", { text: "Failed draft" });
		const gate = ctx.holdNextSave();
		const save = ctx.session.act({ type: "save-cue-edit" });
		await until(() => ctx.writes.length === 1);
		expect(ctx.session.getSnapshot().cues[0]?.text).toBe("Original");
		expect(ctx.documents.get("video")?.cues[0]?.text).toBe("Original");

		gate.reject(new Error("disk unavailable"));
		await save;
		expect(ctx.session.getSnapshot().editor).toMatchObject({
			cueId: "import-0",
			text: "Failed draft",
			failure: "disk unavailable",
			canSave: true,
		});

		await ctx.session.act({ type: "translate-imported" });
		expect(ctx.session.getSnapshot().cues[0]).toMatchObject({
			text: "Original",
			translation: "后台 Original",
		});
		expect(ctx.documents.get("video")?.cues[0]?.text).toBe("Original");
		expect(ctx.writes.slice(1).every((doc) => doc.cues[0]?.text === "Original")).toBe(true);
		expect(
			ctx.publications.every((cues) => cues.every((cue) => cue.text !== "Failed draft")),
		).toBe(true);

		// Retry after confirming reload or clearing conflict if background translation changed the cue
		await ctx.session.act({ type: "request-cue-reload" });
		await ctx.session.act({ type: "confirm-cue-reload" });
		await ctx.session.act({ type: "set-cue-field", field: "text", value: "Corrected" });
		await ctx.session.act({ type: "save-cue-edit" });
		expect(ctx.documents.get("video")?.cues[0]?.text).toBe("Corrected");
	});

	it("keeps a failed write's draft intact when no background change happened so retrying saves immediately", async () => {
		const ctx = track(fixture());
		await until(() => ctx.session.getSnapshot().cues.length === 2);
		await openEditor(ctx.session, "import-0", { text: "Corrected", translation: "人工译文" });
		const gate = ctx.holdNextSave();
		const save = ctx.session.act({ type: "save-cue-edit" });
		await until(() => ctx.writes.length === 1);
		gate.reject(new Error("disk unavailable"));
		await save;

		expect(ctx.session.getSnapshot().editor).toMatchObject({
			conflict: false,
			failure: "disk unavailable",
			canSave: true,
		});
		await ctx.session.act({ type: "save-cue-edit" });
		expect(ctx.session.getSnapshot().editor).toBeNull();
		expect(ctx.documents.get("video")?.cues[0]).toMatchObject({
			text: "Corrected",
			translation: "人工译文",
			textEdited: true,
			translationEdited: true,
		});
	});

	it("allows an open cue draft to save after another cue is edited", async () => {
		const ctx = track(fixture());
		await until(() => ctx.session.getSnapshot().cues.length === 2);
		await openEditor(ctx.session, "import-0", { text: "First corrected" });
		await openEditor(ctx.session, "import-1", { translation: "第二句修正" });
		await ctx.session.act({ type: "save-cue-edit" });

		await ctx.session.act({ type: "choose-cue", cueId: "import-0", extend: false });
		expect(ctx.session.getSnapshot().editor?.conflict).toBe(false);
		await ctx.session.act({ type: "save-cue-edit" });
		expect(ctx.documents.get("video")?.cues.map((cue) => [cue.text, cue.translation])).toEqual([
			["First corrected", ""],
			["Second", "第二句修正"],
		]);
	});

	it.each(["adopt", "restore", "reload"] as const)(
		"marks an open draft conflicted after %s even when cue id and content are reused",
		async (replacement) => {
			const initial = initialDocument();
			initial.previous = structuredClone(initial.cues);
			const ctx = track(fixture({ initial }));
			await until(() => ctx.session.getSnapshot().cues.length === 2);
			await openEditor(ctx.session, "import-0", { text: "Stale" });

			if (replacement === "adopt") {
				await ctx.session.act({
					type: "import-file",
					file: {
						name: "same.srt",
						text: async () => "1\n00:00:00,000 --> 00:00:01,000\nOriginal",
					},
					role: "original",
				});
				await ctx.session.act({ type: "adopt-candidate" });
			} else if (replacement === "restore") {
				await ctx.session.act({ type: "restore-previous" });
			} else {
				await ctx.session.act({ type: "reload-subtitles" });
			}

			expect(ctx.session.getSnapshot().editor).toMatchObject({
				conflict: true,
				canSave: false,
			});
			const writeCount = ctx.writes.length;
			await ctx.session.act({ type: "save-cue-edit" });
			expect(ctx.writes).toHaveLength(writeCount);
			expect(ctx.session.getSnapshot().cues[0]?.text).toBe("Original");
		},
	);

	it.each(["unchanged", "changed", "ambiguous"] as const)(
		"scoped reload on deleted cue preserves only an unambiguous, unchanged other cue draft (%s)",
		async (otherCue) => {
			const ctx = track(fixture());
			await until(() => ctx.session.getSnapshot().cues.length === 2);
			await openEditor(ctx.session, "import-1", { text: "Second corrected" });
			await openEditor(ctx.session, "import-0", { text: "First draft" });

			// Put import-0 into failure state so request-cue-reload is available
			const gate = ctx.holdNextSave();
			const failedSave = ctx.session.act({ type: "save-cue-edit" });
			await until(() => ctx.writes.length === 1);
			gate.reject(new Error("disk unavailable"));
			await failedSave;

			const editedOnDisk = ctx.documents.get("video")!;
			editedOnDisk.cues.shift();
			const remaining = editedOnDisk.cues[0]!;
			if (otherCue === "changed") remaining.translation = "外部修改";
			if (otherCue === "ambiguous") editedOnDisk.cues.push({ ...remaining });

			await ctx.session.act({ type: "request-cue-reload" });
			await ctx.session.act({ type: "confirm-cue-reload" });

			expect(ctx.session.getSnapshot().editor?.deleted).toBe(true);
			await ctx.session.act({ type: "choose-cue", cueId: "import-1", extend: false });
			if (otherCue === "unchanged") {
				expect(ctx.session.getSnapshot().editor?.conflict).toBe(false);
				await ctx.session.act({ type: "save-cue-edit" });
				expect(ctx.documents.get("video")?.cues[0]?.text).toBe("Second corrected");
			} else {
				expect(ctx.session.getSnapshot().editor?.conflict).toBe(true);
				await ctx.session.act({ type: "save-cue-edit" });
				expect(ctx.documents.get("video")?.cues[0]?.text).toBe("Second");
			}
		},
	);

	it("marks an open draft conflicted after background translation changes that cue", async () => {
		const translation = deferred<string>();
		const translate = vi.fn(() => translation.promise);
		const ctx = track(fixture({ subtitles: { translate } }));
		await until(() => ctx.session.getSnapshot().cues.length === 2);
		await openEditor(ctx.session, "import-0", { text: "Stale" });

		const translating = ctx.session.act({ type: "translate-imported" });
		await until(() => translate.mock.calls.length === 1);
		translation.resolve("后台译文");
		await translating;

		expect(ctx.session.getSnapshot().editor).toMatchObject({
			conflict: true,
			canSave: false,
		});
		expect(ctx.documents.get("video")?.cues[0]).toMatchObject({
			text: "Original",
			translation: "后台译文",
		});
	});

	it("lets a successful correction win over a translation already in flight", async () => {
		const translation = deferred<string>();
		let returned = false;
		const initial = initialDocument();
		initial.cues = [initial.cues[0]!];
		const translate = vi.fn(async () => {
			const result = await translation.promise;
			returned = true;
			return result;
		});
		const ctx = track(fixture({ initial, subtitles: { translate } }));
		await until(() => ctx.session.getSnapshot().cues.length === 1);
		await openEditor(ctx.session, "import-0", { text: "Corrected", translation: "人工译文" });

		const translating = ctx.session.act({ type: "translate-imported" });
		await until(() => translate.mock.calls.length === 1);
		const gate = ctx.holdNextSave();
		const saving = ctx.session.act({ type: "save-cue-edit" });
		await until(() => ctx.writes.length === 1);
		translation.resolve("过期自动译文");
		await until(() => returned);
		expect(ctx.writes).toHaveLength(1);
		expect(ctx.session.getSnapshot().cues[0]?.text).toBe("Original");
		gate.resolve(undefined);
		await saving;
		await translating;
		expect(ctx.writes).toHaveLength(1);
		expect(ctx.documents.get("video")?.cues[0]).toMatchObject({
			text: "Corrected",
			translation: "人工译文",
		});
	});

	it.each([true, false])(
		"merges another cue's translation after a held edit (save success: %s)",
		async (succeeds) => {
			const translation = deferred<string>();
			let returned = false;
			const initial = initialDocument();
			initial.cues[0]!.translation = "保留人工翻译";
			initial.cues[0]!.translationEdited = true;
			const translate = vi.fn(async () => {
				const result = await translation.promise;
				returned = true;
				return result;
			});
			const ctx = track(fixture({ initial, subtitles: { translate } }));
			await until(() => ctx.session.getSnapshot().cues.length === 2);
			await openEditor(ctx.session, "import-0", { text: "Corrected" });

			const translating = ctx.session.act({ type: "translate-imported" });
			await until(() => translate.mock.calls.length === 1);
			const gate = ctx.holdNextSave();
			const saving = ctx.session.act({ type: "save-cue-edit" });
			await until(() => ctx.writes.length === 1);
			translation.resolve("第二句后台译文");
			await until(() => returned);
			if (succeeds) gate.resolve(undefined);
			else gate.reject(new Error("disk unavailable"));
			await saving;
			await translating;
			expect(
				ctx.documents.get("video")?.cues.map((cue) => [cue.text, cue.translation]),
			).toEqual([
				[succeeds ? "Corrected" : "Original", "保留人工翻译"],
				["Second", "第二句后台译文"],
			]);
			expect(ctx.writes[1]?.cues[0]?.text).toBe(succeeds ? "Corrected" : "Original");
		},
	);

	it.each([true, false])(
		"continues transcription without losing or leaking a held edit (save success: %s)",
		async (succeeds) => {
			const secondChunk = deferred<ShadowAudioChunk>();
			let extracted = 0;
			const extract = vi.fn(async () => {
				extracted++;
				return extracted === 1
					? {
							audio: new ArrayBuffer(0),
							duration: 2,
							totalDuration: 4,
							sourceSignature: "signature",
						}
					: secondChunk.promise;
			});
			let transcribed = 0;
			const transcribe = vi.fn(async () => {
				transcribed++;
				return transcribed === 1
					? [{ start: 0, end: 1, text: "Original" }]
					: [{ start: 1, end: 2, text: "Generated later" }];
			});
			const ctx = track(
				fixture({
					initial: emptyShadowDocument("video"),
					subtitles: { extract, transcribe },
				}),
			);
			await ctx.session.act({ type: "generate" });
			await until(() => extracted === 2 && ctx.session.getSnapshot().cues.length === 1);
			const cueId = ctx.session.getSnapshot().cues[0]!.id;
			await openEditor(ctx.session, cueId, { text: "Corrected" });

			const count = ctx.writes.length;
			const gate = ctx.holdNextSave();
			const saving = ctx.session.act({ type: "save-cue-edit" });
			await until(() => ctx.writes.length === count + 1);
			secondChunk.resolve({
				audio: new ArrayBuffer(0),
				duration: 3,
				totalDuration: 4,
				sourceSignature: "signature",
			});
			await until(() => transcribed === 2);
			expect(ctx.writes).toHaveLength(count + 1);
			if (succeeds) gate.resolve(undefined);
			else gate.reject(new Error("disk unavailable"));
			await saving;
			await until(() => ctx.session.getSnapshot().status === "complete");
			expect(ctx.documents.get("video")?.cues.map((cue) => cue.text)).toEqual([
				succeeds ? "Corrected" : "Original",
				"Generated later",
			]);
		},
	);

	it("keeps an accepted save bound to its original source while switching to and editing another source", async () => {
		const otherDoc = initialDocument("other");
		otherDoc.cues[0]!.text = "Other source";
		const ctx = track(
			fixture({
				extraSources: [{ id: "other", path: "/other.mp4", document: otherDoc }],
			}),
		);
		await until(() => ctx.session.getSnapshot().cues.length === 2);
		await openEditor(ctx.session, "import-0", { text: "Original source corrected" });

		const gate = ctx.holdNextSave();
		const saving = ctx.session.act({ type: "save-cue-edit" });
		await until(() => ctx.writes.length === 1);

		await ctx.runtime.selectSource("other");
		await until(() => ctx.session.getSnapshot().cues[0]?.text === "Other source");
		await openEditor(ctx.session, "import-0", { text: "Other corrected" });
		await ctx.session.act({ type: "save-cue-edit" });
		expect(ctx.documents.get("video")?.cues[0]?.text).toBe("Original");

		gate.resolve(undefined);
		await saving;
		expect(ctx.documents.get("video")?.cues[0]?.text).toBe("Original source corrected");
		expect(ctx.documents.get("other")?.cues[0]?.text).toBe("Other corrected");
	});

	it("resolves a committed save and notifies healthy subscribers when checkpoint and another listener throw", async () => {
		const reportError = vi.fn();
		const ctx = track(fixture({ subtitles: { reportError } }));
		await until(() => ctx.session.getSnapshot().cues.length === 2);
		await openEditor(ctx.session, "import-0", { text: "Committed" });

		const checkpointError = new Error("checkpoint unavailable");
		const listenerError = new Error("listener failed");
		ctx.checkpoints.save = () => {
			throw checkpointError;
		};
		ctx.session.subscribe(() => {
			throw listenerError;
		});
		const healthy = vi.fn();
		ctx.session.subscribe(healthy);

		await ctx.session.act({ type: "save-cue-edit" });
		expect(ctx.documents.get("video")?.cues[0]?.text).toBe("Committed");
		expect(ctx.session.getSnapshot().cues[0]?.text).toBe("Committed");
		expect(healthy).toHaveBeenCalled();
		expect(reportError.mock.calls.map(([error]) => error)).toContain(checkpointError);
		expect(reportError.mock.calls.map(([error]) => error)).toContain(listenerError);
	});

	it("preserves successful saves and other listeners when error reporting also throws", async () => {
		const reportError = vi.fn(() => {
			throw new Error("report failed");
		});
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const ctx = track(fixture({ subtitles: { reportError } }));
		await until(() => ctx.session.getSnapshot().cues.length === 2);
		await openEditor(ctx.session, "import-0", { text: "Committed" });

		ctx.session.subscribe(() => {
			throw new Error("listener failed");
		});
		const healthy = vi.fn();
		ctx.session.subscribe(healthy);
		try {
			await ctx.session.act({ type: "save-cue-edit" });
			expect(ctx.session.getSnapshot().cues[0]?.text).toBe("Committed");
			expect(healthy).toHaveBeenCalled();
			expect(reportError).toHaveBeenCalled();
			expect(consoleError).toHaveBeenCalled();
		} finally {
			consoleError.mockRestore();
		}
	});

	it("notifies detached failure when a cue save hits a version conflict after session disposal", async () => {
		const reportDetachedFailure = vi.fn();
		const initial = initialDocument();
		initial.previous = structuredClone(initial.cues);
		const ctx = track(fixture({ initial, reportDetachedFailure }));
		await until(() => ctx.session.getSnapshot().cues.length === 2);

		await openEditor(ctx.session, "import-0", { text: "Conflicting save" });
		const restoreGate = ctx.holdNextSave();
		const restoring = ctx.session.act({ type: "restore-previous" });
		await until(() => ctx.writes.length === 1);

		const conflictingSave = ctx.session.act({ type: "save-cue-edit" });
		ctx.session.dispose();

		restoreGate.resolve(undefined);
		await restoring;
		await conflictingSave;

		expect(reportDetachedFailure).toHaveBeenCalledOnce();
		expect(reportDetachedFailure.mock.calls[0]![0]).toBeInstanceOf(Error);
		expect((reportDetachedFailure.mock.calls[0]![0] as Error).message).toBe(
			"字幕已变化，请重新打开修正。",
		);
	});
});
