import { describe, expect, it } from "vite-plus/test";
import { currentSubtitleCue } from "../currentSubtitleCue";

const cues = [
	{ id: "a", start: 1, end: 4, text: "first" },
	{ id: "b", start: 2, end: 3, text: "nested" },
	{ id: "c", start: 3, end: 6, text: "overlap" },
	{ id: "d", start: 7, end: 8, text: "last" },
];

describe("currentSubtitleCue", () => {
	it("keeps the same cue reference for updates inside the same subtitle", () => {
		expect(currentSubtitleCue(cues, 1)).toBe(cues[0]);
		expect(currentSubtitleCue(cues, 3.9)).toBe(cues[0]);
		expect(currentSubtitleCue(cues, 4)).toBe(cues[2]);
		expect(currentSubtitleCue(cues, 6)).toBeNull();
		expect(currentSubtitleCue(cues, 7)).toBe(cues[3]);
		expect(currentSubtitleCue(cues, 8)).toBeNull();
		expect(currentSubtitleCue(cues, 0)).toBeNull();
	});

	it("preserves list priority for unsorted documents and reads edits from the new array", () => {
		const unsorted = [cues[2]!, cues[0]!];
		expect(currentSubtitleCue(unsorted, 3.5)).toBe(cues[2]);
		const edited = { ...cues[0]!, end: 2, text: "edited" };
		expect(currentSubtitleCue([edited, ...cues.slice(1)], 1.5)).toBe(edited);
		expect(currentSubtitleCue([edited, ...cues.slice(1)], 2)).toBe(cues[1]);
		expect(currentSubtitleCue([], 0)).toBeNull();
	});
});
