import { describe, expect, it, vi } from "vite-plus/test";
import type { AudioPracticeSnapshot } from "../../domain/types";
import {
	PracticeViewInteraction,
	type PracticeViewInteractionRuntime,
} from "../practiceViewInteraction";

const DEFAULT_CUES = [
	{ id: "cue-1", text: "First", start: 0, end: 2 },
	{ id: "cue-2", text: "Second", start: 2, end: 5 },
];

function createStubSnapshot(overrides: Partial<AudioPracticeSnapshot> = {}): AudioPracticeSnapshot {
	const materialId =
		overrides.currentMaterialId === undefined ? "mat-1" : overrides.currentMaterialId;
	const currentMaterial =
		overrides.currentMaterial !== undefined
			? overrides.currentMaterial
			: materialId
				? {
						id: materialId,
						title: "Audio",
						audioPath: "audio.mp3",
						subtitlePath: "audio.srt",
						originalText: "",
					}
				: null;
	return {
		schemaVersion: 1,
		materials: currentMaterial ? [currentMaterial] : [],
		currentMaterialId: materialId,
		currentMaterial,
		cues: DEFAULT_CUES,
		currentCueId: "cue-1",
		playing: false,
		pauseReason: null,
		currentTime: 0,
		duration: 5,
		mode: "sentence",
		playbackRate: 1,
		blind: false,
		revealed: false,
		difficultOnly: false,
		loading: false,
		failure: null,
		invalidatedMarks: 0,
		materialOperation: {
			id: 0,
			kind: null,
			materialId: null,
			status: "idle",
			failure: null,
		},
		progress: materialId
			? {
					[materialId]: {
						cueId: "cue-1",
						time: 0,
						offset: 0,
						difficultCueIds: [],
					},
				}
			: {},
		...overrides,
	};
}

function createStubRuntime(initial: Partial<AudioPracticeSnapshot> = {}) {
	let snapshot = createStubSnapshot(initial);
	const listeners = new Set<() => void>();
	const runtime: PracticeViewInteractionRuntime = {
		getSnapshot: () => snapshot,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		togglePlayback: vi.fn(),
		previous: vi.fn(),
		next: vi.fn(),
		pause: vi.fn(),
		bindMedia: vi.fn(() => () => {}),
		repeat: vi.fn(),
		toggleDifficult: vi.fn(),
		reveal: vi.fn(),
		seekTo: vi.fn(),
		setPlaybackRate: vi.fn(),
		selectCue: vi.fn(),
		setDifficultOnly: vi.fn(),
	};
	const emit = (patch: Partial<AudioPracticeSnapshot>) => {
		snapshot = { ...snapshot, ...patch };
		for (const listener of listeners) listener();
	};
	return { runtime, emit, listeners };
}

function keyEvent(
	key: string,
	overrides: Partial<{
		shiftKey: boolean;
		altKey: boolean;
		ctrlKey: boolean;
		metaKey: boolean;
		defaultPrevented: boolean;
		target: unknown;
	}> = {},
) {
	const preventDefault = vi.fn();
	const event = {
		key,
		shiftKey: false,
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		defaultPrevented: false,
		target: { closest: () => null },
		preventDefault,
		...overrides,
	} as unknown as KeyboardEvent;
	return { event, preventDefault };
}

describe("PracticeViewInteraction", () => {
	it("dispatches space, left and right arrow keys to runtime", () => {
		const { runtime } = createStubRuntime();
		const interaction = new PracticeViewInteraction({ runtime });

		const space = keyEvent(" ");
		interaction.handleKeyDown(space.event);
		expect(space.preventDefault).toHaveBeenCalled();
		expect(runtime.togglePlayback).toHaveBeenCalledTimes(1);

		interaction.handleKeyDown(keyEvent("ArrowLeft").event);
		expect(runtime.previous).toHaveBeenCalledTimes(1);

		interaction.handleKeyDown(keyEvent("ArrowRight").event);
		expect(runtime.next).toHaveBeenCalledTimes(1);

		interaction.handleKeyDown(keyEvent("ArrowUp").event);
		expect(runtime.previous).toHaveBeenCalledTimes(2);

		interaction.handleKeyDown(keyEvent("ArrowDown").event);
		expect(runtime.next).toHaveBeenCalledTimes(2);
		interaction.dispose();
	});

	it("dispatches repeat, difficult toggle and reveal shortcuts", () => {
		const { runtime } = createStubRuntime({ currentCueId: "cue-1", blind: true });
		const interaction = new PracticeViewInteraction({ runtime });

		interaction.handleKeyDown(keyEvent("r").event);
		expect(runtime.repeat).toHaveBeenCalledTimes(1);

		interaction.handleKeyDown(keyEvent("S").event);
		expect(runtime.toggleDifficult).toHaveBeenCalledWith("cue-1");

		interaction.handleKeyDown(keyEvent("h").event);
		expect(runtime.reveal).toHaveBeenCalledTimes(1);
		interaction.dispose();
	});

	it("dispatches shift+arrow and j/l for seeking, and [ / ] for speed rate adjustments", () => {
		const { runtime } = createStubRuntime({
			currentTime: 10,
			duration: 60,
			playbackRate: 1,
		});
		const interaction = new PracticeViewInteraction({ runtime });

		interaction.handleKeyDown(keyEvent("ArrowLeft", { shiftKey: true }).event);
		expect(runtime.seekTo).toHaveBeenCalledWith(7);

		interaction.handleKeyDown(keyEvent("l").event);
		expect(runtime.seekTo).toHaveBeenCalledWith(13);

		interaction.handleKeyDown(keyEvent("[").event);
		expect(runtime.setPlaybackRate).toHaveBeenCalledWith(0.75);

		interaction.handleKeyDown(keyEvent("]").event);
		expect(runtime.setPlaybackRate).toHaveBeenCalledWith(1.25);
		interaction.dispose();
	});

	it("ignores keyboard events from inputs or with modifier keys", () => {
		const { runtime } = createStubRuntime();
		const interaction = new PracticeViewInteraction({ runtime });

		interaction.handleKeyDown(
			keyEvent(" ", {
				target: { closest: (sel: string) => (sel.includes("input") ? {} : null) },
			}).event,
		);
		expect(runtime.togglePlayback).not.toHaveBeenCalled();

		interaction.handleKeyDown(keyEvent(" ", { altKey: true }).event);
		expect(runtime.togglePlayback).not.toHaveBeenCalled();
		interaction.dispose();
	});

	it("leaves activation keys to focused controls but keeps them on cue rows", () => {
		const { runtime } = createStubRuntime();
		const interaction = new PracticeViewInteraction({ runtime });

		const target = (attributes: Record<string, string>) => {
			const element = {
				closest(selector: string) {
					if (selector.includes("[contenteditable")) return null;
					return selector.includes("button") ? element : null;
				},
				hasAttribute(name: string) {
					return name in attributes;
				},
			};
			return element as unknown as Element;
		};

		interaction.handleKeyDown(keyEvent(" ", { target: target({}) }).event);
		expect(runtime.togglePlayback).not.toHaveBeenCalled();

		interaction.handleKeyDown(
			keyEvent(" ", { target: target({ "data-cue-row": "true" }) }).event,
		);
		expect(runtime.togglePlayback).toHaveBeenCalledTimes(1);
		interaction.dispose();
	});

	it("binds media and pauses on ownerDocument visibilitychange", () => {
		const releaseMedia = vi.fn();
		const { runtime } = createStubRuntime();
		vi.mocked(runtime.bindMedia).mockReturnValue(releaseMedia);
		const interaction = new PracticeViewInteraction({ runtime });

		const listeners: Record<string, () => void> = {};
		const doc = {
			hidden: false,
			addEventListener: (event: string, fn: () => void) => {
				listeners[event] = fn;
			},
			removeEventListener: (event: string) => {
				delete listeners[event];
			},
		};
		const audio = { ownerDocument: doc } as unknown as HTMLAudioElement;

		const unbind = interaction.bindMedia(audio);
		expect(runtime.bindMedia).toHaveBeenCalledWith(audio);

		doc.hidden = true;
		listeners.visibilitychange?.();
		expect(runtime.pause).toHaveBeenCalledTimes(1);

		unbind();
		expect(releaseMedia).toHaveBeenCalledTimes(1);

		listeners.visibilitychange?.();
		expect(runtime.pause).toHaveBeenCalledTimes(1);
		interaction.dispose();
	});

	it("throttles playback clock ticks and checkpoint saves from view subscribers", () => {
		const { runtime, emit } = createStubRuntime();
		const interaction = new PracticeViewInteraction({ runtime });
		const listener = vi.fn();
		interaction.subscribe(listener);

		const initial = interaction.getSnapshot();
		expect(initial.completion).toBeNull();

		// Frequent playback ticks and persisted position checkpoints must not notify view.
		emit({ currentTime: 1.5 });
		emit({
			currentTime: 2.0,
			progress: {
				"mat-1": {
					...runtime.getSnapshot().progress["mat-1"]!,
					time: 2.0,
				},
			},
		});
		expect(listener).not.toHaveBeenCalled();
		expect(interaction.getSnapshot()).toBe(initial);
		expect(interaction.getSnapshot().view).toBe(initial.view);

		// Visible changes (cue or offset) still notify and produce a fresh view snapshot.
		emit({ currentCueId: "cue-2" });
		expect(listener).toHaveBeenCalledTimes(1);
		expect(interaction.getSnapshot().view.currentCueId).toBe("cue-2");
		interaction.dispose();
	});

	it("derives completion across sentence boundaries, offsets, missing cues, and empty subtitles", () => {
		const { runtime, emit } = createStubRuntime({
			currentCueId: "cue-1",
			currentTime: 1,
			duration: 5,
		});
		const interaction = new PracticeViewInteraction({ runtime });
		expect(interaction.getSnapshot().completion).toBeNull();

		emit({
			currentCueId: "cue-2",
			currentTime: 5,
			progress: {
				"mat-1": {
					cueId: "cue-2",
					time: 5,
					offset: 0,
					difficultCueIds: ["cue-1", "cue-2"],
				},
			},
		});
		expect(interaction.getSnapshot().completion).toEqual({
			reached: 2,
			total: 2,
			marked: 2,
		});
		interaction.dispose();

		// Applies subtitle offset when duration is null.
		const offsetStub = createStubRuntime({
			currentCueId: "cue-2",
			duration: null,
			currentTime: 4.6,
			progress: {
				"mat-1": { cueId: "cue-2", time: 0, offset: 0.5, difficultCueIds: [] },
			},
		});
		const offsetInteraction = new PracticeViewInteraction({ runtime: offsetStub.runtime });
		expect(offsetInteraction.getSnapshot().completion).toBeNull();
		offsetStub.emit({ currentTime: 5.3 });
		expect(offsetInteraction.getSnapshot().completion).not.toBeNull();
		offsetInteraction.dispose();

		// Missing currentCueId at end reports reached = total.
		const missingStub = createStubRuntime({
			currentCueId: null,
			currentTime: 5,
			duration: 5,
		});
		const missingInteraction = new PracticeViewInteraction({ runtime: missingStub.runtime });
		expect(missingInteraction.getSnapshot().completion?.reached).toBe(2);
		missingInteraction.dispose();

		// Empty cues never complete.
		const emptyStub = createStubRuntime({
			cues: [],
			currentCueId: null,
			currentTime: 0,
			duration: 0,
		});
		const emptyInteraction = new PracticeViewInteraction({ runtime: emptyStub.runtime });
		expect(emptyInteraction.getSnapshot().completion).toBeNull();
		emptyInteraction.dispose();
	});

	it("accumulates playing time only and resets on material switch, replay, and difficult-only switch", () => {
		let now = 1_000;
		const { runtime, emit } = createStubRuntime({
			currentCueId: "cue-1",
			duration: 5,
			progress: {
				"mat-1": { cueId: "cue-1", time: 0, offset: 0, difficultCueIds: ["cue-2"] },
			},
		});
		const interaction = new PracticeViewInteraction({ runtime, now: () => now });
		expect(interaction.getSnapshot().canPracticeDifficult).toBe(true);

		// Accumulate playing time, ignore repeated playing=true and paused intervals.
		emit({ playing: true });
		emit({ playing: true });
		now = 4_000;
		emit({ playing: false });
		now = 9_000;
		emit({ playing: true });
		now = 11_000;
		emit({ currentCueId: "cue-2", currentTime: 5, playing: false });
		expect(interaction.getSnapshot().elapsedMs).toBe(5_000);

		// Replaying resets the clock and selects the first visible cue.
		interaction.replay();
		expect(runtime.selectCue).toHaveBeenCalledWith("cue-1", true);
		emit({ currentCueId: "cue-1", currentTime: 0, playing: true });
		now = 12_500;
		emit({ currentCueId: "cue-2", currentTime: 5, playing: false });
		expect(interaction.getSnapshot().elapsedMs).toBe(1_500);

		// Switching to difficult-only resets the clock and selects the first marked cue.
		interaction.practiceDifficult();
		expect(runtime.setDifficultOnly).toHaveBeenCalledWith(true);
		expect(runtime.selectCue).toHaveBeenCalledWith("cue-2", true);
		emit({ difficultOnly: true, currentCueId: "cue-2", currentTime: 2, playing: true });
		expect(interaction.getSnapshot().completion).toBeNull();
		expect(interaction.getSnapshot().canPracticeDifficult).toBe(false);
		now = 14_500;
		emit({ currentTime: 5, playing: false });
		expect(interaction.getSnapshot().elapsedMs).toBe(2_000);

		// Switching material resets the clock too.
		emit({
			currentMaterialId: "mat-2",
			difficultOnly: false,
			currentCueId: "cue-1",
			currentTime: 0,
			progress: {
				"mat-2": { cueId: "cue-1", time: 0, offset: 0, difficultCueIds: [] },
			},
			playing: true,
		});
		now = 15_500;
		emit({ currentCueId: "cue-2", currentTime: 5, playing: false });
		expect(interaction.getSnapshot().elapsedMs).toBe(1_000);

		interaction.dispose();
	});

	it("clears elapsedMs when switching directly to an already-completed material or replaying a short cue", () => {
		let now = 1_000;
		const { runtime, emit } = createStubRuntime({
			currentCueId: "cue-1",
			duration: 5,
		});
		const interaction = new PracticeViewInteraction({ runtime, now: () => now });

		emit({ playing: true });
		now = 6_000;
		emit({ currentCueId: "cue-2", currentTime: 5, playing: false });
		expect(interaction.getSnapshot().completion).not.toBeNull();
		expect(interaction.getSnapshot().elapsedMs).toBe(5_000);

		// Switching directly to a short material whose currentTime already meets its completion threshold
		// must recompute elapsedMs from the reset clock instead of retaining 5_000ms.
		emit({
			currentMaterialId: "mat-short",
			cues: [{ id: "short-1", start: 0, end: 0.2, text: "Hi" }],
			currentCueId: "short-1",
			currentTime: 0,
			duration: 0.2,
			playing: false,
		});
		expect(interaction.getSnapshot().completion).toEqual({ reached: 1, total: 1, marked: 0 });
		expect(interaction.getSnapshot().elapsedMs).toBe(0);

		// Replaying a <= 0.25s cue after accumulating playing time also resets elapsedMs to 0.
		emit({ playing: true });
		now = 8_000;
		emit({ playing: false });
		interaction.replay();
		expect(interaction.getSnapshot().completion).toEqual({ reached: 1, total: 1, marked: 0 });
		expect(interaction.getSnapshot().elapsedMs).toBe(0);
		interaction.dispose();
	});

	it("releases runtime subscription on dispose", () => {
		const { runtime, listeners } = createStubRuntime();
		const interaction = new PracticeViewInteraction({ runtime });
		expect(listeners.size).toBe(1);
		interaction.dispose();
		expect(listeners.size).toBe(0);
	});
});
