import type { AudioPracticeProgress, AudioPracticeSnapshot } from "../domain/types";

export interface PracticeViewSnapshot extends Omit<
	AudioPracticeSnapshot,
	"currentTime" | "progress"
> {
	readonly progress: Readonly<
		Record<string, Pick<AudioPracticeProgress, "offset" | "difficultCueIds">>
	>;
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

/** Keep the page snapshot stable for clock ticks, including persisted position checkpoints. */
export function createPracticeViewSnapshotReader(readSnapshot: () => AudioPracticeSnapshot) {
	let previous: AudioPracticeSnapshot | undefined;
	let view: PracticeViewSnapshot | undefined;
	return (): PracticeViewSnapshot => {
		const snapshot = readSnapshot();
		if (!view || !previous || (previous !== snapshot && !sameView(previous, snapshot))) {
			const { currentTime: _currentTime, ...page } = snapshot;
			view = page;
		}
		previous = snapshot;
		return view;
	};
}
