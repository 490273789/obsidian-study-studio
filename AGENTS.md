# Study Studio Agent Guide

`StudyStudio` — an Obsidian English-learning workbench for Chinese-speaking learners (flashcards, dictionary, AI translation, listening practice, video shadowing, sentence practice).

- Edit source under `src/`; root `main.js` and `styles.css` are generated artifacts (`pnpm run build`).
- Markdown notes are authoritative for user content (cards, favorites, sentence logs). `data.json` holds Sync-tracked settings and learner state; `cache/deck-index.json` is a local rebuildable deck index.

## Working rules

- Reply in Chinese unless the user requests another language.
- Use Obsidian APIs for vault, views, settings, notices, secrets, network, and Markdown rendering across desktop and mobile.
- Consult Context7 first for library, framework, Obsidian API, or CLI syntax and behavior questions.
- Read large generated or data files (`main.js`, `styles.css`, `data*.json`) only via targeted searches or bounded reads.
- Run `pnpm run build` at minimum after code changes; use `pnpm` scripts rather than bare `vp dev`/`build`/`test`.
- Only commit, bump versions, push, release, or deploy when the user explicitly asks.

## Task guides

Read only the matching guide(s) under `docs/agents/` before changing behavior:

- Architecture, lifecycle, settings slices, AI engines, translation, selection helper, cross-module boundaries → `docs/agents/architecture.md` (and `docs/agents/module-ownership.md` for authority lookup)
- Cards, Markdown syntax, parsing, source edits, persistence, migration, stable identity → `docs/agents/cards-data-and-identity.md`
- Sessions, study, practice, spelling, challenge, scheduling, undo, answer presentation, session persistence → `docs/agents/sessions.md`
- Pronunciation, autoplay, local voices → `docs/agents/pronunciation.md`
- Listening practice, materials, subtitles, ASR transcription → `docs/agents/audio-practice.md`
- Video player, floating window, shortcuts, queue, shadowing, video subtitles → `docs/agents/video-player.md`
- Dictionary, online/local sources, compiled-v2 packages, sandbox, favorites, lookup assistant → `docs/agents/dictionary.md`
- Sentence practice, AI grading, Markdown practice logs → `docs/adr/0012-sentence-practice-markdown-log.md`
- UI, React views, `FlashcardShell`, routes, settings tab, modals, i18n, SCSS/CSS Modules → `docs/agents/ui-and-obsidian.md`
- PDF export (desktop-only deck export) → `docs/agents/pdf-export.md`
- Workflow, toolchain, validation matrix, formatting/lint, commits, releases, deploy → `docs/agents/testing-and-workflow.md`
- Issues, specs, triage labels (GitHub `gh`) → `docs/agents/issue-tracker.md`
- Domain vocabulary & ADRs → `docs/agents/domain.md` (`GLOSSARY.md`, `docs/adr/`)
