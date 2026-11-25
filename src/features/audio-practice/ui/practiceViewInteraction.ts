import type { SubtitleCue } from "../../../core/media/subtitles";
import type { AudioPracticeRuntime } from "../domain/audioPracticeRuntime";
import {
	AUDIO_PLAYBACK_RATES,
	type AudioPracticeProgress,
	type AudioPracticeSnapshot,
} from "../domain/types";

const EDITABLE_SELECTOR = "input,textarea,select,[contenteditable=true]";
const CONTROL_SELECTOR = "button,[role=button],a[href]";

/** How close to a sentence or media boundary still counts as finished (seconds). */
const END_EPSILON_SECONDS = 0.25;

/**
 * Cue rows are buttons so they can receive roving focus, but they keep acting
 * like the practice surface: Space, arrows, and the letter shortcuts stay with
 * the panel there. Every other control keeps its own native key handling.
 */
export const CUE_ROW_ATTRIBUTE = "data-cue-row";

export function blocksPracticeShortcut(target: Element | null): boolean {
	if (!target?.closest) return false;
	if (target.closest(EDITABLE_SELECTOR)) return true;
	const control = target.closest(CONTROL_SELECTOR);
	return Boolean(control && !control.hasAttribute(CUE_ROW_ATTRIBUTE));
}

export interface PracticeViewSnapshot extends Omit<
	AudioPracticeSnapshot,
	"currentTime" | "progress"
> {
	readonly progress: Readonly<
		Record<string, Pick<AudioPracticeProgress, "offset" | "difficultCueIds">>
	>;
}

export interface PracticeCompletion {
	/** 1-based index of the sentence the practice stopped on. */
	readonly reached: number;
	readonly total: number;
	readonly marked: number;
}

export interface PracticeViewInteractionSnapshot {
	readonly view: PracticeViewSnapshot;
	readonly completion: PracticeCompletion | null;
	readonly elapsedMs: number;
	readonly canPracticeDifficult: boolean;
}

export type PracticeViewInteractionRuntime = Pick<
	AudioPracticeRuntime,
	| "getSnapshot"
	| "subscribe"
	| "togglePlayback"
	| "previous"
	| "next"
	| "pause"
	| "bindMedia"
	| "repeat"
	| "toggleDifficult"
	| "reveal"
	| "seekTo"
	| "setPlaybackRate"
	| "selectCue"
	| "setDifficultOnly"
>;

export interface PracticeViewInteractionOptions {
	readonly runtime: PracticeViewInteractionRuntime;
	readonly getContainer?: () => HTMLElement | null;
	readonly containerRef?: { readonly current: HTMLElement | null };
	readonly now?: () => number;
}

function sameVisibleProgress(
	previous: PracticeViewSnapshot["progress"],
	next: PracticeViewSnapshot["progress"],
): boolean {
	if (previous === next) return true;
	const materialIds = Object.keys(previous);
	return (
		materialIds.length === Object.keys(next).length &&
		materialIds.every(
			(id) =>
				Object.prototype.hasOwnProperty.call(next, id) &&
				previous[id]!.offset === next[id]!.offset &&
				previous[id]!.difficultCueIds === next[id]!.difficultCueIds,
		)
	);
}

function sameView(previous: AudioPracticeSnapshot, next: AudioPracticeSnapshot): boolean {
	const keys = Object.keys(next) as (keyof AudioPracticeSnapshot)[];
	return (
		keys.every(
			(key) =>
				key === "currentTime" || key === "progress" || Object.is(previous[key], next[key]),
		) && sameVisibleProgress(previous.progress, next.progress)
	);
}

function toPracticeViewSnapshot(snapshot: AudioPracticeSnapshot): PracticeViewSnapshot {
	const { currentTime: _currentTime, ...view } = snapshot;
	return view;
}

function computePracticeCompletion(input: {
	readonly cues: readonly SubtitleCue[];
	readonly currentCueId: string | null;
	readonly currentTime: number;
	readonly duration: number | null;
	readonly offset: number;
	readonly marked: number;
}): PracticeCompletion | null {
	const { cues, currentCueId, currentTime, duration, offset, marked } = input;
	const last = cues[cues.length - 1];
	const threshold = last
		? Math.min(last.end + offset, duration ?? Number.POSITIVE_INFINITY) - END_EPSILON_SECONDS
		: null;
	if (threshold === null || !(currentTime >= threshold)) return null;
	const index = currentCueId ? cues.findIndex((cue) => cue.id === currentCueId) : -1;
	return {
		reached: index >= 0 ? index + 1 : cues.length,
		total: cues.length,
		marked,
	};
}

function sameCompletion(a: PracticeCompletion | null, b: PracticeCompletion | null): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return a.reached === b.reached && a.total === b.total && a.marked === b.marked;
}

function deriveVisiblePracticeState(raw: AudioPracticeSnapshot) {
	const marks = raw.currentMaterialId
		? (raw.progress[raw.currentMaterialId]?.difficultCueIds ?? [])
		: [];
	const markedIds = new Set(marks);
	const visibleCues = raw.difficultOnly
		? raw.cues.filter((cue) => markedIds.has(cue.id))
		: raw.cues;
	const offset = raw.currentMaterialId ? (raw.progress[raw.currentMaterialId]?.offset ?? 0) : 0;
	const firstVisibleCue = visibleCues[0];
	const firstMarkedCue = markedIds.size
		? raw.cues.find((cue) => markedIds.has(cue.id))
		: undefined;
	return {
		visibleCues,
		offset,
		markedCount: marks.length,
		canPracticeDifficult: !raw.difficultOnly && firstMarkedCue !== undefined,
		firstVisibleCue,
		firstMarkedCue,
	};
}

/**
 * Encapsulates view snapshot throttling, completion derivation, playing-time
 * tracking, DOM keyboard shortcuts, visibility listeners, and cue scroll
 * tracking for the audio practice view.
 */
export class PracticeViewInteraction {
	private readonly listeners = new Set<() => void>();
	private readonly unsubscribeRuntime: () => void;
	private readonly now: () => number;
	private mediaCleanup: (() => void) | null = null;
	private disposed = false;

	private clockTotal = 0;
	private clockRunningSince: number | null = null;
	private lastMaterialId: string | null;
	private lastDifficultOnly: boolean;
	private lastRawSnapshot: AudioPracticeSnapshot;
	private viewSnapshot: PracticeViewSnapshot;
	private completion: PracticeCompletion | null;
	private elapsedMs: number;
	private canPracticeDifficult: boolean;
	private snapshot: PracticeViewInteractionSnapshot;

	constructor(private readonly options: PracticeViewInteractionOptions) {
		this.now = options.now ?? (() => Date.now());
		const initial = options.runtime.getSnapshot();
		this.lastMaterialId = initial.currentMaterialId;
		this.lastDifficultOnly = initial.difficultOnly;
		this.lastRawSnapshot = initial;
		this.setClockPlaying(initial.playing);
		this.viewSnapshot = toPracticeViewSnapshot(initial);

		const derived = this.derivePracticeState(initial);
		this.canPracticeDifficult = derived.canPracticeDifficult;
		this.completion = derived.completion;
		this.elapsedMs = this.completion ? this.readClockElapsedMs() : 0;
		this.snapshot = this.freezeSnapshot();

		this.unsubscribeRuntime = options.runtime.subscribe(this.syncFromRuntime);
	}

	getSnapshot = (): PracticeViewInteractionSnapshot => this.snapshot;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	private setClockPlaying(playing: boolean): void {
		if (playing === (this.clockRunningSince !== null)) return;
		const stamp = this.now();
		if (playing) {
			this.clockRunningSince = stamp;
			return;
		}
		if (this.clockRunningSince !== null) {
			this.clockTotal += Math.max(0, stamp - this.clockRunningSince);
			this.clockRunningSince = null;
		}
	}

	private readClockElapsedMs(): number {
		if (this.clockRunningSince === null) return this.clockTotal;
		return this.clockTotal + Math.max(0, this.now() - this.clockRunningSince);
	}

	private resetSessionState(): void {
		this.clockTotal = 0;
		this.clockRunningSince = null;
		this.completion = null;
		this.elapsedMs = 0;
	}

	private derivePracticeState(raw: AudioPracticeSnapshot) {
		const visible = deriveVisiblePracticeState(raw);
		return {
			canPracticeDifficult: visible.canPracticeDifficult,
			completion: computePracticeCompletion({
				cues: visible.visibleCues,
				currentCueId: raw.currentCueId,
				currentTime: raw.currentTime,
				duration: raw.duration,
				offset: visible.offset,
				marked: visible.markedCount,
			}),
		};
	}

	private freezeSnapshot(): PracticeViewInteractionSnapshot {
		return Object.freeze({
			view: this.viewSnapshot,
			completion: this.completion,
			elapsedMs: this.elapsedMs,
			canPracticeDifficult: this.canPracticeDifficult,
		});
	}

	private syncFromRuntime = (): void => {
		if (this.disposed) return;
		const nextRaw = this.options.runtime.getSnapshot();
		if (
			nextRaw.currentMaterialId !== this.lastMaterialId ||
			nextRaw.difficultOnly !== this.lastDifficultOnly
		) {
			this.resetSessionState();
			this.lastMaterialId = nextRaw.currentMaterialId;
			this.lastDifficultOnly = nextRaw.difficultOnly;
		}
		this.setClockPlaying(nextRaw.playing);

		const viewChanged =
			nextRaw !== this.lastRawSnapshot && !sameView(this.lastRawSnapshot, nextRaw);
		if (viewChanged) {
			this.viewSnapshot = toPracticeViewSnapshot(nextRaw);
		}
		this.lastRawSnapshot = nextRaw;

		const derived = this.derivePracticeState(nextRaw);
		if (derived.completion === null) {
			this.completion = null;
			this.elapsedMs = 0;
		} else if (this.completion === null) {
			this.completion = derived.completion;
			this.elapsedMs = this.readClockElapsedMs();
		} else if (!sameCompletion(this.completion, derived.completion)) {
			this.completion = derived.completion;
		}

		const completionChanged =
			!sameCompletion(this.snapshot.completion, this.completion) ||
			this.snapshot.elapsedMs !== this.elapsedMs;
		const canPracticeDifficultChanged =
			derived.canPracticeDifficult !== this.canPracticeDifficult;
		this.canPracticeDifficult = derived.canPracticeDifficult;

		if (!viewChanged && !completionChanged && !canPracticeDifficultChanged) return;
		this.snapshot = this.freezeSnapshot();
		for (const listener of this.listeners) listener();
	};

	private restartSession(action: () => void): void {
		if (this.disposed) return;
		this.resetSessionState();
		action();
		if (this.options.runtime.getSnapshot().playing) {
			this.setClockPlaying(true);
		}
		this.syncFromRuntime();
	}

	replay = (): void => {
		this.restartSession(() => {
			const { firstVisibleCue } = deriveVisiblePracticeState(
				this.options.runtime.getSnapshot(),
			);
			if (firstVisibleCue) {
				this.options.runtime.selectCue(firstVisibleCue.id, true);
			}
		});
	};

	practiceDifficult = (): void => {
		this.restartSession(() => {
			const { firstMarkedCue } = deriveVisiblePracticeState(
				this.options.runtime.getSnapshot(),
			);
			this.options.runtime.setDifficultOnly(true);
			if (firstMarkedCue) {
				this.options.runtime.selectCue(firstMarkedCue.id, true);
			}
		});
	};

	handleKeyDown = (event: React.KeyboardEvent | KeyboardEvent): void => {
		if (this.disposed) return;
		const target = event.target as HTMLElement | null;
		if (
			event.defaultPrevented ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			(event as KeyboardEvent).isComposing ||
			("nativeEvent" in event && event.nativeEvent.isComposing) ||
			blocksPracticeShortcut(target)
		) {
			return;
		}

		const key = event.key;
		if (
			(event.shiftKey && (key === "ArrowLeft" || key === "ArrowRight")) ||
			key === "j" ||
			key === "J" ||
			key === "l" ||
			key === "L"
		) {
			const snapshot = this.options.runtime.getSnapshot();
			event.preventDefault();
			const delta = key === "ArrowLeft" || key === "j" || key === "J" ? -3 : 3;
			const duration = snapshot.duration ?? Number.POSITIVE_INFINITY;
			const targetTime = Math.max(0, Math.min(duration, snapshot.currentTime + delta));
			this.options.runtime.seekTo(targetTime);
			return;
		}

		if (key === "[" || key === "]") {
			const snapshot = this.options.runtime.getSnapshot();
			event.preventDefault();
			const currentIndex = AUDIO_PLAYBACK_RATES.indexOf(snapshot.playbackRate);
			if (currentIndex >= 0) {
				const nextIndex =
					key === "["
						? Math.max(0, currentIndex - 1)
						: Math.min(AUDIO_PLAYBACK_RATES.length - 1, currentIndex + 1);
				this.options.runtime.setPlaybackRate(AUDIO_PLAYBACK_RATES[nextIndex]!);
			}
			return;
		}

		if (key === " ") {
			event.preventDefault();
			this.options.runtime.togglePlayback();
		} else if (key === "ArrowLeft" || key === "ArrowUp") {
			event.preventDefault();
			this.options.runtime.previous();
		} else if (key === "ArrowRight" || key === "ArrowDown") {
			event.preventDefault();
			this.options.runtime.next();
		} else if (key === "r" || key === "R") {
			event.preventDefault();
			this.options.runtime.repeat();
		} else if (key === "s" || key === "S" || key === "d" || key === "D") {
			const cueId = this.options.runtime.getSnapshot().currentCueId;
			if (cueId) {
				event.preventDefault();
				this.options.runtime.toggleDifficult(cueId);
			}
		} else if (key === "h" || key === "H") {
			const snapshot = this.options.runtime.getSnapshot();
			if (snapshot.blind && snapshot.currentCueId) {
				event.preventDefault();
				this.options.runtime.reveal();
			}
		}
	};

	bindMedia = (element: HTMLAudioElement | null): (() => void) => {
		if (this.mediaCleanup) {
			this.mediaCleanup();
			this.mediaCleanup = null;
		}
		if (!element || this.disposed) return () => {};

		const releaseMedia = this.options.runtime.bindMedia(element);
		const handleVisibilityChange = () => {
			if (element.ownerDocument.hidden) {
				this.options.runtime.pause();
			}
		};

		element.ownerDocument.addEventListener("visibilitychange", handleVisibilityChange);

		const cleanup = () => {
			element.ownerDocument.removeEventListener("visibilitychange", handleVisibilityChange);
			releaseMedia();
		};

		this.mediaCleanup = cleanup;
		return cleanup;
	};

	syncCueScroll = (cueId: string | null, container?: HTMLElement | null): void => {
		if (this.disposed || !cueId) return;
		const targetContainer =
			container ?? this.options.containerRef?.current ?? this.options.getContainer?.();
		if (!targetContainer) return;

		const active = targetContainer.querySelector<HTMLElement>('[data-current-cue="true"]');
		if (!active) return;

		const reduceMotion =
			active.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)")
				.matches ?? false;

		active.scrollIntoView({
			block: "nearest",
			behavior: reduceMotion ? "auto" : "smooth",
		});
	};

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.unsubscribeRuntime();
		if (this.mediaCleanup) {
			this.mediaCleanup();
			this.mediaCleanup = null;
		}
		this.listeners.clear();
	}
}
