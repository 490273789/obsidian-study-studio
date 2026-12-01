# Deck PDF Export Guide

Read this guide before changing deck PDF content, rendering, file naming, Electron integration, progress, or cleanup.

- Keep printable HTML assembly, print styling, filename sanitization, batched progress reporting, and `DeckPdfPort` in pure domain `src/features/flashcards/domain/decks/deckPdfExporter.ts`.
- Keep Obsidian `MarkdownRenderer` / `Component` lifecycle, Electron capability detection, save dialogs, hidden background-window printing, and temp-dir cleanup in `src/features/flashcards/obsidian/deckPdfAdapter.ts` (`createObsidianDeckPdfPort`).
- PDF export is desktop-only even though the plugin supports mobile: preserve runtime capability checks, user-facing mobile rejection, and lazy Electron/Node loading (no top-level Electron/Node imports).
- Render card content with Obsidian `MarkdownRenderer` (never raw HTML injection) and preserve batched rendering/progress for large decks.
- `DeckHome` owns single-flight export activity and captures an immutable deck snapshot at export start; do not move export activity into React-local state.
- Preserve save cancellation semantics and temporary resource cleanup across success, cancellation, and failure.

Test pure `exportDeckToPdf` via an in-memory `DeckPdfPort` under `src/features/flashcards/domain/decks/__tests__/` and adapter capability/cleanup under `src/features/flashcards/obsidian/__tests__/`. State whether a real desktop PDF was manually exported and inspected.
