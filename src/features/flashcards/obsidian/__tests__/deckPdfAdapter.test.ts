import { describe, expect, it, vi, beforeEach } from "vite-plus/test";
import type { App } from "obsidian";

const mocks = vi.hoisted(() => ({
	componentLoads: 0,
	componentUnloads: 0,
	render: vi.fn(async (_app: unknown, markdown: string, container: HTMLElement) => {
		container.innerHTML = `<rendered>${markdown}</rendered>`;
	}),
}));

vi.mock("obsidian", () => ({
	Component: class {
		load() {
			mocks.componentLoads += 1;
		}
		unload() {
			mocks.componentUnloads += 1;
		}
	},
	MarkdownRenderer: {
		render: (...args: Parameters<typeof mocks.render>) => mocks.render(...args),
	},
}));

import { createObsidianDeckPdfPort } from "../deckPdfAdapter";

function createFakeDocument(desktopOverrides: Record<string, unknown> = {}) {
	const removedContainers: unknown[] = [];
	const fakeWindow = {
		setTimeout: (callback: () => void) => {
			callback();
			return 0;
		},
		...desktopOverrides,
	};
	return {
		removedContainers,
		document: {
			baseURI: "app://obsidian/",
			defaultView: fakeWindow,
			createElement: () => {
				const element = {
					innerHTML: "",
					remove: () => {
						removedContainers.push(element);
					},
				};
				return element;
			},
		} as unknown as Document,
	};
}

describe("createObsidianDeckPdfPort", () => {
	beforeEach(() => {
		mocks.componentLoads = 0;
		mocks.componentUnloads = 0;
		mocks.render.mockClear();
	});

	it("throws when desktop Electron runtime is missing (mobile mode)", async () => {
		const { document } = createFakeDocument();
		const port = createObsidianDeckPdfPort({} as App, document);

		await expect(
			port.chooseSavePath({ title: "Save", defaultFileName: "deck.pdf" }),
		).rejects.toThrow("The Obsidian desktop PDF runtime is unavailable");
		await expect(port.printHtmlToPdf("<html></html>", "/out/deck.pdf")).rejects.toThrow(
			"The Obsidian desktop PDF runtime is unavailable",
		);
	});

	it("returns null on save dialog cancellation and selected path on confirmation", async () => {
		const showSaveDialog = vi
			.fn()
			.mockResolvedValueOnce({ canceled: true })
			.mockResolvedValueOnce({ canceled: false, filePath: "/exports/deck.pdf" });
		const { document } = createFakeDocument({
			electron: {
				remote: {
					BrowserWindow: class {},
					dialog: { showSaveDialog },
					getCurrentWindow: () => ({ id: "main" }),
				},
			},
			require: () => ({}),
		});
		const port = createObsidianDeckPdfPort({} as App, document);

		expect(
			await port.chooseSavePath({ title: "Save", defaultFileName: "deck.pdf" }),
		).toBeNull();
		expect(await port.chooseSavePath({ title: "Save", defaultFileName: "deck.pdf" })).toBe(
			"/exports/deck.pdf",
		);
	});

	it("reuses one loaded Component across renderMarkdown calls and unloads on dispose", async () => {
		const { document, removedContainers } = createFakeDocument();
		const port = createObsidianDeckPdfPort({} as App, document);

		expect(await port.renderMarkdown("apple", "cards/vocab.md")).toBe(
			"<rendered>apple</rendered>",
		);
		expect(await port.renderMarkdown("banana", "cards/vocab.md")).toBe(
			"<rendered>banana</rendered>",
		);
		expect(mocks.componentLoads).toBe(1);
		expect(removedContainers).toHaveLength(2);

		await port.dispose?.();
		expect(mocks.componentUnloads).toBe(1);
	});

	it("writes HTML, prints PDF, and destroys window + removes temp directory even on failure", async () => {
		const written: Record<string, string | Uint8Array> = {};
		const removedDirs: string[] = [];
		let destroyed = false;
		const printToPDF = vi
			.fn()
			.mockResolvedValueOnce(new Uint8Array([1, 2, 3]))
			.mockRejectedValueOnce(new Error("print crashed"));

		class FakeBrowserWindow {
			webContents = {
				executeJavaScript: vi.fn().mockResolvedValue(undefined),
				setBackgroundThrottling: vi.fn(),
				printToPDF,
			};
			loadFile = vi.fn().mockResolvedValue(undefined);
			isDestroyed = () => destroyed;
			destroy = () => {
				destroyed = true;
			};
		}

		const { document } = createFakeDocument({
			electron: {
				remote: {
					BrowserWindow: FakeBrowserWindow,
					dialog: { showSaveDialog: vi.fn() },
					getCurrentWindow: () => ({ id: "main" }),
				},
			},
			require: (id: string) => {
				if (id === "node:fs/promises") {
					return {
						mkdtemp: async (prefix: string) => `${prefix}123`,
						rm: async (dir: string) => {
							removedDirs.push(dir);
						},
						writeFile: async (filePath: string, data: string | Uint8Array) => {
							written[filePath] = data;
						},
					};
				}
				if (id === "node:path") {
					return { join: (...parts: string[]) => parts.join("/") };
				}
				if (id === "node:os") {
					return { tmpdir: () => "/tmp" };
				}
				throw new Error(`Unexpected require: ${id}`);
			},
		});

		const port = createObsidianDeckPdfPort({} as App, document);
		await port.printHtmlToPdf("<html>ok</html>", "/out/deck.pdf");

		expect(written["/tmp/wsr-flash-card-pdf-123/deck.html"]).toBe("<html>ok</html>");
		expect(written["/out/deck.pdf"]).toEqual(new Uint8Array([1, 2, 3]));
		expect(destroyed).toBe(true);
		expect(removedDirs).toEqual(["/tmp/wsr-flash-card-pdf-123"]);

		destroyed = false;
		await expect(port.printHtmlToPdf("<html>fail</html>", "/out/deck.pdf")).rejects.toThrow(
			"print crashed",
		);
		expect(destroyed).toBe(true);
		expect(removedDirs).toHaveLength(2);
	});

	it("yields via globalThis.setTimeout instead of sourceDocument.defaultView.setTimeout", async () => {
		const windowSetTimeout = vi.fn();
		const { document } = createFakeDocument({ setTimeout: windowSetTimeout });
		const port = createObsidianDeckPdfPort({} as App, document);

		await port.yieldToUi?.();

		expect(windowSetTimeout).not.toHaveBeenCalled();
	});
});
