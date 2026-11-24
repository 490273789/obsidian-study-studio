import React from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_SETTINGS } from "../../../core/host/settingsSlices";
import { createFakeWorkbenchHost } from "../../../core/host/__tests__/fakeWorkbenchHost";
import type { ShadowingWorkspaceSession } from "../domain/shadowingWorkspaceSession";
import { createVideoPlayerFeature, type VideoShadowingServices } from "../feature";
import type { PlayerViewMount } from "../ui/playerViewInteraction";

const captured = vi.hoisted(() => ({
	definition: null as unknown,
}));
vi.mock("obsidian", () => ({ Notice: vi.fn(), Platform: { resourcePathPrefix: "app://vault/" } }));
vi.mock("../../../core/host/reactItemView", () => ({
	createReactItemView: (definition: unknown) => {
		captured.definition = definition;
		return vi.fn();
	},
}));

interface Resource {
	readonly view: PlayerViewMount;
}
interface Acquired {
	readonly resource: Resource;
	dispose(): void;
}
interface Definition {
	acquire(context: { rootEl: HTMLElement }): Acquired;
	render(context: {
		language: "zh" | "en";
		rootEl: HTMLElement;
		resource: Resource;
	}): React.ReactElement<{
		children: React.ReactElement<{ shadowing?: ShadowingWorkspaceSession }>;
	}>;
}

function createFakeRootElement(): HTMLElement {
	const win = {
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	};
	return {
		ownerDocument: {
			defaultView: win,
			createElement: () => ({
				className: "",
				playsInline: false,
				preload: "metadata",
				tabIndex: -1,
				paused: true,
				src: "",
				style: { setProperty: () => undefined, removeProperty: () => undefined },
				setAttribute: () => undefined,
				load: () => undefined,
				pause: () => undefined,
				play: async () => undefined,
				addEventListener: () => undefined,
				removeEventListener: () => undefined,
				remove: () => undefined,
			}),
		},
	} as unknown as HTMLElement;
}

describe("player view lifetime", () => {
	it("mounts real view interactions per leaf and drives presenter handoff and last-view cleanup", () => {
		const app = {
			workspace: { getLeavesOfType: () => [] },
			loadLocalStorage: () => null,
			saveLocalStorage: vi.fn(),
			vault: { adapter: {} },
		};
		const shadowing: VideoShadowingServices = {
			transcribe: vi.fn(),
			translate: vi.fn(),
			getSignature: vi.fn().mockResolvedValue("sig"),
			listTranslationProfiles: vi.fn(() => []),
		};
		const fake = createFakeWorkbenchHost("videoPlayer", DEFAULT_SETTINGS, app);
		const feature = createVideoPlayerFeature({ shadowing });
		feature.render(fake.host);
		const definition = captured.definition as Definition;

		const rootEl1 = createFakeRootElement();
		const rootEl2 = createFakeRootElement();
		const first = definition.acquire({ rootEl: rootEl1 });
		const second = definition.acquire({ rootEl: rootEl2 });

		expect(first.resource.view).not.toBe(second.resource.view);
		expect(first.resource.view.getSnapshot().role).toBe("presenter");
		expect(second.resource.view.getSnapshot().role).toBe("waiting");

		let session: ShadowingWorkspaceSession | undefined;
		for (const language of ["zh", "en"] as const) {
			const rendered = definition.render({
				rootEl: rootEl1,
				language,
				resource: first.resource,
			});
			session = rendered.props.children.props.shadowing;
			expect(session).toBeDefined();
		}

		const stopSpy = vi.spyOn(session!, "stopForPresenterLoss");
		const clearSpy = vi.spyOn(session!, "clearSubtitleDrafts");

		first.dispose();
		expect(first.resource.view.act({ type: "toggle-controls" })).toEqual({
			kind: "rejected",
			reason: "released",
		});
		expect(second.resource.view.getSnapshot().role).toBe("presenter");
		expect(stopSpy).toHaveBeenCalledTimes(1);
		expect(clearSpy).not.toHaveBeenCalled();

		second.dispose();
		expect(stopSpy).toHaveBeenCalledTimes(2);
		expect(clearSpy).toHaveBeenCalledOnce();
		feature.stop();
	});
});
