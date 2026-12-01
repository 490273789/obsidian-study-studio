# Deck PDF Export Guide

Read this guide before changing deck PDF content, rendering, file naming, Electron integration, progress, or cleanup.

- Keep printable HTML assembly, print styling, file-name sanitization, batched progress reporting, and the `DeckPdfPort` seam in the pure domain module `src/features/flashcards/domain/decks/deckPdfExporter.ts`.
- Keep Obsidian `MarkdownRenderer` / `Component` lifecycle, Electron capability detection, save dialogs, hidden background-window printing, and temporary-directory cleanup in `src/features/flashcards/obsidian/deckPdfAdapter.ts` (`createObsidianDeckPdfPort`).
- PDF export is desktop-only even though the plugin itself supports mobile. Preserve runtime capability checks and user-facing rejection on mobile.
- Avoid top-level Electron or Node imports that could break plugin loading on mobile.
- Render card content with Obsidian `MarkdownRenderer`; do not inject raw card HTML.
- Preserve batched rendering and progress callbacks for large decks.
- `DeckHome` owns single-flight export activity and captures an immutable deck snapshot at export start. Do not move export activity back into React-local state.
- Preserve save cancellation semantics and cleanup for success, cancellation, and failure.

Add or update focused tests under `src/features/flashcards/domain/decks/__tests__/` (pure `exportDeckToPdf` tests via an in-memory `DeckPdfPort`) and `src/features/flashcards/obsidian/__tests__/` (adapter capability and resource-cleanup tests). Run the relevant tests and `pnpm run build`, and state whether a real desktop PDF was manually exported and inspected.
