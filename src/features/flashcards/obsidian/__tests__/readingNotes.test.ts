import { expect, it, vi } from "vite-plus/test";
import { createReadingNotes } from "../readingNotes";
import type { App } from "obsidian";

it("creates only on save, avoids collisions and quotes untrusted note markup", async () => {
	const create = vi.fn(async (path: string) => ({ path }));
	const notes = createReadingNotes({
		vault: {
			getAllFolders: () => [{ path: "Review" }],
			getAbstractFileByPath: (path: string) => (path === "Review/Trip.md" ? {} : null),
			create,
		},
	} as unknown as App);
	expect(create).not.toHaveBeenCalled();
	await expect(
		notes.save("Review", {
			title: "Trip",
			level: "B1",
			topic: "Travel",
			wordCount: 100,
			sentences: [{ en: "We went to ![[home]].", zh: "回家。", paragraph: true }],
			targets: [],
		}),
	).resolves.toBe("Review/Trip 2.md");
	expect(create).toHaveBeenCalledTimes(1);
	expect(create.mock.calls[0]!.join(" ")).not.toContain("![[home]]");
});
