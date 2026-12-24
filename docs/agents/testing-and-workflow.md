# Testing and Workflow Guide

Read this guide when choosing validation, editing build/release files, deploying, or preparing commits.

## Toolchain & scripts

- Stack: TypeScript, React, Obsidian API, Vite Plus (`vite.config.ts`), `ts-fsrs`. Run commands from the repo root with `pnpm` (pinned in `package.json`, Node pinned in `.node-version`). Keep managed Vite catalog entries in `pnpm-workspace.yaml` when updating Vite Plus.
- Always invoke `package.json` scripts via `pnpm`: bare `vp dev` starts a web server, and bare `vp build` / `vp test` skip pre/post steps (`pnpm run typecheck` enables `sass-content-mapper` via `tsrs --runExternalCode`; `pnpm test` also runs `scripts/verify-commit-msg.test.mjs`).
- For Vite+ configuration or toolchain troubleshooting, consult local docs at `node_modules/vite-plus/docs`, use `vp toolchain` / `vp env doctor` for version/environment diagnostics, and use `vpx <file>` for ad-hoc TypeScript scripts instead of adding `tsx`/`ts-node`.
- `pnpm run deploy` builds and copies artifacts to the maintainer's iCloud vault — never run it unless explicitly asked.

## Editing & generated artifacts

- Edit TypeScript/React under `src/` and styles under `src/core/styles/` or feature `*.module.scss`; regenerate root `main.js` and `styles.css` with `pnpm run build` when distributable artifacts are needed (never hand-edit them).
- Touch `manifest.json` and `versions.json` only for an intentional release task via `pnpm release <patch|minor|major>` (never call `pnpm run version` directly).
- Preserve local formatting (tabs, explicit interfaces/types, named helpers) and avoid dependency/lockfile churn outside scope.

## Validation

Run `pnpm run build` at minimum after any code change, then add checks by risk and report every command executed plus any manual check left incomplete:

| Change                                                                                                | Required validation                                            |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Domain, parser, identity, storage, sessions, scheduling, spelling, pronunciation, presentation models | Focused tests or `pnpm test`, plus `pnpm run build`            |
| TypeScript/React patterns, Obsidian API usage, shared modules, or broad/formatting edits              | `pnpm run check`                                               |
| Pre-commit / full confidence pass                                                                     | `pnpm run check:all` and `pnpm run build`                      |
| Style-only                                                                                            | `pnpm run build` + visual check (no new test required)         |
| Settings tab                                                                                          | `pnpm run build` + verify pane is not blank when feasible      |
| Pronunciation                                                                                         | Tests/build + report local voice / unavailable state exercised |
| PDF export                                                                                            | Tests/build + report whether a real desktop PDF was inspected  |

Keep focused tests in the affected module's `__tests__/` directory, testing pure logic and public deep-module interfaces (explicit mocks where React/Obsidian runtime is needed).

### Stability regression checks

- Run `STUDY_STUDIO_LARGE_VAULT=1 pnpm run test:watch --run performancePaths identityIndex` for 20,000 synthetic notes with 100,000 markers and a separate 100-deck, 100,000-card learning run. Assert file reads and writes. Use timings for local comparisons only.
- In a disposable vault, create a manual backup, change the language, preview and cancel, then confirm and undo. Check that Markdown files are identical. With a truncated test data file, verify recovery mode and re-enable after restoring.
- On mobile, background or terminate after an answer and reopen. With a second device, sync a different card while the first device is offline. Confirm both answers survive once and that a stale restore preview refuses to overwrite newer synced data.

## Commits and releases

- Follow Conventional Commits (`<type>(<scope>): <subject>`, imperative, no trailing period) enforced with pre-commit checks via `scripts/setup-hooks.mjs` and `scripts/verify-commit-msg.mjs` (check that script for valid types and recommended scopes).
- `pnpm release <patch|minor|major>` runs `scripts/version-bump.mjs` to sync `package.json`, `manifest.json`, and `versions.json`, and creates the release commit and tag (do not add a second release commit).
