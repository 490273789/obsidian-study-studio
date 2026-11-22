# Cards, Data, and Identity Guide

Read this guide before changing Markdown card syntax, parsing, indexing, card source edits, persistence, migrations, or stable identities.

## Source and persistence authority

- The user's Markdown notes are authoritative for card content.
- `WorkbenchStore` owns atomic disk serialization for `data.json` and settings slices, while `FlashcardRepository` owns persisted learning state and the local deck-index cache. `data.json` contains settings, FSRS state keyed by stable card identity, study history, spelling progress, deck statistics, and card-identity continuity state. It must not contain card front/back/explanation text, parsed tags, or a full derived deck index.
- `cache/deck-index.json` is local-only and may contain parsed card text, tags, source locations, and source snapshots. It is not Sync-tracked and must always be recoverable by scanning Markdown sources.
- Persist settings through `WorkbenchStore.saveSettings()`, and learning state through the `sessions` / `continuity` handles returned by `createFlashcardPersistence`. Production code composes persistence only through that factory; the storage implementation owns the semantic persistence choreography through its `FlashcardAuthority` seam: callers never name the `learning` partition, raw document variants, or cache ordering. Do not add independent plugin-data writes; WorkbenchStore's write queue still owns disk serialization and external Sync reloads.
- Preserve backward-compatible normalization in `loadSettings()`, including legacy `flashcardTag` to `flashcardTags` migration.
- Preserve FSRS card state when reparsing or rebuilding a deck index.

## Card format and indexing

`src/features/flashcards/domain/cards/parser.ts` and `src/features/flashcards/domain/cards/cardFormat.ts` define the format; `src/features/flashcards/domain/cards/cardSourceText.ts` is the byte-level editing authority:

- The first hashtag in a Markdown file identifies its deck tag; matching supports Chinese characters and is case-insensitive against configured tags.
- `??` on its own line separates front and back.
- Optional explanation begins after `::` on its own line.
- `;;` on its own line ends a card.
- A stable identity marker immediately before the front is `<!-- wsr-card-id: <uuid> -->`.
- Legacy cards without a marker may still parse with `${filePath}::${index}`, but continuity workflows must not treat that positional ID as a stable migrated identity.

Vault scanning reads file snapshots in the Obsidian adapter and delegates synchronization, tag discovery, and deck index construction to `src/features/flashcards/domain/identity/cardIdentityContinuity.ts`. Keep vault I/O out of the pure parser: `parser.ts` parses content only, while tag-line syntax and `extractFirstTag` live in `cardFormat.ts` as the single definition. The flashcards domain is not allowed to import `obsidian` (`deckPdfExporter.ts` is the documented PDF exception); `scripts/check-module-boundaries.mjs` enforces this. Per-file failures must not prevent unaffected sources from being indexed.

Synchronization reports a truthful `DeckContentChange` (`changedDeckIds`, `removedDeckIds`, `tagsChanged`) alongside its outcome. That summary is the cache-invalidation contract: `FlashcardRepository` reuses previous `Deck` objects for unchanged ids and skips durable writes/cache rebuilds when nothing changed; continuity itself always builds fresh deck objects, so a fresh-but-equal synchronization is still a no-op. The bounded source cache is `src/features/flashcards/domain/identity/sourceSyntaxCache.ts`: 32MB / 2048 entries by default, hits only when source content is identical, rejects excess admissions instead of evicting warm entries (scan order stays stable), and `retain(paths)` removes sources absent from the current scan. It contains no FSRS state; every synchronization combines syntax with the currently loaded learning state and still performs global identity checks. Keep authoritative reads, fresh-content write checks, and journal recovery intact. A miss, rejected admission, or new runtime must safely fall back to parsing.

On normal synchronization, the Obsidian adapter may return a discovery summary for a tagged note outside the configured deck sources. The domain supplies the syntax calculation. The adapter keeps up to 2048 summaries with tags of up to 128 characters, and rereads sources beyond those limits. Cache hits match the file object, path, modification time, and size. Vault edits, renames, deletions, and writes through the adapter invalidate affected summaries. Changing the normalized configured tag set clears summaries, and every scan classifies notes using the current configuration. Source edits and migration previews continue to read the target Markdown in full. Journal recovery receives full file snapshots.

## Stable identity and source edits

- A vault-wide UUID carries card identity and learning state across content edits, reorder, and moves between decks.
- Never copy marker syntax into feature code. Use `src/features/flashcards/domain/cards/cardFormat.ts` and `src/features/flashcards/domain/cards/cardSourceText.ts`.
- `cardSourceText.ts` owns every card-source write: card add/edit/delete, identity registration during synchronization/migration, and marker repair. It is a pure text transform: no I/O, no state, identity generation injected by the caller. Its contract is byte fidelity — everything outside the edited block (line endings, tag prefix, blank lines, prose after the last card, BOM) is preserved; the edited block is canonical and uses that block's own line ending. `formatCardBlock` requires an explicit newline so no caller can silently normalize a source.
- Delete removes the block plus one adjacent blank separator (following for the first block, preceding otherwise); additions insert after the last `;;` and before trailing prose. A semantically identical edit returns the original string, so saving an unchanged card does not rewrite the file or trigger Sync.
- Malformed targets fail atomically with the existing `DeckSourceEditException` vocabulary; untouched invalid regions and a trailing unterminated region are preserved.
- Route plugin-initiated card add/edit/delete actions through `CardIdentityContinuity.change()` and pre-check editability via `CardIdentityContinuity.prepareEdit()`; card syntax and reserved-marker validations belong authoritatively to the domain layer. Do not mutate Markdown and then patch persisted cards separately.
- `domain/identity/sourceEditGuard.ts` owns the single source-editability decision. Both `sourceEdits.prepare` (cross-feature whole-source edits) and `prepareEdit` (card-identity edits) cross it, so journal, managed tag, legacy, last-known-good, duplicate identity and fresh-source rules cannot drift. A pending identity journal blocks both prepares; `prepareEdit` reads the fresh source and only resolves cards that still exist there.
- `domain/identity/sourceEditTransaction.ts` owns the single write transaction: fresh-content `replaceIfUnchanged`, then one synchronization with the edited path authoritative. The path must be passed because the configured-tag list can miss a source whose metadata is stale; the sync still scans every configured source. Both `sourceEdits.change` and `change()` recover a pending journal first and then commit through this transaction.
- Synchronization, explicit legacy migration, duplicate repair, ambiguous successor resolution, resumable journals, and session reconciliation belong to `src/features/flashcards/domain/identity/cardIdentityContinuity.ts`.
- Do not guess identity successors from content similarity or position. Conflicts and ambiguities require the existing explicit repair workflow.
- Affected sources retain their last-known-good deck state until repair completes. Preserve fresh-content checks, per-source atomic writes, single-writer behavior, and resumable recovery.
- Pronunciation secret values never belong in persisted plugin data. Only `SecretStorage` IDs may appear in settings.

## High-risk files and tests

Treat these files as compatibility boundaries:

- `src/core/storage/workbenchStore.ts`
- `src/features/flashcards/domain/cards/parser.ts`
- `src/features/flashcards/domain/cards/cardFormat.ts`
- `src/features/flashcards/domain/cards/cardSourceText.ts`
- `src/features/flashcards/domain/identity/cardIdentityContinuity.ts`
- `src/features/flashcards/obsidian/continuityAdapters.ts`

Add or update focused tests under `src/features/flashcards/domain/cards/__tests__/`, `src/core/storage/__tests__/`, `src/features/flashcards/domain/identity/__tests__/`, and `src/core/host/__tests__/` as applicable. Test final Markdown, identity/state preservation, recovery behavior, and unaffected-source behavior—not only helper return values.
