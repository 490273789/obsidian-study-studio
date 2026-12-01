import React from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
	allowsMainTabShortcut,
	LookupAssistantCardView,
	type LookupAssistantCardProps,
} from "../LookupAssistantCard";
import type {
	LookupAssistantSession,
	LookupAssistantSnapshot,
} from "../../domain/lookupAssistantSession";

const hooks = vi.hoisted(() => ({
	cursor: 0,
	memos: [] as Array<{ dependencies: readonly unknown[]; value: unknown }>,
	callbacks: [] as Array<{ dependencies: readonly unknown[]; callback: unknown }>,
	effects: [] as Array<{ dependencies?: readonly unknown[]; cleanup?: () => void }>,
	sessionSnapshot: null as LookupAssistantSnapshot | null,
}));

vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	useMemo: (factory: () => unknown, dependencies: readonly unknown[]) => {
		const index = hooks.cursor++;
		const previous = hooks.memos[index];
		if (
			!previous ||
			dependencies.some((value, i) => !Object.is(value, previous.dependencies[i]))
		) {
			hooks.memos[index] = { value: factory(), dependencies };
		}
		return hooks.memos[index]!.value;
	},
	useCallback: (callback: unknown, dependencies: readonly unknown[]) => {
		const index = hooks.cursor++;
		const previous = hooks.callbacks[index];
		if (
			!previous ||
			dependencies.some((value, i) => !Object.is(value, previous.dependencies[i]))
		) {
			hooks.callbacks[index] = { callback, dependencies };
		}
		return hooks.callbacks[index]!.callback;
	},
	useRef: (initial: unknown) => ({ current: initial }),
	useEffect: (effect: () => void | (() => void), dependencies?: readonly unknown[]) => {
		const index = hooks.cursor++;
		const previous = hooks.effects[index];
		const changed =
			!previous ||
			!dependencies ||
			!previous.dependencies ||
			dependencies.some((value, i) => !Object.is(value, previous.dependencies?.[i]));
		if (changed) {
			previous?.cleanup?.();
			const cleanup = effect();
			hooks.effects[index] = {
				dependencies,
				cleanup: typeof cleanup === "function" ? cleanup : undefined,
			};
		}
	},
	useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
		hooks.sessionSnapshot ?? getSnapshot(),
}));

vi.mock("../SandboxDocumentFrame", () => ({ SandboxDocumentFrame: () => null }));

beforeEach(() => {
	hooks.cursor = 0;
	hooks.memos = [];
	hooks.callbacks = [];
	hooks.effects = [];
	hooks.sessionSnapshot = null;
});

function fakeAssistantSession(
	overrides: Partial<LookupAssistantSnapshot> = {},
): LookupAssistantSession & {
	mount: ReturnType<typeof vi.fn>;
	unmount: ReturnType<typeof vi.fn>;
	lookup: ReturnType<typeof vi.fn>;
	selectSource: ReturnType<typeof vi.fn>;
	selectSection: ReturnType<typeof vi.fn>;
	generateAi: ReturnType<typeof vi.fn>;
	retryActiveSource: ReturnType<typeof vi.fn>;
	dispose: ReturnType<typeof vi.fn>;
} {
	const sources = overrides.query?.sources ?? [
		{
			id: "dict-a",
			label: "Dict A",
			kind: "youdao" as const,
			status: "success" as const,
			error: "",
			activeSectionIndex: null,
			result: {
				sourceId: "dict-a",
				sourceLabel: "Dict A",
				word: overrides.displayedWord ?? "test",
				attribution: "",
				pronunciations: [],
				suggestions: [],
				sections: [
					{
						title: "释义",
						presentation: "stack" as const,
						content: { kind: "list" as const, items: ["definition text"] },
					},
				],
			},
		},
		{
			id: "dict-b",
			label: "Dict B",
			kind: "ai" as const,
			status: "idle" as const,
			error: "",
			activeSectionIndex: null,
			result: null,
		},
	];
	const query =
		overrides.query === undefined
			? {
					query: overrides.displayedWord ?? "test",
					input: overrides.displayedWord ?? "test",
					activeSourceId: sources[0]?.id ?? null,
					aiEngineName: "GPT-4",
					aiReady: true,
					history: [],
					status: "ready" as const,
					sources,
				}
			: overrides.query;
	const snapshot: LookupAssistantSnapshot = {
		displayedWord: overrides.displayedWord ?? "test",
		activeSourceIds: overrides.activeSourceIds ?? sources.map((s) => s.id),
		hasSources: overrides.hasSources ?? true,
		query,
		activeSource:
			overrides.activeSource ??
			(query
				? (query.sources.find((s) => s.id === query.activeSourceId) ??
					query.sources[0] ??
					null)
				: null),
	};
	const unmount = vi.fn();
	const mount = vi.fn(() => unmount);
	return {
		getSnapshot: () => snapshot,
		subscribe: () => () => {},
		mount,
		unmount,
		lookup: vi.fn((raw: string) => raw.trim()),
		selectSource: vi.fn(),
		selectSection: vi.fn(),
		generateAi: vi.fn(),
		retryActiveSource: vi.fn(),
		dispose: vi.fn(),
	} as unknown as ReturnType<typeof fakeAssistantSession>;
}

describe("LookupAssistantCard", () => {
	it("identifies matching main tab shortcuts when target is inside the card", () => {
		const input = {} as HTMLElement;
		const outside = {} as HTMLElement;
		const card = {
			contains: (node: unknown) => node === input,
		} as unknown as HTMLElement;

		const makeEvent = (overrides: Partial<KeyboardEvent> = {}) =>
			({
				key: "Enter",
				ctrlKey: true,
				metaKey: false,
				shiftKey: false,
				altKey: false,
				defaultPrevented: false,
				isComposing: false,
				target: input,
				...overrides,
			}) as unknown as KeyboardEvent;

		expect(allowsMainTabShortcut(makeEvent(), card, "Ctrl+Enter")).toBe(true);
		expect(allowsMainTabShortcut(makeEvent({ target: outside }), card, "Ctrl+Enter")).toBe(
			false,
		);
		expect(allowsMainTabShortcut(makeEvent({ key: "a" }), card, "Ctrl+Enter")).toBe(false);
	});

	it("submits lookup on Enter, reuses session across popup drags, and runs mount cleanup", () => {
		const session = fakeAssistantSession({ displayedWord: "test" });
		const createSession = vi.fn(() => session);

		const props: LookupAssistantCardProps = {
			text: "test",
			language: "zh",
			theme: "dark",
			createSession,
			openInMainTab: vi.fn().mockResolvedValue(undefined),
			openFavorite: vi.fn().mockResolvedValue(undefined),
			onClose: vi.fn(),
			onHeaderPointerDown: vi.fn(),
			openMainShortcut: "Ctrl+Enter",
		};

		const tree = LookupAssistantCardView(props) as React.ReactElement<Record<string, unknown>>;
		expect(createSession).toHaveBeenCalledWith("test");
		expect(session.mount).toHaveBeenCalledOnce();
		const input = findElement(tree, (el) => el.type === "input");
		expect(input).toBeDefined();

		const preventDefault = vi.fn();
		(input?.props as { onKeyDown: (event: unknown) => void })?.onKeyDown({
			key: "Enter",
			ctrlKey: false,
			metaKey: false,
			shiftKey: false,
			altKey: false,
			currentTarget: { value: "  new query  " },
			preventDefault,
			stopPropagation: vi.fn(),
		});

		expect(preventDefault).toHaveBeenCalled();
		expect(session.lookup).toHaveBeenCalledWith("  new query  ");

		// Simulate a popup drag re-render with fresh props object for identical text.
		hooks.cursor = 0;
		LookupAssistantCardView({ ...props });
		expect(createSession).toHaveBeenCalledTimes(1);

		for (const effect of hooks.effects) effect?.cleanup?.();
		expect(session.unmount).toHaveBeenCalledOnce();
	});

	it("renders input prompt rather than no-dictionaries warning when opened blank with sources", () => {
		const session = fakeAssistantSession({
			displayedWord: "",
			hasSources: true,
			query: null,
			activeSource: null,
		});
		const tree = LookupAssistantCardView({
			text: "",
			language: "zh",
			theme: "dark",
			createSession: () => session,
			onClose: vi.fn(),
			openMainShortcut: "Ctrl+Enter",
		}) as React.ReactElement<Record<string, unknown>>;

		const output = findElement(tree, (el) => el.type === "output");
		expect(output?.props.children).toBe("查询单词或短语");
	});

	it("renders no-dictionaries status when hasSources is false", () => {
		const session = fakeAssistantSession({
			displayedWord: "",
			activeSourceIds: [],
			hasSources: false,
			query: null,
			activeSource: null,
		});
		const tree = LookupAssistantCardView({
			text: "",
			language: "zh",
			theme: "dark",
			createSession: () => session,
			onClose: vi.fn(),
			openMainShortcut: "Ctrl+Enter",
		}) as React.ReactElement<Record<string, unknown>>;

		const output = findElement(tree, (el) => el.type === "output");
		expect(String(output?.props.children)).toContain("暂无可用的字典源");
	});

	it("triggers favorite and main-tab actions on button clicks", () => {
		const session = fakeAssistantSession({ displayedWord: "hello" });
		const onOpenInMainTab = vi.fn().mockResolvedValue(undefined);
		const onOpenFavorite = vi.fn().mockResolvedValue(undefined);
		const onClose = vi.fn();

		const tree = LookupAssistantCardView({
			text: "hello",
			language: "zh",
			theme: "dark",
			createSession: () => session,
			openInMainTab: onOpenInMainTab,
			openFavorite: onOpenFavorite,
			onClose,
			openMainShortcut: "Ctrl+Enter",
		}) as React.ReactElement<Record<string, unknown>>;

		const favoriteBtn = findElement(
			tree,
			(el) => (el.props as { "aria-label"?: string })["aria-label"] === "收藏",
		);
		expect(favoriteBtn).toBeDefined();
		(favoriteBtn?.props as { onClick?: () => void })?.onClick?.();
		expect(onOpenFavorite).toHaveBeenCalledWith("hello");

		const mainTabBtn = findElement(tree, (el) =>
			Boolean((el.props as { title?: string }).title?.includes("主标签页")),
		);
		expect(mainTabBtn).toBeDefined();
		(mainTabBtn?.props as { onClick?: () => void })?.onClick?.();
		expect(onOpenInMainTab).toHaveBeenCalledWith("hello");
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("selects source, triggers AI generation, and retries errored sources", () => {
		const aiActiveSession = fakeAssistantSession({
			displayedWord: "hello",
			query: {
				query: "hello",
				input: "hello",
				activeSourceId: "dict-b",
				aiEngineName: "GPT-4",
				aiReady: true,
				history: [],
				status: "idle",
				sources: [
					{
						id: "dict-a",
						label: "Dict A",
						kind: "youdao",
						status: "error",
						error: "Failed to load",
						activeSectionIndex: null,
						result: null,
					},
					{
						id: "dict-b",
						label: "Dict B",
						kind: "ai",
						status: "idle",
						error: "",
						activeSectionIndex: null,
						result: null,
					},
				],
			},
		});

		const aiTree = LookupAssistantCardView({
			text: "hello",
			language: "zh",
			theme: "dark",
			createSession: () => aiActiveSession,
			onClose: vi.fn(),
			openMainShortcut: "Ctrl+Enter",
		}) as React.ReactElement<Record<string, unknown>>;

		const tabs = findElements(aiTree, (el) => (el.props as { role?: string }).role === "tab");
		expect(tabs.length).toBeGreaterThanOrEqual(2);
		(tabs[0]?.props as { onClick?: () => void })?.onClick?.();
		expect(aiActiveSession.selectSource).toHaveBeenCalledWith("dict-a");

		const aiBtn = findElement(aiTree, (el) => {
			const p = el.props as { type?: string; onClick?: unknown; className?: string };
			return (
				p.type === "button" &&
				Boolean(p.onClick) &&
				Boolean(p.className?.includes("aiGenerateBtn"))
			);
		});
		(aiBtn?.props as { onClick?: () => void })?.onClick?.();
		expect(aiActiveSession.generateAi).toHaveBeenCalledOnce();

		hooks.cursor = 0;
		const errorActiveSession = fakeAssistantSession({
			displayedWord: "hello",
			activeSource: {
				id: "dict-a",
				label: "Dict A",
				kind: "youdao",
				status: "error",
				error: "Failed to load",
				activeSectionIndex: null,
				result: null,
			},
		});
		const errorTree = LookupAssistantCardView({
			text: "hello",
			language: "zh",
			theme: "dark",
			createSession: () => errorActiveSession,
			onClose: vi.fn(),
			openMainShortcut: "Ctrl+Enter",
		}) as React.ReactElement<Record<string, unknown>>;
		const retryBtn = findElement(errorTree, (el) => {
			const p = el.props as { type?: string; onClick?: unknown; className?: string };
			return (
				p.type === "button" &&
				Boolean(p.onClick) &&
				Boolean(p.className?.includes("aiGenerateBtn"))
			);
		});
		(retryBtn?.props as { onClick?: () => void })?.onClick?.();
		expect(errorActiveSession.retryActiveSource).toHaveBeenCalledOnce();
	});
});

function findElement(
	root: React.ReactElement<Record<string, unknown>> | null | undefined,
	predicate: (element: React.ReactElement<Record<string, unknown>>) => boolean,
): React.ReactElement<Record<string, unknown>> | null {
	if (!root || typeof root !== "object") return null;
	if (predicate(root)) return root;
	const children = React.Children.toArray(
		(root.props as { children?: React.ReactNode })?.children,
	);
	for (const child of children) {
		if (React.isValidElement(child)) {
			const found = findElement(
				child as React.ReactElement<Record<string, unknown>>,
				predicate,
			);
			if (found) return found;
		}
	}
	return null;
}

function findElements(
	root: React.ReactElement<Record<string, unknown>> | null | undefined,
	predicate: (element: React.ReactElement<Record<string, unknown>>) => boolean,
): React.ReactElement<Record<string, unknown>>[] {
	const matches: React.ReactElement<Record<string, unknown>>[] = [];
	if (!root || typeof root !== "object") return matches;
	if (predicate(root)) matches.push(root);
	const children = React.Children.toArray(
		(root.props as { children?: React.ReactNode })?.children,
	);
	for (const child of children) {
		if (React.isValidElement(child)) {
			matches.push(
				...findElements(child as React.ReactElement<Record<string, unknown>>, predicate),
			);
		}
	}
	return matches;
}
