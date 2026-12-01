import { createEmptyCard } from "ts-fsrs";
import { describe, expect, it, vi } from "vite-plus/test";
import type { Deck } from "../../../../../core/shared/types";
import {
	DECK_PDF_PRINT_STYLES,
	exportDeckToPdf,
	type DeckPdfExportLabels,
	type DeckPdfExportProgress,
	type DeckPdfPort,
} from "../deckPdfExporter";

function makeDeck(overrides: Partial<Deck> = {}, cardCount = 2): Deck {
	const cards = Array.from({ length: cardCount }, (_, index) => ({
		id: `card-${index + 1}`,
		front: `## front-${index + 1}`,
		back: `back-${index + 1}`,
		explanation: `explanation-${index + 1}-excluded`,
		fsrsCard: createEmptyCard(),
		sourceFile: "cards/词汇.md",
		indexInFile: index,
	}));
	return {
		id: "cards/词汇.md",
		name: "英语词汇",
		filePath: "cards/词汇.md",
		tag: "#英语",
		cards,
		studyCount: 0,
		lastStudied: null,
		...overrides,
	};
}

const labels: DeckPdfExportLabels = {
	frontColumn: "正面 & <Front>",
	backColumn: "背面",
	cardCount: (count) => `共 ${count} 张`,
	saveDialogTitle: "导出 PDF",
};

function createMemoryPort(
	options: {
		selectedPath?: string | null;
		baseUri?: string;
		onPrint?: (html: string, targetFilePath: string) => Promise<void> | void;
	} = {},
) {
	const renderedInputs: Array<{ markdown: string; sourcePath: string }> = [];
	const printed: Array<{ html: string; targetFilePath: string }> = [];
	const chooseCalls: Array<{ title: string; defaultFileName: string }> = [];
	let yields = 0;
	let disposed = 0;

	const port: DeckPdfPort = {
		async chooseSavePath(request) {
			chooseCalls.push(request);
			return options.selectedPath === undefined ? "/saved/deck.pdf" : options.selectedPath;
		},
		getBaseUri: () => options.baseUri ?? 'app://obsidian/"vault"/',
		async renderMarkdown(markdown, sourcePath) {
			renderedInputs.push({ markdown, sourcePath });
			return `<p>${markdown}</p>`;
		},
		async yieldToUi() {
			yields += 1;
		},
		async printHtmlToPdf(html, targetFilePath) {
			printed.push({ html, targetFilePath });
			await options.onPrint?.(html, targetFilePath);
		},
		dispose() {
			disposed += 1;
		},
	};

	return {
		port,
		renderedInputs,
		printed,
		chooseCalls,
		getYields: () => yields,
		getDisposed: () => disposed,
	};
}

describe("exportDeckToPdf", () => {
	it("returns cancelled when no save path is chosen without rendering or reporting progress", async () => {
		const memory = createMemoryPort({ selectedPath: null });
		const onProgress = vi.fn();

		const result = await exportDeckToPdf(makeDeck(), labels, memory.port, { onProgress });

		expect(result).toEqual({ kind: "cancelled" });
		expect(onProgress).not.toHaveBeenCalled();
		expect(memory.renderedInputs).toHaveLength(0);
		expect(memory.printed).toHaveLength(0);
		expect(memory.getDisposed()).toBe(0);
	});

	it("sanitizes unsafe deck names for default save filenames and preserves or appends .pdf", async () => {
		for (const [deckName, expectedDefault] of [
			[" 英语/词汇:*? ", "英语-词汇---.pdf"],
			["...", "flashcards.pdf"],
			["", "flashcards.pdf"],
		] as const) {
			const memory = createMemoryPort({ selectedPath: "/Users/test/英语词汇" });
			const result = await exportDeckToPdf(makeDeck({ name: deckName }), labels, memory.port);
			expect(memory.chooseCalls[0]?.defaultFileName).toBe(expectedDefault);
			expect(result).toEqual({ kind: "saved", filePath: "/Users/test/英语词汇.pdf" });
		}

		const upperCase = createMemoryPort({ selectedPath: "/Users/test/英语词汇.PDF" });
		expect(await exportDeckToPdf(makeDeck(), labels, upperCase.port)).toEqual({
			kind: "saved",
			filePath: "/Users/test/英语词汇.PDF",
		});
	});

	it("renders only front and back, escapes metadata, embeds styles, and prints HTML", async () => {
		const memory = createMemoryPort();
		const deck = makeDeck({ name: '<script>"Deck"&Name</script>' });

		const result = await exportDeckToPdf(deck, labels, memory.port);

		expect(result).toEqual({ kind: "saved", filePath: "/saved/deck.pdf" });
		expect(memory.renderedInputs).toEqual([
			{ markdown: "## front-1", sourcePath: "cards/词汇.md" },
			{ markdown: "back-1", sourcePath: "cards/词汇.md" },
			{ markdown: "## front-2", sourcePath: "cards/词汇.md" },
			{ markdown: "back-2", sourcePath: "cards/词汇.md" },
		]);

		const html = memory.printed[0]?.html ?? "";
		expect(html).toContain(
			"<title>&lt;script&gt;&quot;Deck&quot;&amp;Name&lt;/script&gt;</title>",
		);
		expect(html).toContain('<base href="app://obsidian/&quot;vault&quot;/">');
		expect(html).toContain(DECK_PDF_PRINT_STYLES);
		expect(html).toContain(
			'<h1 class="flashcard-pdf-title">&lt;script&gt;&quot;Deck&quot;&amp;Name&lt;/script&gt;</h1>',
		);
		expect(html).toContain('<th scope="col">正面 &amp; &lt;Front&gt;</th>');
		expect(html).toContain('<div class="flashcard-pdf-content"><p>## front-1</p></div>');
		expect(html).toContain('<div class="flashcard-pdf-content"><p>back-2</p></div>');
		expect(html).not.toContain("explanation-1-excluded");
		expect(memory.getDisposed()).toBe(1);
	});

	it("reports batched rendering progress every 12 cards and generating phase", async () => {
		const memory = createMemoryPort();
		const progress: DeckPdfExportProgress[] = [];

		await exportDeckToPdf(makeDeck({}, 15), labels, memory.port, {
			onProgress: (item) => progress.push(item),
		});

		expect(progress).toEqual([
			{ phase: "rendering", completed: 0, total: 15 },
			{ phase: "rendering", completed: 12, total: 15 },
			{ phase: "rendering", completed: 15, total: 15 },
			{ phase: "generating", completed: 15, total: 15 },
		]);
		expect(memory.getYields()).toBe(4);
	});

	it("disposes the port in finally when printing fails", async () => {
		const memory = createMemoryPort({
			onPrint: () => {
				throw new Error("Print failed");
			},
		});

		await expect(exportDeckToPdf(makeDeck(), labels, memory.port)).rejects.toThrow(
			"Print failed",
		);
		expect(memory.getDisposed()).toBe(1);
	});
});
