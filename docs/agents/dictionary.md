# Dictionary Guide

Read this guide before changing anything under `src/features/dictionary/domain/**`, dictionary views/settings, or the compiled-v2 package contract.

## Source and boundary invariants

- Online sources (Youdao, Cambridge, Hujiang, AI) send only the explicit query with independent timeout, size bound, and failure handling. Youdao official and free modes are explicit and never fall back to each other.
- Official Youdao requests cross `src/core/net/youdaoTransport.ts` (endpoint/credential validation, v3 signing, JSON/errorCode classification); dictionary maps failures to `DictionaryError` and keeps dicts/`langType` selection and payload parsing. Free mode keeps its own GET endpoint.
- AI definitions are opt-in per query via `settings.dictionary.ai.configId`; ordinary lookups never trigger AI requests.
- Single-word favorites write only on explicit save to the selected category's Markdown file. Category selection persists immediately; creating a category creates an empty file unless it already exists; editing category path moves its file; deleting a category keeps its file. Path suggestions must not become a general vault content scan.
- Batch favorites ([ADR 0011](../../docs/adr/0011-dictionary-batch-favorites.md)) read one `.txt`/`.md` word list, generate via favorite AI config, and write only to an existing category file while holding its mutex lease throughout (check destination before AI calls, fresh-content save-if-absent per word, skip empty/duplicate/existing words, continue on word failures, stop on target-file failure, keep accepted writes).
- Desktop import reads external MDX/MDD/CSS/JS/EUDIC files and compiles packages under `dictionaries/{id}/compiled-v2/` without copying originals. Mobile only queries synchronized compiled packages and never compiles.
- Eudic image loading uses the outbound port's single host-pinned mode (`credentials: 'omit'`, `redirect: 'error'`, MIME/size/timeout checks, no prefetch, no persistent cache).
- Every untrusted definition, HTML/CSS/script, URL, media resource, and `dic://`/`eures://` navigation goes through `sandbox-document/`: opaque-origin iframe without `allow-same-origin`, versioned `postMessage` protocol, random document ID, and `event.source` checks.
- Sandbox host owns navigation and seeds current theme + `color-scheme` into `srcdoc` before each entry loads (prevents dark-mode white flash); theme changes update via validated messages.
- Preserve lazy worker/WASM initialization, bounded response/memory sizes, checksum verification, path containment, decompression limits, concurrent-read coalescing, and LRU budgets.
- `CompiledDictionaryResources` shares in-flight reads, keeps remote results in-flight only and failures retryable, and rejects pending consumers on close without leaking resources or posting to a terminated worker.
- `DictionaryRuntime` owns and disposes `SharedDictionaryQueryWorker`; `CompiledDictionarySource` attaches via `openSession()` (`SharedDictionaryWorkerSession`: `lookup`, `resolveResource`, `close`), avoiding module-global singletons.

## Compiled package architecture

- `src/features/dictionary/domain/compiled-package/` is the sole authority for compiled-v2 format, manifests, limits, checksums, safe paths, publication, compatibility, and verified reads (`formatVersion = 2`, `engineVersion = "2.0.6"` exact match; never downgrade or best-effort read unknown formats).
- The local dictionary catalog is authoritative for source identity, membership, order, and transactions, and must agree with package facts. Never silently repair disk conflicts; import, cancellation, failure, and settings-save rollback leave existing sources intact and clean staging output.
- On mobile, `LocalDictionaryAdministrationModule` inspects compiled-v2 sync state via `compiled-package/` + Obsidian file adapter under a settings-page lease; catalog identity changes restart checks after transactions settle, and late results cannot overwrite newer/removed entries.
- `LocalDictionaryAdministrationModule` (`domain/local-administration.ts`) persists membership changes against the latest catalog before committing staged files, rolling back files and inverse membership changes on failure (incomplete rollback latches `recovery-incomplete`). Removal atomically marks packages deleted before recursive cleanup and retries failed deletions later while excluding uncommitted removals.
- `createCompiledPackageStorage` (`domain/compiled-package/storage.ts`, receiving desktop root resolution from `feature.tsx`) owns batch exclusive directories, worker compilation, manifest/checksum verification, atomic package publication, and rollback cleanup (waits for all directory attempts; cancellation must not mask `recovery-incomplete`). Catalog commits receipts only after settings persist.
- `sandbox-storage.json` is an adjacent bounded compatibility object (≤ 128 keys, ≤ 16,384 chars/value, ≤ 256 KiB JSON), not part of the deterministic package.

## Layering & UI presentation

- Pure parsing, normalization, and planning stay free of React and vault I/O; `src/features/dictionary/feature.tsx` plus `DictionaryView.tsx`, `DictionaryFavoriteView.tsx`, `modals.ts`, and `settingsEditor.ts` own Obsidian boundaries, settings writes (`host.settings.update({ dictionary })`), and `SecretStorage` IDs (`appKeySecretId`/`appSecretSecretId` only — never persist secret values).
- UI copy belongs in `src/features/dictionary/strings/dictionary.ts`; styles use colocated `*.module.scss` files with `--fc-*` and Obsidian theme tokens (do not append feature view styles to `src/core/styles/index.scss`).
- `src/features/dictionary/ui/resultPresentation/DictionarySectionContent.tsx` is shared by `DictionaryView` and `LookupAssistantCard`.
- `src/features/dictionary/domain/lookupAssistantSession.ts` (`LookupAssistantSession`) owns selection filtering/ordering, normalized drafts, and `DictionaryQuerySession` lifecycle; `LookupAssistantCard.tsx` is a thin subscriber. Lookup assistant preferences (`openMainShortcut`, `selectedDictionaries`, `dictionaryOrder`) live under `dictionary.lookupAssistant` (migrated from legacy `selectionPopup.*` on load) and are read/written inside `src/features/dictionary/feature.tsx` (contributed into the Selection Helper settings page via `SelectionSlotDefinition.contributeSettings`), never injected from `selectionPopup` or forwarded through `SelectionActionContext`/`SelectionSlotProps`.

## Favorite categories, session & presentation

- `src/features/dictionary/domain/favorite-categories.ts` (`FavoriteCategoryManager`) owns category CRUD, vault file coordination, path suggestions, and the shared file mutex (`runExclusive`) used by single-word and batch saves.
- `src/features/dictionary/domain/favoriteSession.ts` (`DictionaryFavoriteSession`) owns word draft state, AI generation, lookup, and single-word saves, delegating category storage/locks to `FavoriteCategoryManager`. `settingsEditor.ts` and `FavoriteCategoryModal` talk to `FavoriteCategoryManager` directly.
- `src/features/dictionary/obsidian/favoritePresentation.ts` (`DictionaryFavoritePresentation`) coordinates shared modal/sidebar presentation:
    - Modal and sidebar share one draft (reopening same word keeps edits; another word loads that word; last open request wins even out of order).
    - Sidebars hold view-acquisition leases (authoritative over host leaf membership). Opening a sidebar must succeed before closing an existing modal; closing one surface preserves the draft while another stays open, and closing the last resets the draft and cancels AI generation.
    - Successful saves close the modal (even when saved from a shared sidebar) while sidebars retain the result; failed saves, existing-favorite loads, and AI generation keep the modal open.

## Validation

- Keep pure-logic unit tests under `src/features/dictionary/domain/__tests__/` (Vitest `node` environment) and test shared favorite sequences through `DictionaryFavoritePresentation`.
- Run `pnpm dictionary:engine` only after changing `crates/dictionary-engine/**` or WASM bindings, and verify the four artifacts under `src/features/dictionary/domain/engine/` updated as expected.
- Worker, WASM, sandbox, network, and import behavior are not covered by unit tests: verify manually and report what was exercised.
