import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Notice } from "obsidian";
import { createFakeWorkbenchHost } from "../../../../core/host/__tests__/fakeWorkbenchHost";
import { DEFAULT_SETTINGS } from "../../../../core/host/settingsSlices";
import type {
	SettingsControlSnapshot,
	SettingsPresentation,
	SettingsRowSnapshot,
} from "../../../../core/settings/presentation";
import type { FlashcardSettings, PronunciationSettings } from "../../../../core/shared/types";
import type { PronunciationRuntime, PronunciationSnapshot } from "../../domain/pronunciation";
import { createFlashcardSettingsSection, FLASHCARD_SECTION_ID } from "../settingsSection";

vi.mock("obsidian", () => ({
	Notice: vi.fn(),
}));

function makePronunciationSnapshot(
	overrides: Partial<PronunciationSnapshot> = {},
): PronunciationSnapshot {
	return {
		revision: 0,
		settings: { ...DEFAULT_SETTINGS.pronunciation, ...overrides.settings },
		management: overrides.management ?? "idle",
		hasLocalEnglishVoice: overrides.hasLocalEnglishVoice ?? false,
		voicesLoaded: overrides.voicesLoaded ?? true,
		speakingText: overrides.speakingText ?? null,
	};
}

function createHarness(
	options: {
		settings?: Partial<FlashcardSettings>;
		hasTagSnapshot?: boolean;
		snapshotTags?: string[];
		pronunciation?: Partial<PronunciationSnapshot>;
		configureResult?: Awaited<ReturnType<PronunciationRuntime["configure"]>>;
	} = {},
) {
	const fake = createFakeWorkbenchHost("flashcards", {
		...DEFAULT_SETTINGS,
		...options.settings,
		fsrsParameters: {
			...DEFAULT_SETTINGS.fsrsParameters,
			...options.settings?.fsrsParameters,
		},
		pronunciation: {
			...DEFAULT_SETTINGS.pronunciation,
			...options.settings?.pronunciation,
		},
		deckStudySettings: options.settings?.deckStudySettings ?? {},
	});
	let currentTags = options.snapshotTags ?? ["#word", "#phrase"];
	let pronunciationSnapshot = makePronunciationSnapshot(options.pronunciation);
	const listeners = new Set<() => void>();
	const configure = vi.fn(
		async (
			patch: Partial<PronunciationSettings>,
		): Promise<Awaited<ReturnType<PronunciationRuntime["configure"]>>> => {
			if (options.configureResult && options.configureResult.status !== "applied") {
				return options.configureResult;
			}
			const nextSettings = { ...pronunciationSnapshot.settings, ...patch };
			pronunciationSnapshot = {
				...pronunciationSnapshot,
				settings: nextSettings,
			};
			return { status: "applied", settings: nextSettings };
		},
	);
	const synchronize = vi.fn().mockResolvedValue({
		kind: "current",
		change: { changedDeckIds: [], removedDeckIds: [], tagsChanged: false },
	});
	const section = createFlashcardSettingsSection({
		host: fake.host,
		tags: {
			hasSnapshot: () => options.hasTagSnapshot ?? true,
			read: () => currentTags,
		},
		continuity: {
			synchronize,
			inspect: () => ({ sources: {}, issues: [], journal: null }),
		},
		pronunciation: {
			getSnapshot: () => pronunciationSnapshot,
			subscribe: (listener) => {
				listeners.add(listener);
				return () => {
					listeners.delete(listener);
				};
			},
			configure,
		},
	});
	return {
		fake,
		section,
		synchronize,
		configure,
		listeners,
		setSnapshotTags: (next: string[]) => {
			currentTags = next;
		},
	};
}

function row(
	presentation: SettingsPresentation,
	groupKey: string,
	rowKey: string,
): SettingsRowSnapshot {
	const found = presentation.snapshot.groups
		.find((group) => group.key === groupKey)
		?.rows.find((candidate) => candidate.key === rowKey);
	if (!found) throw new Error(`Missing row ${groupKey}/${rowKey}`);
	return found;
}

function control(rowSnapshot: SettingsRowSnapshot, key: string): SettingsControlSnapshot {
	const found = rowSnapshot.controls.find((candidate) => candidate.key === key);
	if (!found) throw new Error(`Missing control ${rowSnapshot.key}/${key}`);
	return found;
}

describe("flashcard settings section", () => {
	beforeEach(() => {
		vi.mocked(Notice).mockClear();
	});

	it("builds the complete renderer-neutral settings tree", () => {
		const { section } = createHarness();
		const presentation = section.presentation("en");
		expect(presentation.snapshot.groups.map((group) => group.key)).toEqual([
			"flashcards",
			"study",
			"pronunciation",
			"fsrs",
			"maintenance",
			"help",
		]);
		expect(row(presentation, "help", "usage").description).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ kind: "code", text: expect.stringContaining("??") }),
			]),
		);
	});

	it("dispatches compound tag controls and persists configured tag updates", async () => {
		const { fake, section, synchronize, setSnapshotTags } = createHarness({
			settings: { flashcardTags: ["#word"] },
			snapshotTags: ["#word", "#phrase", "#extra"],
		});
		const presentation = section.presentation("en");
		const configured = row(presentation, "flashcards", "configured-tags");
		const scan = control(row(presentation, "flashcards", "discovered-tags"), "refresh");
		const cleanup = control(row(presentation, "maintenance", "clean-tags"), "control");
		const tags = control(configured, "tags");
		const discovered = control(row(presentation, "flashcards", "discovered-tags"), "tags");
		if (
			scan.kind !== "button" ||
			cleanup.kind !== "button" ||
			tags.kind !== "editableList" ||
			discovered.kind !== "choiceButtons"
		) {
			throw new Error("Unexpected tag controls");
		}
		expect(configured.controls.some((candidate) => candidate.key === "refresh")).toBe(false);
		expect(tags.removeAriaLabel).toBe("Remove deck tag");

		await presentation.invoke({ action: scan.action, value: undefined });
		expect(synchronize).toHaveBeenCalledTimes(1);

		setSnapshotTags(["#updated"]);
		await presentation.invoke({
			action: tags.changeAction,
			value: { index: 0, value: "#updated" },
		});
		expect(fake.host.settings.read().flashcardTags).toEqual(["#updated"]);

		await presentation.invoke({ action: tags.addAction, value: undefined });
		expect(fake.host.settings.read().flashcardTags).toEqual(["#updated", ""]);

		await presentation.invoke({ action: discovered.action, value: "#phrase" });
		expect(fake.host.settings.read().flashcardTags).toEqual(["#updated", "", "#phrase"]);

		const refreshed = section.presentation("en");
		const refreshedTags = control(row(refreshed, "flashcards", "configured-tags"), "tags");
		if (refreshedTags.kind !== "editableList") throw new Error("Expected editableList");
		await refreshed.invoke({ action: refreshedTags.removeAction, value: 1 });
		expect(fake.host.settings.read().flashcardTags).toEqual(["#updated", "#phrase"]);

		setSnapshotTags(["#updated"]);
		await presentation.invoke({ action: cleanup.action, value: undefined });
		expect(fake.host.settings.read().flashcardTags).toEqual(["#updated"]);
		expect(fake.settingsTab.refresh).toHaveBeenCalledWith(FLASHCARD_SECTION_ID);
	});

	it("keeps a collapsed category available as a target and cleans missing members", async () => {
		const { fake, section } = createHarness({
			settings: {
				flashcardTags: ["#word", "#lost"],
				deckCategories: [{ name: "Study", tags: ["#lost"] }],
			},
			snapshotTags: ["#word"],
		});
		const page = section.presentation("en");
		const tags = control(row(page, "flashcards", "configured-tags"), "tags");
		if (tags.kind !== "editableList" || !tags.grouping) throw new Error("Missing categories");
		expect(await page.invoke({ action: tags.grouping.toggle, value: "Study" })).toMatchObject({
			status: "applied",
		});
		expect(fake.updateSettings).not.toHaveBeenCalled();
		await page.invoke({ action: tags.grouping.assign, value: { index: 0, value: "Study" } });
		const latest = section.presentation("en");
		const refreshed = control(row(latest, "flashcards", "configured-tags"), "tags");
		if (refreshed.kind !== "editableList") throw new Error("Missing editor");
		expect(refreshed.grouping?.collapsed).toEqual(["Study"]);
		const cleanup = control(row(latest, "maintenance", "clean-tags"), "control");
		if (cleanup.kind !== "button") throw new Error("Missing cleanup");
		await latest.invoke({ action: cleanup.action, value: undefined });
		expect(fake.host.settings.read().deckCategories).toEqual([
			{ name: "Study", tags: ["#word"] },
		]);
	});

	it("creates, reorders and removes categories without losing tags or scanning notes", async () => {
		const { fake, section, synchronize } = createHarness({
			settings: { flashcardTags: ["#word", "#phrase"] },
		});
		function editor() {
			const page = section.presentation("en");
			const tags = control(row(page, "flashcards", "configured-tags"), "tags");
			if (tags.kind !== "editableList" || !tags.grouping)
				throw new Error("Missing categories");
			return { page, tags, groups: tags.grouping };
		}
		async function edit(key: "add" | "rename" | "assign" | "move" | "remove", value: unknown) {
			const { page, groups } = editor();
			return (await page.invoke({ action: groups[key], value })).status;
		}
		expect(await edit("add", " Reading ")).toBe("applied");
		expect(await edit("add", "reading")).toBe("failed");
		expect(await edit("add", " ")).toBe("failed");
		await edit("add", "Notes");
		await edit("assign", { index: 0, value: "Reading" });
		await edit("assign", { index: 1, value: "Reading" });
		await edit("assign", { index: 0, value: "Notes" });
		await edit("move", { fromIndex: 1, toIndex: 0 });
		await edit("rename", { index: 0, value: "Writing" });
		expect(await edit("assign", { index: 1, value: "Missing" })).toBe("failed");
		const { page, tags } = editor();
		await page.invoke({ action: tags.changeAction, value: { index: 1, value: "#idiom" } });
		expect(fake.host.settings.read().deckCategories).toEqual([
			{ name: "Writing", tags: ["#word"] },
			{ name: "Reading", tags: ["#idiom"] },
		]);
		await edit("remove", 0);
		expect(fake.host.settings.read().flashcardTags).toEqual(["#word", "#idiom"]);
		expect(editor().groups.assignments).toEqual(["", "Reading"]);
		await edit("assign", { index: 1, value: "" });
		expect(fake.host.settings.read().deckCategories).toEqual([{ name: "Reading", tags: [] }]);
		expect(synchronize).not.toHaveBeenCalled();
	});

	it("persists study and FSRS settings within limits and rejects invalid integer counts", async () => {
		const { fake, section } = createHarness();
		const presentation = section.presentation("en");
		const dailyNew = control(row(presentation, "study", "daily-new"), "control");
		const dailyReview = control(row(presentation, "study", "daily-review"), "control");
		const studyOrder = control(row(presentation, "study", "study-order"), "control");
		const retention = control(row(presentation, "fsrs", "retention"), "control");
		const maximumInterval = control(row(presentation, "fsrs", "maximum-interval"), "control");
		if (
			dailyNew.kind !== "integer" ||
			dailyReview.kind !== "integer" ||
			studyOrder.kind !== "select" ||
			retention.kind !== "slider" ||
			maximumInterval.kind !== "integer"
		) {
			throw new Error("Expected study and FSRS controls");
		}
		expect(row(presentation, "study", "scope").name).toBe("");
		expect(dailyNew).toMatchObject({ min: 1, max: 200, step: 1 });
		expect(dailyReview).toMatchObject({ min: 1, max: 500, step: 1 });

		for (const value of ["", "0", "201", "20.5"]) {
			expect(await presentation.invoke({ action: dailyNew.action, value })).toMatchObject({
				status: "failed",
			});
		}
		for (const value of ["0", "501", "100.5"]) {
			expect(await presentation.invoke({ action: dailyReview.action, value })).toMatchObject({
				status: "failed",
			});
		}
		expect(fake.updateSettings).not.toHaveBeenCalled();

		await presentation.invoke({ action: dailyNew.action, value: "20" });
		await presentation.invoke({ action: dailyReview.action, value: "101" });
		await presentation.invoke({ action: studyOrder.action, value: "random" });
		await presentation.invoke({ action: retention.action, value: 0.92 });
		await presentation.invoke({ action: maximumInterval.action, value: "365" });

		expect(fake.host.settings.read()).toMatchObject({
			dailyNewCards: 20,
			dailyReviewCards: 101,
			studyOrder: "random",
			fsrsParameters: {
				requestRetention: 0.92,
				maximumInterval: 365,
			},
		});
	});

	it("distinguishes tag discovery states and deduplicates case/whitespace-insensitively", async () => {
		const notLoaded = createHarness({ hasTagSnapshot: false, snapshotTags: [] });
		const notLoadedChoices = control(
			row(notLoaded.section.presentation("en"), "flashcards", "discovered-tags"),
			"tags",
		);
		if (notLoadedChoices.kind !== "choiceButtons") throw new Error("Expected tag choices");
		expect(notLoadedChoices.emptyText).toContain("Not scanned yet.");

		const noTags = createHarness({ hasTagSnapshot: true, snapshotTags: [] });
		const noTagsChoices = control(
			row(noTags.section.presentation("en"), "flashcards", "discovered-tags"),
			"tags",
		);
		if (noTagsChoices.kind !== "choiceButtons") throw new Error("Expected tag choices");
		expect(noTagsChoices.emptyText).toContain("No tags found.");

		const allAdded = createHarness({
			settings: { flashcardTags: [" #WORD "] },
			hasTagSnapshot: true,
			snapshotTags: ["#word", "#phrase"],
		});
		const partialChoices = control(
			row(allAdded.section.presentation("en"), "flashcards", "discovered-tags"),
			"tags",
		);
		if (partialChoices.kind !== "choiceButtons") throw new Error("Expected tag choices");
		expect(partialChoices.choices).toEqual([{ id: "#phrase", label: "#phrase" }]);

		const allAddedExact = createHarness({
			settings: { flashcardTags: ["#word"] },
			hasTagSnapshot: true,
			snapshotTags: ["#word"],
		});
		const allAddedChoices = control(
			row(allAddedExact.section.presentation("en"), "flashcards", "discovered-tags"),
			"tags",
		);
		if (allAddedChoices.kind !== "choiceButtons") throw new Error("Expected tag choices");
		expect(allAddedChoices.emptyText).toContain("All discovered tags have been added.");
	});

	it("disables tag controls while scanning and ignores disabled invocations", async () => {
		let finishScan!: () => void;
		const { section, synchronize } = createHarness({
			settings: { flashcardTags: ["#word"] },
			snapshotTags: ["#word", "#phrase"],
		});
		synchronize.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finishScan = () =>
						resolve({
							kind: "current",
							change: { changedDeckIds: [], removedDeckIds: [], tagsChanged: false },
						});
				}),
		);

		const initial = section.presentation("en");
		const refreshBtn = control(row(initial, "flashcards", "discovered-tags"), "refresh");
		if (refreshBtn.kind !== "button") throw new Error("Expected refresh button");
		const pending = initial.invoke({ action: refreshBtn.action, value: undefined });

		const busy = section.presentation("en");
		const tags = control(row(busy, "flashcards", "configured-tags"), "tags");
		const scan = control(row(busy, "flashcards", "discovered-tags"), "refresh");
		const cleanup = control(row(busy, "maintenance", "clean-tags"), "control");
		const discovered = control(row(busy, "flashcards", "discovered-tags"), "tags");
		if (
			tags.kind !== "editableList" ||
			scan.kind !== "button" ||
			cleanup.kind !== "button" ||
			discovered.kind !== "choiceButtons"
		) {
			throw new Error("Unexpected tag controls");
		}
		expect(discovered.emptyText).toContain("Scanning tags…");

		for (const [action, value] of [
			[tags.changeAction, { index: 0, value: "#changed" }],
			[tags.addAction, undefined],
			[tags.removeAction, 0],
			[scan.action, undefined],
			[cleanup.action, undefined],
			[discovered.action, "#phrase"],
		] as const) {
			expect(await busy.invoke({ action, value })).toEqual({
				status: "ignored",
				reason: "disabled",
			});
		}
		expect(synchronize).toHaveBeenCalledTimes(1);

		finishScan();
		await pending;
	});

	it("configures local pronunciation controls, disables while busy, and surfaces notices", async () => {
		const { section, configure } = createHarness({
			pronunciation: {
				settings: {
					...DEFAULT_SETTINGS.pronunciation,
					accent: "en-US",
					rate: "slow",
				},
			},
		});
		const presentation = section.presentation("en");
		const pronunciationGroup = presentation.snapshot.groups.find(
			(group) => group.key === "pronunciation",
		);
		expect(pronunciationGroup?.rows.map((item) => item.key)).toEqual([
			"auto-play",
			"accent",
			"rate",
		]);

		const autoPlay = control(row(presentation, "pronunciation", "auto-play"), "control");
		const accent = control(row(presentation, "pronunciation", "accent"), "control");
		const rate = control(row(presentation, "pronunciation", "rate"), "control");
		if (autoPlay.kind !== "toggle" || accent.kind !== "select" || rate.kind !== "select") {
			throw new Error("Expected pronunciation controls");
		}
		await presentation.invoke({ action: autoPlay.action, value: true });
		await presentation.invoke({ action: accent.action, value: "en-GB" });
		await presentation.invoke({ action: rate.action, value: "normal" });
		expect(configure).toHaveBeenNthCalledWith(1, { spellingAutoPlay: true });
		expect(configure).toHaveBeenNthCalledWith(2, { accent: "en-GB" });
		expect(configure).toHaveBeenNthCalledWith(3, { rate: "normal" });

		const busyHarness = createHarness({
			pronunciation: { management: "configuring" },
		});
		const busyPres = busyHarness.section.presentation("en");
		const busyAutoPlay = control(row(busyPres, "pronunciation", "auto-play"), "control");
		if (busyAutoPlay.kind !== "toggle") throw new Error("Expected autoplay toggle");
		expect(await busyPres.invoke({ action: busyAutoPlay.action, value: true })).toEqual({
			status: "ignored",
			reason: "disabled",
		});
		expect(busyHarness.configure).not.toHaveBeenCalled();

		const failedHarness = createHarness({
			configureResult: { status: "busy", operation: "configuring" },
		});
		const failedPres = failedHarness.section.presentation("en");
		const failedAutoPlay = control(row(failedPres, "pronunciation", "auto-play"), "control");
		if (failedAutoPlay.kind !== "toggle") throw new Error("Expected autoplay toggle");
		await failedPres.invoke({ action: failedAutoPlay.action, value: true });
		expect(Notice).toHaveBeenCalledOnce();
	});

	it("collapses configured tags when more than three exist and toggles on action", async () => {
		const tags = ["#t1", "#t2", "#t3", "#t4", "#t5"];
		const { fake, section } = createHarness({ settings: { flashcardTags: tags } });

		const collapsedPres = section.presentation("zh");
		const collapsedRow = row(collapsedPres, "flashcards", "configured-tags");
		expect(collapsedRow.controls.some((c) => c.key === "tags")).toBe(false);
		expect(collapsedRow.description).toContain("5");
		const toggleBtn = control(collapsedRow, "toggle-collapse");
		if (toggleBtn.kind !== "button") throw new Error("Expected toggle-collapse button");
		expect(toggleBtn.label).toContain("5");

		await collapsedPres.invoke({ action: toggleBtn.action, value: undefined });
		expect(fake.settingsTab.refresh).toHaveBeenCalledWith(FLASHCARD_SECTION_ID);

		const expandedPres = section.presentation("zh");
		const expandedRow = row(expandedPres, "flashcards", "configured-tags");
		expect(expandedRow.controls.some((c) => c.key === "tags")).toBe(true);
		const expandedToggle = control(expandedRow, "toggle-collapse");
		if (expandedToggle.kind !== "button") throw new Error("Expected collapse button");
		expect(expandedToggle.label).toBe("收起标签");
	});

	it("subscribes to pronunciation updates only while active", () => {
		const { fake, section, listeners } = createHarness();
		section.activate?.();
		section.activate?.();
		expect(listeners.size).toBe(1);
		for (const listener of listeners) listener();
		expect(fake.settingsTab.refresh).toHaveBeenCalledWith(FLASHCARD_SECTION_ID);
		section.hide?.();
		expect(listeners.size).toBe(0);
	});
});
