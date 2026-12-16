# Study Studio

An Obsidian English-learning plugin for Chinese-speaking learners.

## Working rules

- Edit source under `src/`. Root `main.js` and `styles.css` are generated.
- Use Obsidian APIs for platform integration across desktop and mobile.
- Read large artifacts and user data (`main.js`, `styles.css`, `data*.json`) only through targeted searches or bounded reads.
- Use `pnpm` scripts instead of bare `vp dev`, `vp build`, or `vp test`.
- After code changes, run `pnpm run build` and follow the validation matrix in `docs/agents/testing-and-workflow.md`.
- Commit, bump versions, push, release, or deploy only on explicit request.

## Data ownership

- Markdown notes are authoritative for cards, favorites, and sentence logs.
- `data.json` stores Sync-tracked settings and learner state.
- `cache/deck-index.json` is local and rebuildable.

## Task guides

Read relevant guides before making changes. Bare filenames refer to `docs/agents/`. Follow cross-references as needed.

- Architecture, lifecycle, settings slices, AI, translation, selection helper → `architecture.md`
- Module boundaries and ownership → `module-ownership.md`
- Cards, parsing, persistence, migration, identity → `cards-data-and-identity.md`
- Sessions, scheduling, spelling, challenges, answer presentation → `sessions.md`
- Pronunciation and autoplay → `pronunciation.md`
- Listening practice, audio subtitles, ASR → `audio-practice.md`
- Video player, subtitles, shadowing → `video-player.md`
- Dictionary, lookup, favorites → `dictionary.md`
- Sentence practice, grading, logs → `docs/adr/0012-sentence-practice-markdown-log.md`
- UI, routes, settings tab, i18n, styles → `ui-and-obsidian.md`
- Flashcard page design and refactors → `flashcard-ui.md` (use the redesigned deck home as the visual and interaction standard)
- PDF export → `pdf-export.md`
- Validation, tooling, commits, releases, deployment → `testing-and-workflow.md`
- Issues and specs → `issue-tracker.md`
- Domain terminology and ADRs → `domain.md`
