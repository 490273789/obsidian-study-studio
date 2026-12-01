# Architecture Guide

Read this guide for plugin lifecycle, dependency ownership, or changes spanning multiple features. Consult relevant ADRs in `docs/adr/` before changing recorded decisions, and [Module ownership](module-ownership.md) for authority lookup.

## Runtime composition

- Composition root: `src/core/host/main.ts` (`StudyStudioPlugin.onload()`). It creates `WorkbenchStore`, plugin-lifetime `AiService`, and `Workbench` (`src/core/host/workbench.ts`) with modules from `src/features/index.ts`, adds the AI engine settings section, registers the settings tab, and calls `workbench.refresh()`.
- The composition root owns only the settings document, its write queue (`commitSettings(patch)`), shared `AiService` and `WorkbenchStore`, and plugin lifecycle; it never names a feature's views, ribbon, commands, or settings slice.
- Settings slices (`SettingsSlice`) are registered in `src/core/host/settingsSlices.ts`, which projects owner-scoped capabilities so features never receive the global settings document. `Workbench.settingsChanged(previous, next)` refreshes only owners whose slices changed (shared `language` fans out to all owners).
- Features use `defineFeatureLifetime` (`src/core/host/featureLifetime.ts`): `start(host, lifetime)` synchronously acquires owned resources, declares static workbench contributions, registers disposables via `lifetime.own()` / `lifetime.defer()`, and returns an optional refresh callback. Never dispose borrowed dependencies or write per-feature nullable `stop()` state machines.
- `src/core/selectionHelper/` is the workbench-owned selection interaction module running on `WorkbenchModule` without a catalog entry. Features contribute generic `SelectionAction` and `SelectionSlotDefinition` (`acceptsText` + `render`) descriptors through `src/features/index.ts`, without embedding feature lookup rules or reading feature runtimes in core.
- `src/core/ai/` is the shared AI engine registry (`llm`, `asr`, `translation`). Features store only the selected engine ID. `AiService` resolves and executes LLM text-generation requests only (see [AI service interface](../../src/core/ai/types.ts)); non-LLM connection tests enter via narrow tester ports injected from `src/features/index.ts`.
- `src/features/translation/domain/translationExecution.ts` owns translation profile selection, request identity, prompt/thinking rules, and dispatch for both the translator session and video tasks; video passes persisted translation identities across the composition seam without interpreting translation settings. Changing engine kind, provider, model, endpoint, credential reference, prompt, or thinking invalidates that identity (incomplete legacy identities are rejected rather than inferred).
- `src/core/media/transcription/mediaTranscriptionEngine.ts` resolves selected `asr` engines, validates Workspace secrets, and executes transcription for listening practice and video tasks using shared `core/media` protocol validation and fingerprints (fingerprint reads do not require an API key).
- `src/core/host/reactItemView.tsx` mounts view React trees via `createReactItemView`. Closing a view unmounts React and stops pronunciation without ending active sessions. Plugin unload calls `workbench.dispose()`, stopping all features before `AiService`.

## Source layout & layering

- `src/core/`: cross-feature infrastructure (`host`, `settings`, `storage`, `net`, `ai`, `media`, `selectionHelper`, `i18n`, `shared`, `styles`, `ui`).
- `src/features/<id>/`: vertical feature slices (`feature.tsx`, `domain/`, `settings/`, `strings/`, `obsidian/`, `ui/`), composed exclusively in `src/features/index.ts`.
- `domain/` and `settings/` stay pure (no React imports, no Obsidian I/O); `obsidian/` holds Obsidian adapters; `ui/` holds React views; `feature.tsx` owns feature composition.
- `scripts/check-module-boundaries.mjs` enforces: no `obsidian` import from `src/features/flashcards/domain/`, no cross-feature imports outside `src/features/index.ts`, no `core/` → `features/*/ui/` imports, and no external imports of storage-private `sessionCommitFormat`.

## Boundary invariants

- Register feature commands, views, and settings through `WorkbenchHost`: declare identity via `host.catalog(entry)` (flashcards owns the single plugin ribbon as the landing page) and views via `createReactItemView` (never hand-written `ItemView` subclasses).
- Features read settings via `host.settings.read()` (returns shared `language` + own slices) and write via `host.settings.update(patch)` (applied against committed settings at write time; unauthorized keys reject the whole patch). Only flashcards may call `host.settings.setLanguage(language)`.
- To add or change a settings slice, edit the owner's `SettingsSlice` descriptor and register it in `src/core/host/settingsSlices.ts`; never branch in `WorkbenchStore` or read `DEFAULT_SETTINGS` from a normalizer. Settings sections cross the presentation seam as one immutable snapshot plus `invoke`; editors own drafts, persistence, and notices while the shared presentation module owns composition, validation, and stale-generation rejection.
- React renders immutable snapshots and dispatches semantic actions; keep persistence ordering and raw engine state out of React. Extend deep shared interfaces (`DeckHome`, `SessionLifecycle`, `CardIdentityContinuity`, `PronunciationRuntime`) instead of adding parallel managers or pass-through wrappers.
- `WorkbenchStore` publishes a monotonic revision on committed changes and owns atomic `data.json` serialization (settings + cross-device learner state). `cache/deck-index.json` holds rebuildable Markdown-derived card text only.
- Production flashcard persistence enters solely through `createFlashcardPersistence` (`src/features/flashcards/domain/storage/flashcardPersistence.ts`), returning narrow handles (`deckHome`, `sessions`, `continuity`, `tags`). `FlashcardAuthority` / `FlashcardRepository` stay storage-internal and never expose raw document mechanics or partition keys; an external `data.json` replacement atomically rebuilds the snapshot, while local flashcard-settings-only commits update settings/scheduler without re-deserializing learning state.
- Outbound network requests and credential reads go through `src/core/net/` (never call `requestUrl`, `fetch`, or `secretStorage.getSecret` directly from a feature); `requestHostPinned` is the single sanctioned raw-fetch exception. Persist only `SecretStorage` IDs in settings.
- Use `import type` for Obsidian-only or boundary-only types in pure modules and tests whenever runtime loading is unnecessary.
