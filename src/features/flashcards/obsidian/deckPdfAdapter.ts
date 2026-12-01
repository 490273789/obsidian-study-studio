import { Component, MarkdownRenderer, type App } from "obsidian";
import type { DeckPdfPort } from "../domain/decks/deckPdfExporter";

interface ElectronSaveDialogResult {
	canceled: boolean;
	filePath?: string;
}

interface ElectronDialog {
	showSaveDialog(
		browserWindow: ElectronBrowserWindow,
		options: {
			title: string;
			defaultPath: string;
			filters: Array<{ name: string; extensions: string[] }>;
			properties: string[];
		},
	): Promise<ElectronSaveDialogResult>;
}

interface ElectronWebContents {
	executeJavaScript(code: string): Promise<unknown>;
	setBackgroundThrottling(allowed: boolean): void;
	printToPDF(options: {
		displayHeaderFooter: boolean;
		landscape: boolean;
		pageSize: "A4";
		preferCSSPageSize: boolean;
		printBackground: boolean;
	}): Promise<Uint8Array>;
}

interface ElectronBrowserWindow {
	webContents: ElectronWebContents;
	loadFile(filePath: string): Promise<void>;
	isDestroyed(): boolean;
	destroy(): void;
}

interface ElectronBrowserWindowConstructor {
	new (options: {
		show: boolean;
		width: number;
		height: number;
		backgroundColor: string;
		webPreferences: {
			backgroundThrottling: boolean;
		};
	}): ElectronBrowserWindow;
}

interface ObsidianDesktopWindow extends Window {
	electron?: {
		remote?: {
			BrowserWindow?: ElectronBrowserWindowConstructor;
			dialog?: ElectronDialog;
			getCurrentWindow?: () => ElectronBrowserWindow;
		};
	};
	electronWindow?: ElectronBrowserWindow;
	require?: (id: string) => unknown;
}

interface DesktopPdfRuntime {
	browserWindow: ElectronBrowserWindow;
	dialog: ElectronDialog;
	createBackgroundWindow: () => ElectronBrowserWindow;
	createTemporaryDirectory: () => Promise<string>;
	joinPath: (...parts: string[]) => string;
	removeTemporaryDirectory: (path: string) => Promise<void>;
	writeFile: (filePath: string, data: string | Uint8Array) => Promise<void>;
}

function getDesktopPdfRuntime(sourceDocument: Document): DesktopPdfRuntime {
	const desktopWindow = sourceDocument.defaultView as ObsidianDesktopWindow | null;
	const remote = desktopWindow?.electron?.remote;
	const browserWindow = desktopWindow?.electronWindow ?? remote?.getCurrentWindow?.();
	const dialog = remote?.dialog;
	const BrowserWindow = remote?.BrowserWindow;
	const requireModule = desktopWindow?.require;
	if (!browserWindow || !dialog || !BrowserWindow || !requireModule) {
		throw new Error("The Obsidian desktop PDF runtime is unavailable");
	}

	const fileSystem = requireModule("node:fs/promises") as {
		mkdtemp: (prefix: string) => Promise<string>;
		rm: (path: string, options: { recursive: boolean; force: boolean }) => Promise<void>;
		writeFile: (filePath: string, data: string | Uint8Array) => Promise<void>;
	};
	const path = requireModule("node:path") as {
		join: (...parts: string[]) => string;
	};
	const operatingSystem = requireModule("node:os") as {
		tmpdir: () => string;
	};
	return {
		browserWindow,
		dialog,
		createBackgroundWindow: () =>
			new BrowserWindow({
				show: false,
				width: 794,
				height: 1123,
				backgroundColor: "#ffffff",
				webPreferences: {
					backgroundThrottling: false,
				},
			}),
		createTemporaryDirectory: () =>
			fileSystem.mkdtemp(path.join(operatingSystem.tmpdir(), "wsr-flash-card-pdf-")),
		joinPath: path.join,
		removeTemporaryDirectory: (temporaryPath) =>
			fileSystem.rm(temporaryPath, { recursive: true, force: true }),
		writeFile: fileSystem.writeFile,
	};
}

async function waitForPrintAssets(browserWindow: ElectronBrowserWindow): Promise<void> {
	await browserWindow.webContents.executeJavaScript(
		`(async () => {
			const pendingImages = Array.from(document.images).filter((image) => !image.complete);
			await Promise.race([
				Promise.all(
					pendingImages.map(
						(image) =>
							new Promise((resolve) => {
								image.addEventListener("load", resolve, { once: true });
								image.addEventListener("error", resolve, { once: true });
							}),
					),
				),
				new Promise((resolve) => setTimeout(resolve, 5000)),
			]);
			await document.fonts?.ready;
			await new Promise((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(resolve)),
			);
		})()`,
	);
}

/**
 * Obsidian + Electron adapter for desktop deck PDF export.
 * Loads Node/Electron handles dynamically so mobile plugin loading remains safe.
 */
export function createObsidianDeckPdfPort(
	app: App,
	sourceDocument: Document = activeDocument,
): DeckPdfPort {
	let runtime: DesktopPdfRuntime | null = null;
	let component: Component | null = null;

	const getRuntime = (): DesktopPdfRuntime => {
		runtime ??= getDesktopPdfRuntime(sourceDocument);
		return runtime;
	};

	const getComponent = (): Component => {
		if (!component) {
			component = new Component();
			component.load();
		}
		return component;
	};

	return {
		async chooseSavePath({ title, defaultFileName }) {
			const desktopRuntime = getRuntime();
			const result = await desktopRuntime.dialog.showSaveDialog(
				desktopRuntime.browserWindow,
				{
					title,
					defaultPath: defaultFileName,
					filters: [{ name: "PDF", extensions: ["pdf"] }],
					properties: ["createDirectory", "showOverwriteConfirmation"],
				},
			);
			return result.canceled || !result.filePath ? null : result.filePath;
		},

		getBaseUri: () => sourceDocument.baseURI,

		async renderMarkdown(markdown, sourcePath) {
			const container = sourceDocument.createElement("div");
			try {
				await MarkdownRenderer.render(app, markdown, container, sourcePath, getComponent());
				return container.innerHTML;
			} finally {
				container.remove();
			}
		},

		yieldToUi() {
			const sourceWindow = sourceDocument.defaultView;
			if (!sourceWindow) return Promise.resolve();
			return new Promise<void>((resolve) => {
				sourceWindow.setTimeout(resolve, 0);
			});
		},

		async printHtmlToPdf(html, targetFilePath) {
			const desktopRuntime = getRuntime();
			let pdfWindow: ElectronBrowserWindow | null = null;
			let temporaryDirectory: string | null = null;
			try {
				temporaryDirectory = await desktopRuntime.createTemporaryDirectory();
				const htmlFilePath = desktopRuntime.joinPath(temporaryDirectory, "deck.html");
				await desktopRuntime.writeFile(htmlFilePath, html);

				pdfWindow = desktopRuntime.createBackgroundWindow();
				pdfWindow.webContents.setBackgroundThrottling(false);
				await pdfWindow.loadFile(htmlFilePath);
				await waitForPrintAssets(pdfWindow);
				const pdfData = await pdfWindow.webContents.printToPDF({
					displayHeaderFooter: false,
					landscape: false,
					pageSize: "A4",
					preferCSSPageSize: true,
					printBackground: true,
				});
				await desktopRuntime.writeFile(targetFilePath, pdfData);
			} finally {
				if (pdfWindow && !pdfWindow.isDestroyed()) {
					pdfWindow.destroy();
				}
				if (temporaryDirectory) {
					await desktopRuntime
						.removeTemporaryDirectory(temporaryDirectory)
						.catch(() => undefined);
				}
			}
		},

		dispose() {
			component?.unload();
			component = null;
		},
	};
}
