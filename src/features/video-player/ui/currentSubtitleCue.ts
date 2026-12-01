import type { ShadowingCueRow } from "../domain/types";

const endIndexes = new WeakMap<readonly ShadowingCueRow[], readonly number[] | null>();

function buildEndIndex(cues: readonly ShadowingCueRow[]): readonly number[] | null {
	const latestEnds: number[] = [];
	let previousStart = -Infinity;
	let latestEnd = -Infinity;
	for (const cue of cues) {
		if (!(cue.start >= previousStart) || Number.isNaN(cue.end)) return null;
		previousStart = cue.start;
		latestEnd = Math.max(latestEnd, cue.end);
		latestEnds.push(latestEnd);
	}
	return latestEnds;
}

/** Return the first matching cue in list order, including overlapping cues. */
export function currentSubtitleCue(
	cues: readonly ShadowingCueRow[],
	time: number,
): ShadowingCueRow | null {
	let latestEnds = endIndexes.get(cues);
	if (latestEnds === undefined) {
		latestEnds = buildEndIndex(cues);
		endIndexes.set(cues, latestEnds);
	}
	if (!latestEnds) return cues.find((cue) => cue.start <= time && time < cue.end) ?? null;

	// The first prefix ending after time identifies the earliest possible match.
	// If its start is still in the future, so are the starts of all later cues.
	let low = 0;
	let high = latestEnds.length;
	while (low < high) {
		const middle = low + Math.floor((high - low) / 2);
		if (time < latestEnds[middle]!) high = middle;
		else low = middle + 1;
	}
	const cue = cues[low];
	return cue && cue.start <= time ? cue : null;
}
