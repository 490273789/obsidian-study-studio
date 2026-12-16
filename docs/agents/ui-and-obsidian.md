# UI and Obsidian Guide

Read this guide before changing React UI, deck home behavior, Obsidian view/settings adapters, localization, modals, or CSS.

For flashcard pages and dialogs, follow the [flashcard UI standard](flashcard-ui.md). Compare the result with the deck home at the same pane width and theme.

## React and Obsidian boundaries

- Keep React components functional and organized by layer without barrel re-exports (import leaf modules directly): shared UI primitives under `src/core/ui/primitives/` (colocated `.scss`), feature views under `src/features/<id>/ui/` (colocated `*.module.scss`).
- Declare Obsidian views via `createReactItemView` in `src/features/<id>/feature.tsx` (never add an `ItemView` subclass); register feature identity/commands via `host.catalog(...)` (see [Architecture](architecture.md#boundary-invariants)).
- `FlashcardApp` (`src/features/flashcards/ui/FlashcardApp.tsx`) adapts shared service snapshots and renders one view-local `FlashcardShell` snapshot (`src/features/flashcards/ui/flashcardShell.ts`, owning routes, deck-removal closure, root confirmations, card editing interaction, and transition direction). Neither is a second authority for deck, session, identity, or pronunciation state.
- `src/features/flashcards/ui/routes.tsx` is the single route authority (`ViewState`, row table, `resolvePage` with home fallback when deck/plan/card data is missing, `challenge-setup` as landing overlay). Do not add route template strings or page switches back to `FlashcardShell`.
- `FlashcardShell.resolveTransition` selects `forward`/`backward`/`replace` by resolved page; `FlashcardApp` keys one wrapper by page (`--fc-motion-page-enter: none` prevents double animation) and honors `prefers-reduced-motion`. Never change the page key for card progress, settings, or the challenge setup overlay.
- Card encounters, `presentedCard.presentationKey`, `CardSurface.tsx`, and card shortcuts live in `AnswerPresentationTransition` and `cardPresentationShortcuts.ts` (see [Sessions](sessions.md#answer-presentation--shortcuts)).
- Send exit/result actions with the presented lifecycle snapshot reference; navigation cancels stale confirmations and ignores obsolete async UI results; unmount cleanup releases confirmations/ownership without ending the shared session.
- `DeckHome` exposes the home snapshot, `getDeck`, and `record-word-list-visit`; UI never pierces through to `createFlashcardPersistence`. `DeckSettingsModal` stays isolated from `DeckList` using definitions from `src/features/flashcards/settings/studyMeta.ts`.
- Render card Markdown with Obsidian `MarkdownRenderer` (never raw HTML injection). Use shared `src/core/ui/primitives/Modal/` for React overlays and Obsidian `Modal` subclasses for imperative non-React contexts (settings tab, commands).
- Use `lucide-react` for new React icons, keep controls keyboard-friendly, keep copy Chinese-first through `src/core/i18n/` (or feature `strings/`), and verify the settings tab is not blank after settings-tab changes when manual Obsidian testing is feasible.

## Styling

- Hybrid SCSS architecture: global layers in `src/core/styles/index.scss` (sole global entry imported by `main.ts`, keeping cascade order: base tokens/mixins, settings, layout, primitives, motion, responsive), primitives in `src/core/ui/primitives/`, and feature views as colocated `*.module.scss` imported directly by TSX (never `@use`d in `index.scss`).
- Reuse `src/core/styles/layout.scss` (`fc-page*`, `fc-panel*`), existing mode-aware `--fc-*` tokens from `base.scss` and `palettes.scss` (`--fc-font-2xs` only for `<kbd>` and micro badges). Avoid inline-style proliferation, parallel token systems, direct host theme colors, or hard-coded component palettes (except dedicated immersive dark consoles like `VideoPlayer`).
- Follow the [control sizing standard](../../src/core/styles/README.md#间距与尺寸) for buttons, inputs, selects, and local size overrides (desktop heights follow component content/density without a universal 38px constraint; coarse-pointer targets ≥ 40 × 40px).
- Preserve touch targets, keyboard focus (`fc-focus-ring`), `prefers-reduced-motion`, responsive layouts, and light/dark contrast. Make the smallest effective fix for visible regressions; add explicit mocks/setup for React or Obsidian tests in Vitest (`node` environment).
