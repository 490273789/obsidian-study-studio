import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Layers } from "lucide-react";
import { Notice } from "obsidian";
import type {
	SettingsPresentation,
	SettingsButtonSnapshot,
} from "../../../core/settings/presentation";
import { DEFAULT_SETTINGS } from "../../../core/host/settingsSlices";
import type { ReadingServices } from "../ui/views/Reading/ReadingEntry";
import { createFlashcardFeature } from "../feature";
import { createFakeWorkbenchHost } from "../../../core/host/__tests__/fakeWorkbenchHost";

vi.mock("../../../core/host/reactItemView", () => ({
	createReactItemView: (options: unknown) => options,
}));

vi.mock("obsidian", () => ({
	ItemView: class {},
	Notice: vi.fn(),
	Platform: { isDesktopApp: true },
}));

const deep = vi.hoisted(() => ({
	deckHome: null as unknown,
	pronunciation: null as unknown,
	repository: null as unknown,
	synchronize: vi.fn(),
}));

vi.mock("../domain/storage/flashcardPersistence", () => ({
	createFlashcardPersistence: () => {
		const persistence = createRepository();
		deep.repository = persistence;
		return persistence;
	},
}));

vi.mock("../domain/decks/deckHome", () => ({
	createDeckHome: vi.fn(() => {
		const home = {
			act: vi.fn(),
			subscribe: vi.fn(),
			getSnapshot: vi.fn(),
			dispose: vi.fn(),
		};
		deep.deckHome = home;
		return home;
	}),
}));

vi.mock("../domain/decks/deckPdfExporter", () => ({ exportDeckToPdf: vi.fn() }));

vi.mock("../domain/pronunciation", () => ({
	createPronunciationRuntime: vi.fn(() => {
		const runtime = {
			subscribe: vi.fn(() => () => {}),
			getSnapshot: () => ({
				revision: 0,
				settings: {
					spellingAutoPlay: false,
					accent: "system",
					rate: "normal",
				},
				management: "idle",
				hasLocalEnglishVoice: false,
				voicesLoaded: true,
				speakingText: null,
			}),
			configure: vi.fn(),
			dispose: vi.fn(),
		};
		deep.pronunciation = runtime;
		return runtime;
	}),
}));

vi.mock("../domain/sessions/sessionLifecycle", () => ({
	createSessionLifecycle: vi.fn(() => ({
		lifecycle: {
			act: vi.fn(),
			subscribe: vi.fn(),
			getSnapshot: vi.fn(),
			dispose: vi.fn(),
		},
		continuitySessions: {},
	})),
	// The feature only passes the lifecycle through, so a stub type surface is enough.
	getRestartViewState: vi.fn(),
}));

vi.mock("../domain/identity/cardIdentityContinuity", () => ({
	createCardIdentityContinuity: vi.fn(() => ({
		inspect: () => ({ issues: [], migration: null }),
		synchronize: deep.synchronize,
		resolve: vi.fn(),
		prepareEdit: vi.fn(),
	})),
}));

vi.mock("../domain/identity/cardIdentity", () => ({ createCardIdentity: vi.fn() }));

vi.mock("../obsidian/continuityAdapters", () => ({
	createObsidianContinuitySourceStore: vi.fn(),
}));

vi.mock("../obsidian/continuityModals", () => ({
	CardIdentityMigrationModal: class {
		open() {}
	},
	CardIdentityRepairModal: class {
		open() {}
	},
}));

function createRepository() {
	return {
		prepare: vi.fn().mockResolvedValue(undefined),
		dispose: vi.fn(),
		deckHome: { subscribe: vi.fn(() => () => {}) },
		sessions: {},
		continuity: {},
		tags: { hasSnapshot: () => true, read: () => ["#wordTag"] },
	};
}

function renderFeature() {
	const feature = createFlashcardFeature({
		ai: { generate: vi.fn() },
		store: {
			load: vi.fn(),
			getSettings: () => DEFAULT_SETTINGS,
			subscribe: () => () => {},
		} as never,
		net: { request: vi.fn(), requestHostPinned: vi.fn(), readSecret: vi.fn() },
		repository: createRepository() as never,
	});
	const fake = createFakeWorkbenchHost("flashcards", DEFAULT_SETTINGS);
	feature.render(fake.host);
	return { feature, fake };
}

function tagButton(
	presentation: SettingsPresentation,
	rowKey: string,
	controlKey: string,
	groupKey: string = "flashcards",
): SettingsButtonSnapshot {
	const button = presentation.snapshot.groups
		.find((group) => group.key === groupKey)
		?.rows.find((row) => row.key === rowKey)
		?.controls.find((control) => control.key === controlKey);
	if (button?.kind !== "button") throw new Error("Expected tag button");
	return button;
}

function hasTagError(presentation: SettingsPresentation): boolean {
	return (
		presentation.snapshot.groups
			.find((group) => group.key === "flashcards")
			?.rows.some((row) => row.key === "tag-scan-error") ?? false
	);
}

describe("flashcard feature", () => {
	beforeEach(() => {
		deep.deckHome = null;
		deep.pronunciation = null;
		deep.repository = null;
		deep.synchronize.mockReset().mockResolvedValue({
			kind: "current",
			change: { changedDeckIds: [], removedDeckIds: [], tagsChanged: false },
		});
		vi.mocked(Notice).mockClear();
	});

	it("registers its view, catalog entry, commands, and settings section", () => {
		const { feature, fake } = renderFeature();

		expect([...fake.views.keys()]).toEqual(["flashcard-view"]);
		const entry = fake.catalog.get("flashcards")!;
		expect(entry.icon).toBe(Layers);
		expect(entry.title("zh")).toBe("闪卡学习");
		expect(entry.openCommandId).toBe("open-flashcard-view");
		expect(entry.shortcutKey).toBe("flashcards");
		expect(entry.settingsSectionId).toBe("flashcards");
		expect(entry.available()).toBe(true);
		expect(fake.ribbons.map(({ icon, title }) => ({ icon, title }))).toEqual([
			{ icon: "layers", title: "打开闪卡" },
		]);
		expect(fake.commands.map((command) => command.id)).toEqual([
			"sync-flashcard-decks",
			"migrate-card-identities",
			"repair-card-identities",
		]);
		expect([...fake.sections.keys()]).toEqual(["flashcards"]);
		expect(fake.sections.get("flashcards")!.order).toBe(0);
		expect(fake.sections.get("flashcards")!.label("zh")).toBe("闪卡设置");

		feature.stop();
	});

	it("merges overlapping passage and folder updates when each write commits", async () => {
		const { feature, fake } = renderFeature();
		const view = fake.views.get("flashcard-view") as {
			render: (context: unknown) => { props: { reading: ReadingServices } };
		};
		const { reading } = view.render({
			app: fake.host.app,
			settings: fake.host.settings.read(),
		}).props;
		const commit = fake.host.settings.update.bind(fake.host.settings);
		fake.host.settings.update = async (patch) => {
			await Promise.resolve();
			await commit(patch);
		};
		await Promise.all([
			reading.remember({ level: "B2", topic: "Science" }),
			reading.remember({ folder: "Reading" }),
		]);
		expect(fake.host.settings.read().readingPreferences).toEqual({
			level: "B2",
			topic: "Science",
			folder: "Reading",
		});
		feature.stop();
	});

	it("builds the flashcards settings presentation from committed settings", () => {
		const { feature, fake } = renderFeature();
		const section = fake.sections.get("flashcards")!;

		const presentation = section.presentation("zh");

		expect(presentation.snapshot.groups.length).toBeGreaterThan(0);
		expect(JSON.stringify(presentation.snapshot)).toContain("每日新卡");
		feature.stop();
	});

	it("keeps configured tags on a failed synchronization and clears the inline error after retry", async () => {
		const { feature, fake } = renderFeature();
		const section = fake.sections.get("flashcards")!;
		deep.synchronize.mockResolvedValueOnce({
			kind: "failed",
			retryable: true,
			message: "Source is still changing",
		});
		const initial = section.presentation("zh");
		const cleanup = tagButton(initial, "clean-tags", "control", "maintenance");
		const configured = [...fake.host.settings.read().flashcardTags];
		await initial.invoke({ action: cleanup.action, value: undefined });

		expect(fake.host.settings.read().flashcardTags).toEqual(configured);
		expect(fake.updateSettings).not.toHaveBeenCalled();
		expect(hasTagError(section.presentation("zh"))).toBe(true);
		expect(Notice).toHaveBeenLastCalledWith("标签更新未完成，请重试扫描或清理操作。");

		const retry = section.presentation("zh");
		const scan = tagButton(retry, "discovered-tags", "refresh");
		await retry.invoke({ action: scan.action, value: undefined });
		expect(hasTagError(section.presentation("zh"))).toBe(false);
		expect(Notice).toHaveBeenLastCalledWith("标签扫描完成");
		feature.stop();
	});

	it("shows an inline retry hint when a tag scan throws", async () => {
		const { feature, fake } = renderFeature();
		const section = fake.sections.get("flashcards")!;
		const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			deep.synchronize.mockRejectedValueOnce(new Error("Read failed"));
			const initial = section.presentation("en");
			const scan = tagButton(initial, "discovered-tags", "refresh");
			await initial.invoke({ action: scan.action, value: undefined });
			expect(hasTagError(section.presentation("en"))).toBe(true);
			expect(fake.updateSettings).not.toHaveBeenCalled();
		} finally {
			errorLog.mockRestore();
			feature.stop();
		}
	});

	it("clears the previous tag error and disables scan controls while retrying", async () => {
		const { feature, fake } = renderFeature();
		const section = fake.sections.get("flashcards")!;
		deep.synchronize.mockResolvedValueOnce({
			kind: "failed",
			retryable: true,
			message: "Retry",
		});
		const first = section.presentation("en");
		await first.invoke({
			action: tagButton(first, "discovered-tags", "refresh").action,
			value: undefined,
		});
		expect(hasTagError(section.presentation("en"))).toBe(true);
		let finish: ((outcome: unknown) => void) | undefined;
		deep.synchronize.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		);
		const retry = section.presentation("en");
		const pending = retry.invoke({
			action: tagButton(retry, "discovered-tags", "refresh").action,
			value: undefined,
		});
		const busy = section.presentation("en");
		expect(hasTagError(busy)).toBe(false);
		expect(tagButton(busy, "discovered-tags", "refresh").disabled).toBe(true);
		finish?.({
			kind: "current",
			change: { changedDeckIds: [], removedDeckIds: [], tagsChanged: false },
		});
		await pending;
		expect(tagButton(section.presentation("en"), "discovered-tags", "refresh").disabled).toBe(
			false,
		);
		feature.stop();
	});

	it("subscribes to pronunciation feedback only while its section is active", () => {
		const { feature, fake } = renderFeature();
		const section = fake.sections.get("flashcards")!;

		section.activate?.();
		const pronunciation = deep.pronunciation as { subscribe: { mock: { calls: unknown[] } } };
		expect(pronunciation.subscribe.mock.calls).toHaveLength(1);

		// Repeated activation must not stack subscriptions.
		section.activate?.();
		expect(pronunciation.subscribe.mock.calls).toHaveLength(1);

		section.hide?.();
		feature.stop();
	});

	it("disposes its deep modules on stop", () => {
		const { feature } = renderFeature();
		const deckHome = deep.deckHome as { dispose: { mock: { calls: unknown[] } } };
		const pronunciation = deep.pronunciation as { dispose: { mock: { calls: unknown[] } } };

		feature.stop();

		expect(deckHome.dispose.mock.calls).toHaveLength(1);
		expect(pronunciation.dispose.mock.calls).toHaveLength(1);
	});

	it("keeps an injected repository borrowed", () => {
		const repository = createRepository();
		const feature = createFlashcardFeature({
			ai: { generate: vi.fn() },
			store: {
				load: vi.fn(),
				getSettings: () => DEFAULT_SETTINGS,
				subscribe: () => () => {},
			} as never,
			net: { request: vi.fn(), requestHostPinned: vi.fn(), readSecret: vi.fn() },
			repository: repository as never,
		});
		const fake = createFakeWorkbenchHost("flashcards", DEFAULT_SETTINGS);
		feature.render(fake.host);
		feature.stop();

		expect(repository.dispose).not.toHaveBeenCalled();
	});

	it("disposes a repository it creates", () => {
		const feature = createFlashcardFeature({
			ai: { generate: vi.fn() },
			store: {
				load: vi.fn(),
				getSettings: () => DEFAULT_SETTINGS,
				subscribe: () => () => {},
			} as never,
			net: { request: vi.fn(), requestHostPinned: vi.fn(), readSecret: vi.fn() },
		});
		const fake = createFakeWorkbenchHost("flashcards", DEFAULT_SETTINGS);
		feature.render(fake.host);
		feature.stop();

		const repository = deep.repository as { dispose: ReturnType<typeof vi.fn> };
		expect(repository.dispose).toHaveBeenCalledTimes(1);
	});

	it("triggers background load on the repository when started", () => {
		const repository = createRepository();
		const feature = createFlashcardFeature({
			ai: { generate: vi.fn() },
			store: {
				load: vi.fn(),
				getSettings: () => DEFAULT_SETTINGS,
				subscribe: () => () => {},
			} as never,
			net: { request: vi.fn(), requestHostPinned: vi.fn(), readSecret: vi.fn() },
			repository: repository as never,
		});
		const fake = createFakeWorkbenchHost("flashcards", DEFAULT_SETTINGS);
		feature.render(fake.host);

		expect(repository.prepare).toHaveBeenCalledTimes(1);
		feature.stop();
	});
});
