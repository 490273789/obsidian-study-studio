# Cards, Data, and Identity Guide

Read this guide before changing Markdown card syntax, parsing, indexing, card source edits, persistence, migrations, or stable identities.

## Source and persistence authority

- Markdown notes are authoritative for card content.
- `data.json` (serialized atomically by `WorkbenchStore`) stores settings, FSRS state keyed by stable card identity, study history, spelling progress, deck statistics, and continuity state. It must never store card front/back/explanation text, parsed tags, or a derived deck index.
- `WorkbenchBackups` manages whole-file copies in the plugin’s `backups/` directory. Route snapshots and restores through the store queue. Preserve exact prior content, check for active sessions and pending journals, and recheck both files before restore. A restore publishes an external revision.
- New session journal entries carry a random writer ID per repository lifetime. Use the 32 most recent writer receipts for deduplication. Only legacy entries without a writer use the global `journalSeq`. An I/O failure must leave the journal available for retry.
- `cache/deck-index.json` is local-only (not Sync-tracked) and stores parsed card text, tags, source locations, and snapshots; it must always be rebuildable from Markdown sources.
- Persistence composition lives behind `createFlashcardPersistence` (see [Architecture](architecture.md#boundary-invariants)): never add independent plugin-data writes, drop legacy `flashcardTag` → `flashcardTags` normalization, or reset FSRS state when reparsing/rebuilding the deck index.

## Card format and indexing

`src/features/flashcards/domain/cards/parser.ts` and `src/features/flashcards/domain/cards/cardFormat.ts` define the format; `src/features/flashcards/domain/cards/cardSourceText.ts` is the byte-level editing authority:

- First hashtag in a Markdown note identifies its deck tag (supports Chinese characters, case-insensitive against configured tags); tag-line syntax and `extractFirstTag` live solely in `cardFormat.ts`.
- `??` (own line) separates front and back; optional `::` (own line) starts explanation; `;;` (own line) ends a card.
- Stable identity marker immediately before the front: `<!-- wsr-card-id: <uuid> -->`. Legacy cards without a marker parse as `${filePath}::${index}`, which continuity workflows must never treat as a stable migrated identity.
- Keep vault I/O out of `parser.ts` (`scripts/check-module-boundaries.mjs` forbids `obsidian` imports in `src/features/flashcards/domain/`). Per-file read/parse failures must not block unaffected sources.
- Synchronization (`src/features/flashcards/domain/identity/cardIdentityContinuity.ts`) reports a truthful `DeckContentChange` (`changedDeckIds`, `removedDeckIds`, `tagsChanged`): `FlashcardRepository` reuses unchanged `Deck` objects and skips durable/cache writes when nothing changed, while continuity always builds fresh objects so equal re-syncs remain no-ops.
- `src/features/flashcards/domain/identity/sourceSyntaxCache.ts` bounds syntax cache at 32MB / 2048 entries by default, hits only on identical source content, rejects excess admissions instead of evicting warm entries, removes absent paths via `retain(paths)`, holds no FSRS state, and safely falls back to parsing on misses or rejections.
- In Obsidian scanning, discovery summaries for out-of-deck tagged notes are weakly keyed by file (tags ≤ 128 chars), match path/mtime/size, invalidate on vault edits/renames/deletions/adapter writes or tag-set changes, and never replace full-file reads for source edits, migration previews, or journal recovery.

## Stable identity and source edits

- A vault-wide UUID carries card identity and FSRS state across edits, reorders, and deck moves. Never duplicate marker syntax outside `cardFormat.ts` and `cardSourceText.ts`.
- `cardSourceText.ts` is a pure, deterministic transform owning card add/edit/delete, identity registration, and marker repair with byte fidelity outside the edited block (preserving line endings, tag prefix, blank lines, trailing prose, BOM). `formatCardBlock` requires an explicit newline; semantically identical edits return the original string untouched.
- Deletions remove the block plus one adjacent blank separator (following for the first block, preceding otherwise); additions insert after the last `;;` before trailing prose. Malformed targets fail atomically with `DeckSourceEditException` while preserving untouched invalid regions and trailing unterminated text.
- Route plugin-initiated card edits through `CardIdentityContinuity.prepareEdit()` and `CardIdentityContinuity.change()` rather than mutating Markdown and patching persisted state separately.
- `src/features/flashcards/domain/identity/sourceEditGuard.ts` owns the single editability check shared by cross-feature `sourceEdits.prepare` and `prepareEdit` (pending identity journal blocks both; `prepareEdit` checks fresh source).
- The Obsidian edit guard always reads the target and enumerates all other Markdown files, including untagged ones. Reuse only marker IDs from event-tracked files with matching path, mtime and size. Abort a check invalidated mid-scan.
- `src/features/flashcards/domain/identity/sourceEditTransaction.ts` owns the single write transaction: fresh-content `replaceIfUnchanged` followed by synchronization with the edited path marked authoritative (recovering any pending journal first).
- `cardIdentityContinuity.ts` owns synchronization, explicit legacy migration, duplicate repair, ambiguous successor resolution, resumable journals, and session reconciliation. Never guess successors from content similarity or position; affected sources keep their last-known-good deck state until explicit repair finishes.

## Compatibility boundaries & tests

Treat `src/core/storage/workbenchStore.ts`, `parser.ts`, `cardFormat.ts`, `cardSourceText.ts`, `cardIdentityContinuity.ts`, and `src/features/flashcards/obsidian/continuityAdapters.ts` as compatibility boundaries.

Test final Markdown output, identity/state preservation, journal recovery, and unaffected-source isolation under `src/features/flashcards/domain/cards/__tests__/`, `src/features/flashcards/domain/identity/__tests__/`, `src/core/storage/__tests__/`, and `src/core/host/__tests__/`.
