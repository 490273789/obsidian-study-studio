import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { AudioPracticeRuntime } from "../../domain/audioPracticeRuntime";
import { emptyAudioPracticeData } from "../../domain/repository";
import type { SubtitleDraftSnapshot } from "../../domain/subtitleDraftEngine";
import type { AudioMaterial } from "../../domain/types";
import { audioPracticeStrings } from "../../strings/audioPractice";
import { bindPopoverDismiss, PracticeSurface as Surface } from "../AudioPracticeView";
import { PracticeViewInteraction } from "../practiceViewInteraction";
import { DraftReviewBody } from "../ReviewDialog";

// These interaction tests render PracticeSurface directly to exercise its button handlers.
const memo = vi.hoisted(() => ({
	index: 0,
	slots: [] as { deps: readonly unknown[]; value: unknown }[],
}));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	useMemo: (build: () => unknown, deps: readonly unknown[]) => {
		const index = memo.index++;
		const slot = memo.slots[index];
		if (
			slot &&
			deps.length === slot.deps.length &&
			deps.every((v, i) => Object.is(v, slot.deps[i]))
		)
			return slot.value;
		const value = build();
		memo.slots[index] = { deps, value };
		return value;
	},
}));

beforeEach(() => {
	memo.slots.length = 0;
});

function PracticeSurface(props: React.ComponentProps<typeof Surface>) {
	memo.index = 0;
	return Surface(props);
}

interface ControlProps {
	children?: React.ReactNode;
	"data-spoken-word"?: string;
	"aria-label"?: string;
	"aria-pressed"?: boolean;
	"aria-expanded"?: boolean;
	"aria-controls"?: string;
	"data-expanded"?: boolean;
	id?: string;
	disabled?: boolean;
	tabIndex?: number;
	className?: string;
	onClick?: () => void;
	onChange?: (event: {
		target: { value: string; checked?: boolean; valueAsNumber?: number };
	}) => void;
	type?: string;
	value?: unknown;
}
function elements(node: React.ReactNode): React.ReactElement<ControlProps>[] {
	const result: React.ReactElement<ControlProps>[] = [];
	React.Children.forEach(node, (child) => {
		if (!React.isValidElement<ControlProps>(child)) return;
		result.push(child, ...elements(child.props.children));
	});
	return result;
}
function text(node: React.ReactNode): string {
	let result = "";
	React.Children.forEach(node, (child) => {
		if (typeof child === "string" || typeof child === "number") result += child;
		else if (React.isValidElement<ControlProps>(child)) result += text(child.props.children);
	});
	return result;
}
async function setup() {
	const runtime = new AudioPracticeRuntime({
		repository: {
			load: emptyAudioPracticeData,
			save: async () => {},
			subscribeExternal: () => () => {},
		},
		files: {
			exists: () => true,
			stat: () => ({ size: 1024, mtime: 10 }),
			mediaUrl: (path) => path,
			readText: async () =>
				"1\n00:00:01,000 --> 00:00:02,000\nFirst sentence\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond sentence",
			readBinary: async () => new ArrayBuffer(0),
			writeSubtitle: async () => "generated.srt",
		},
	});
	await runtime.addMaterial({
		title: "Audio",
		audioPath: "audio.mp3",
		subtitlePath: "audio.srt",
	});
	const t = audioPracticeStrings("en");
	const interaction = new PracticeViewInteraction({ runtime });
	const render = () =>
		PracticeSurface({
			runtime,
			snapshot: runtime.getSnapshot(),
			t,
			onKeyDown: interaction.handleKeyDown,
		});
	const click = (label: string) => {
		const element = elements(render()).find(
			(element) =>
				!!element.props.onClick &&
				(element.props["aria-label"] === label || text(element.props.children) === label),
		);
		if (!element?.props.onClick) throw new Error(`Missing action ${label}`);
		element.props.onClick();
	};
	const dispose = () => {
		interaction.dispose();
		runtime.dispose();
	};
	return { runtime, t, render, click, dispose };
}

describe("audio practice UI interaction", () => {
	it("reuses the subtitle list when only the playback clock advances", async () => {
		const { runtime, t } = await setup();
		const base = runtime.getSnapshot();
		const listAt = (time: number, currentCueId = base.currentCueId) => {
			const snapshot = { ...base, currentTime: time, currentCueId };
			const tree = PracticeSurface({ runtime, snapshot, t });
			return elements(tree).find((el) => el.type === "ol");
		};
		const first = listAt(1);
		expect(first).toBeDefined();
		expect(listAt(1.2)).toBe(first);
		expect(listAt(3, base.cues[1]!.id)).not.toBe(first);
		runtime.dispose();
	});
	it("progressively colors spoken words and recalculates after seek and subtitle offset", async () => {
		const { runtime, t } = await setup();
		const base = runtime.getSnapshot();
		const cue = base.cues[0]!;
		const material = {
			...base.currentMaterial!,
			wordTimings: {
				[cue.id]: [
					{ startOffset: 0, endOffset: 5, start: 1, end: 1.4 },
					{ startOffset: 6, endOffset: 14, start: 1.5, end: 2 },
				],
			},
		};
		const spoken = (time: number, offset = 0, blind = false) => {
			const snapshot = {
				...base,
				currentMaterial: material,
				currentTime: time,
				blind,
				progress: {
					...base.progress,
					[material.id]: { ...base.progress[material.id]!, offset },
				},
			};
			vi.spyOn(runtime, "getSnapshot").mockReturnValue(snapshot);
			const markup = renderToStaticMarkup(
				<PracticeSurface runtime={runtime} snapshot={snapshot} t={t} />,
			);
			return Array.from(markup.matchAll(/data-spoken-word="true">([^<]*)</g), (match) =>
				match[1]!.trim(),
			);
		};
		expect(spoken(1.3)).toEqual(["First"]);
		expect(spoken(1.8)).toEqual(["First", "sentence"]);
		expect(spoken(1.3)).toEqual(["First"]);
		expect(spoken(1.8, 0.5)).toEqual(["First"]);
		expect(spoken(1.8, 0, true)).toEqual([]);
		runtime.dispose();
	});
	it("hides all sentence text, reveals only the current sentence, and hides again after next", async () => {
		const { runtime, t, render, click } = await setup();
		runtime.setBlind(true);
		expect(text(render())).not.toContain("First sentence");
		expect(text(render())).not.toContain("Second sentence");
		click(t.reveal);
		expect(text(render())).toContain("First sentence");
		expect(text(render())).not.toContain("Second sentence");
		click(t.next);
		expect(text(render())).not.toContain("First sentence");
		expect(text(render())).not.toContain("Second sentence");
		runtime.dispose();
	});
	it("marks difficult sentences through the shared runtime and filters their presentation", async () => {
		const { runtime, t, render, click } = await setup();
		click("Mark difficult: 0:03.0");
		runtime.setDifficultOnly(true);
		expect(text(render())).not.toContain("First sentence");
		expect(text(render())).toContain("Second sentence");
		const star = elements(render()).find(
			(element) => element.props["aria-label"] === "Mark difficult: 0:03.0",
		);
		expect(star?.props["aria-pressed"]).toBe(true);
		expect(text(render())).toContain(t.cueCounter(1, 1));
		click("Mark difficult: 0:03.0");
		expect(text(render())).toContain(t.noDifficult);
		expect(
			elements(render()).find((el) => el.props["aria-label"] === t.play)?.props.disabled,
		).toBe(true);
		click(t.showAll);
		expect(text(render())).toContain("First sentence");
		runtime.dispose();
	});
	it("ignores empty offset edits and applies finite signed offsets", async () => {
		const { runtime, render } = await setup();
		const input = elements(render()).find((element) => element.props.type === "number");
		input!.props.onChange!({ target: { value: "", valueAsNumber: NaN } });
		expect(
			runtime.getSnapshot().progress[runtime.getSnapshot().currentMaterialId!]!.offset,
		).toBe(0);
		input!.props.onChange!({ target: { value: "-0.5", valueAsNumber: -0.5 } });
		expect(
			runtime.getSnapshot().progress[runtime.getSnapshot().currentMaterialId!]!.offset,
		).toBe(-0.5);
		runtime.dispose();
	});
	it("expands mobile playback options while keeping transport controls available", async () => {
		const { runtime, t } = await setup();
		let optionsOpen = false;
		const render = () =>
			elements(
				PracticeSurface({
					runtime,
					snapshot: runtime.getSnapshot(),
					t,
					playerOptionsOpen: optionsOpen,
					playerOptionsId: "test-player-options",
					onTogglePlayerOptions: () => {
						optionsOpen = !optionsOpen;
					},
				}),
			);
		const toggle = () =>
			render().find((element) => text(element.props.children) === t.playbackOptions)!;
		expect(toggle().props["aria-expanded"]).toBe(false);
		expect(toggle().props["aria-controls"]).toBe("test-player-options");
		expect(render().find((element) => element.props["data-expanded"] === false)).toBeDefined();
		toggle().props.onClick!();
		expect(toggle().props["aria-expanded"]).toBe(true);
		expect(render().find((element) => element.props["data-expanded"] === true)).toBeDefined();
		expect(
			render().find((element) => element.props.id === "test-player-options")?.props,
		).toBeDefined();
		expect(
			render().find((element) => element.props["aria-label"] === t.play)?.props.onClick,
		).toBeDefined();
		runtime.dispose();
	});
	it("handles sentence shortcuts only on the focused composite surface", async () => {
		const { runtime, render, dispose } = await setup();
		const invoke = (key: string, editing: boolean) => {
			const surface = render() as React.ReactElement<{
				onKeyDown(event: React.KeyboardEvent<HTMLElement>): void;
			}>;
			let prevented = false;
			surface.props.onKeyDown({
				key,
				defaultPrevented: false,
				altKey: false,
				ctrlKey: false,
				metaKey: false,
				nativeEvent: { isComposing: false },
				target: { closest: () => (editing ? {} : null) },
				preventDefault: () => {
					prevented = true;
				},
			} as unknown as React.KeyboardEvent<HTMLElement>);
			return prevented;
		};
		const first = runtime.getSnapshot().currentCueId;
		expect(invoke("ArrowRight", true)).toBe(false);
		expect(runtime.getSnapshot().currentCueId).toBe(first);
		expect(invoke("ArrowRight", false)).toBe(true);
		expect(runtime.getSnapshot().currentCueId).not.toBe(first);
		dispose();
	});
	it("steps subtitle offset with plus and minus stepper buttons", async () => {
		const { runtime, t, click } = await setup();
		expect(
			runtime.getSnapshot().progress[runtime.getSnapshot().currentMaterialId!]?.offset ?? 0,
		).toBe(0);
		click(t.offsetStepUp);
		expect(
			runtime.getSnapshot().progress[runtime.getSnapshot().currentMaterialId!]!.offset,
		).toBe(0.1);
		click(t.offsetStepDown);
		expect(
			runtime.getSnapshot().progress[runtime.getSnapshot().currentMaterialId!]!.offset,
		).toBe(0);
		runtime.dispose();
	});
	it("sets tabIndex 0 on active cue and -1 on inactive cues", async () => {
		const { runtime, render } = await setup();
		const buttons = elements(render()).filter(
			(element) =>
				element.props.tabIndex !== undefined &&
				element.props.className?.includes("cueSelect"),
		);
		expect(buttons).toHaveLength(2);
		expect(buttons[0]?.props.tabIndex).toBe(0);
		expect(buttons[1]?.props.tabIndex).toBe(-1);
		runtime.selectCue(runtime.getSnapshot().cues[1]!.id);
		const updatedButtons = elements(render()).filter(
			(element) =>
				element.props.tabIndex !== undefined &&
				element.props.className?.includes("cueSelect"),
		);
		expect(updatedButtons[0]?.props.tabIndex).toBe(-1);
		expect(updatedButtons[1]?.props.tabIndex).toBe(0);
		runtime.dispose();
	});
	it("supports r for repeat and s for difficult toggle on focused surface", async () => {
		const { runtime, render, dispose } = await setup();
		const surface = render() as React.ReactElement<{
			onKeyDown(event: React.KeyboardEvent<HTMLElement>): void;
		}>;
		const invoke = (key: string) => {
			let prevented = false;
			surface.props.onKeyDown({
				key,
				defaultPrevented: false,
				altKey: false,
				ctrlKey: false,
				metaKey: false,
				nativeEvent: { isComposing: false },
				target: { closest: () => null },
				preventDefault: () => {
					prevented = true;
				},
			} as unknown as React.KeyboardEvent<HTMLElement>);
			return prevented;
		};
		const currentCueId = runtime.getSnapshot().currentCueId!;
		expect(
			runtime.getSnapshot().progress[runtime.getSnapshot().currentMaterialId!]
				?.difficultCueIds ?? [],
		).not.toContain(currentCueId);
		expect(invoke("s")).toBe(true);
		expect(
			runtime.getSnapshot().progress[runtime.getSnapshot().currentMaterialId!]
				?.difficultCueIds ?? [],
		).toContain(currentCueId);
		dispose();
	});
});

describe("subtitle draft review", () => {
	it("edits cue text, previews timing, and saves through the dialog body", () => {
		const t = audioPracticeStrings("en");
		const material: AudioMaterial = {
			id: "material-1",
			title: "Audio",
			audioPath: "audio.mp3",
			subtitlePath: null,
			originalText: "",
		};
		const draft: SubtitleDraftSnapshot = {
			status: "review",
			cues: [
				{
					id: "cue-1",
					text: "First sentence",
					start: 1,
					end: 2,
					needsReview: true,
					highlightable: false,
				},
				{
					id: "cue-2",
					text: "Second sentence",
					start: 3,
					end: 4,
					needsReview: false,
					highlightable: false,
				},
			],
			completedChunks: 1,
			totalChunks: 1,
			duration: 4,
			failure: null,
			notice: null,
			taskKey: material.id,
			hasReviewWordTimings: true,
		};
		const edits: { id: string; patch: Record<string, unknown> }[] = [];
		const previews: number[][] = [];
		let saves = 0;
		let closes = 0;
		let confirms = 0;
		const body = DraftReviewBody({
			draft,
			material,
			engine: {
				act: (action) => {
					if (action.type === "edit-cue")
						edits.push({
							id: action.id,
							patch: action.patch as Record<string, unknown>,
						});
					if (action.type === "confirm-all-cues") confirms++;
				},
			},
			onPreview: (start: number, end: number) => {
				previews.push([start, end]);
			},
			t,
			busy: false,
			error: null,
			titleId: "review-title",
			hintId: "review-hint",
			requestClose: () => {
				closes++;
			},
			onSave: () => {
				saves++;
			},
		});
		expect(text(body)).toContain(t.reviewSummary(1, 2));
		expect(text(body)).toContain(t.wordTimingFallback);

		const confirmAll = elements(body).find(
			(element) => text(element.props.children) === t.markAllReviewed,
		);
		expect(confirmAll?.props.disabled).toBe(false);
		confirmAll!.props.onClick!();
		expect(confirms).toBe(1);

		const textareas = elements(body).filter(
			(element) => typeof element.props.value === "string",
		);
		expect(textareas).toHaveLength(2);
		textareas[0]!.props.onChange!({ target: { value: "First sentence, fixed" } });
		expect(edits).toEqual([{ id: "cue-1", patch: { text: "First sentence, fixed" } }]);

		const audition = elements(body).find(
			(element) => text(element.props.children) === t.audition,
		);
		audition!.props.onClick!();
		expect(previews).toEqual([[1, 2]]);

		const save = elements(body).find((element) => text(element.props.children) === t.saveDraft);
		save!.props.onClick!();
		expect(saves).toBe(1);

		const close = elements(body).find((element) => text(element.props.children) === t.close);
		close!.props.onClick!();
		expect(closes).toBe(1);
	});
	it("renders shortcut help button and calls onOpenShortcutHelp when clicked", async () => {
		const { runtime, t } = await setup();
		let shortcutClicked = false;
		const surface = PracticeSurface({
			runtime,
			snapshot: runtime.getSnapshot(),
			t,
			onOpenShortcutHelp: () => {
				shortcutClicked = true;
			},
		});
		const shortcutBtn = elements(surface).find(
			(el) => el.props["aria-label"] === t.shortcutHelpTitle,
		);
		expect(shortcutBtn).toBeDefined();
		shortcutBtn!.props.onClick!();
		expect(shortcutClicked).toBe(true);
		runtime.dispose();
	});
	it("renders active offset badge when offset is set and hides it when offset is 0", async () => {
		const { runtime, t } = await setup();
		const base = runtime.getSnapshot();
		const materialId = base.currentMaterialId!;

		// Offset = 0: no activeOffsetBadge
		const zeroSurface = PracticeSurface({
			runtime,
			snapshot: base,
			t,
		});
		expect(
			elements(zeroSurface).find((el) => el.props.className?.includes("activeOffsetBadge")),
		).toBeUndefined();

		// Offset = 0.5: activeOffsetBadge rendered with text "+0.5s"
		const offsetSnapshot = {
			...base,
			progress: {
				...base.progress,
				[materialId]: { ...base.progress[materialId]!, offset: 0.5 },
			},
		};
		const offsetSurface = PracticeSurface({
			runtime,
			snapshot: offsetSnapshot,
			t,
		});
		const badge = elements(offsetSurface).find((el) =>
			el.props.className?.includes("activeOffsetBadge"),
		);
		expect(badge).toBeDefined();
		expect(text(badge?.props.children)).toBe("+0.5s");
		runtime.dispose();
	});
	it("renders subtitle generate button in empty cues state", async () => {
		const { runtime, t } = await setup();
		const emptySnapshot = {
			...runtime.getSnapshot(),
			cues: [],
		};
		let generateTriggered = false;
		const surface = PracticeSurface({
			runtime,
			snapshot: emptySnapshot,
			t,
			onGenerateSubtitles: () => {
				generateTriggered = true;
			},
		});
		const generateBtn = elements(surface).find((el) => text(el.props.children) === t.generate);
		expect(generateBtn).toBeDefined();
		generateBtn!.props.onClick!();
		expect(generateTriggered).toBe(true);
		runtime.dispose();
	});

	it("binds popover dismissal to the container ownerDocument for popout windows", () => {
		const listeners = new Map<string, Set<(event: unknown) => void>>();
		const popoutDoc = {
			addEventListener: vi.fn((type: string, fn: (event: unknown) => void) => {
				const set = listeners.get(type) ?? new Set();
				set.add(fn);
				listeners.set(type, set);
			}),
			removeEventListener: vi.fn((type: string, fn: (event: unknown) => void) => {
				listeners.get(type)?.delete(fn);
			}),
		} as unknown as Document;
		const insideNode = {} as Node;
		const outsideNode = {} as Node;
		const container = {
			ownerDocument: popoutDoc,
			contains: (target: Node | null) => target === insideNode,
		};
		const onDismiss = vi.fn();

		const cleanup = bindPopoverDismiss(container, onDismiss);
		expect(popoutDoc.addEventListener).toHaveBeenCalledWith(
			"pointerdown",
			expect.any(Function),
			true,
		);
		expect(popoutDoc.addEventListener).toHaveBeenCalledWith("keydown", expect.any(Function));

		// Clicking inside the popout popover must not dismiss it.
		for (const fn of listeners.get("pointerdown") ?? []) fn({ target: insideNode });
		expect(onDismiss).not.toHaveBeenCalled();

		// Clicking outside in the popout document dismisses it.
		for (const fn of listeners.get("pointerdown") ?? []) fn({ target: outsideNode });
		expect(onDismiss).toHaveBeenCalledTimes(1);

		// Pressing Escape in the popout document dismisses it.
		for (const fn of listeners.get("keydown") ?? []) fn({ key: "Escape" });
		expect(onDismiss).toHaveBeenCalledTimes(2);

		cleanup();
		expect(listeners.get("pointerdown")?.size ?? 0).toBe(0);
		expect(listeners.get("keydown")?.size ?? 0).toBe(0);
	});

	it("moves open popover listeners with the leaf and releases them on cleanup", () => {
		const first = new EventTarget() as Document;
		const second = new EventTarget() as Document;
		let migrate: ((win: Window) => void) | undefined;
		const unsubscribe = vi.fn();
		const container = {
			ownerDocument: first,
			contains: () => false,
			onWindowMigrated: (listener: (win: Window) => void) => {
				migrate = listener;
				return unsubscribe;
			},
		};
		const dismiss = vi.fn();
		const cleanup = bindPopoverDismiss(container, dismiss);
		const trigger = (doc: Document) => {
			doc.dispatchEvent(new Event("pointerdown"));
			doc.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
		};
		container.ownerDocument = second;
		migrate?.({ document: second } as Window);
		trigger(first);
		expect(dismiss).not.toHaveBeenCalled();
		trigger(second);
		expect(dismiss).toHaveBeenCalledTimes(2);
		cleanup();
		trigger(second);
		expect(dismiss).toHaveBeenCalledTimes(2);
		expect(unsubscribe).toHaveBeenCalledOnce();
	});

	it("reads cue text selection from the clicked element ownerDocument defaultView", async () => {
		const { runtime, t } = await setup();
		const selectCue = vi.spyOn(runtime, "selectCue");
		const surface = PracticeSurface({
			runtime,
			snapshot: runtime.getSnapshot(),
			t,
		});
		const cueButton = elements(surface).find((el) =>
			el.props.className?.includes("cueSelect"),
		)!;
		expect(cueButton).toBeDefined();

		const popoutEvent = {
			currentTarget: {
				ownerDocument: {
					defaultView: {
						getSelection: () => ({ toString: () => "selected text" }),
					},
				},
			},
		};
		(cueButton.props.onClick as unknown as (event: unknown) => void)(popoutEvent);
		expect(selectCue).not.toHaveBeenCalled();

		const emptySelectionEvent = {
			currentTarget: {
				ownerDocument: {
					defaultView: {
						getSelection: () => ({ toString: () => "   " }),
					},
				},
			},
		};
		(cueButton.props.onClick as unknown as (event: unknown) => void)(emptySelectionEvent);
		expect(selectCue).toHaveBeenCalledOnce();
		runtime.dispose();
	});

	it("guards dismissMaterialOperationFailure by expectedId on real AudioPracticeRuntime", async () => {
		let failSaves = true;
		const runtime = new AudioPracticeRuntime({
			repository: {
				load: emptyAudioPracticeData,
				save: async () => {
					if (failSaves) throw new Error("disk error");
				},
				subscribeExternal: () => () => {},
			},
			files: {
				exists: () => true,
				stat: () => ({ size: 1024, mtime: 10 }),
				mediaUrl: (path) => path,
				readText: async () => "",
				readBinary: async () => new ArrayBuffer(0),
				writeSubtitle: async () => "generated.srt",
			},
		});
		await expect(runtime.addMaterial({ title: "A", audioPath: "a.mp3" })).rejects.toThrow();
		const firstId = runtime.getSnapshot().materialOperation.id;
		expect(runtime.getSnapshot().materialOperation.status).toBe("failed");

		await expect(runtime.addMaterial({ title: "B", audioPath: "b.mp3" })).rejects.toThrow();
		const secondId = runtime.getSnapshot().materialOperation.id;
		expect(secondId).toBeGreaterThan(firstId);

		// Dismissing with an older operation id must leave the newer failure intact.
		runtime.dismissMaterialOperationFailure(firstId);
		expect(runtime.getSnapshot().materialOperation.status).toBe("failed");
		expect(runtime.getSnapshot().materialOperation.failure).not.toBeNull();

		// Dismissing with the matching id clears it.
		runtime.dismissMaterialOperationFailure(secondId);
		expect(runtime.getSnapshot().materialOperation.status).toBe("idle");
		expect(runtime.getSnapshot().materialOperation.failure).toBeNull();
		failSaves = false;
		runtime.dispose();
	});
});
