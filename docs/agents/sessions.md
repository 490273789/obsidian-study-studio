# Session Guide

Read this guide before changing study, practice, spelling, challenge, FSRS scheduling, session results, retry, undo, source reconciliation, or answer presentation.

## Unified lifecycle

`src/features/flashcards/domain/sessions/sessionLifecycle.ts` is the shared plugin-lifetime authority for all session modes:

- Snapshot branch is strictly one of `idle`, `active`, or `result`. Only `active` blocks source synchronization; a retained `result` does not.
- `PracticeSetupSession` (`src/features/flashcards/domain/sessions/practiceSetupSession.ts`) owns setup state, duration estimation, range/count normalization, spelling-unavailable fallback, and `SessionStartRequest` assembly (`act()` / `start()`). View routes/confirmations stay in `FlashcardShell`.
- React consumes immutable snapshots and dispatches actions with revision-bound references; reject stale callbacks.
- Lifecycle transitions persist their write set before publishing state; failures preserve prior lifecycle and persisted data.
- Closing the Obsidian view never ends an active session; only completion, explicit exit (recording partial history after ≥1 answer event without counting as normal completion), or source-change termination does.
- Practice/spelling results are immutable content snapshots; incorrect retry revalidates identities against the current deck index.
- Pure engines and planners under `src/features/flashcards/domain/sessions/` stay free of React, Obsidian APIs, notices, timers, and persistence I/O.

## Source changes during a session

- Session card sets are fixed by stable identity at start: edited/moved identities stay, deleted identities drop from queues (completed answer events remain for history/stats), and newly added cards do not enter.
- If all remaining eligible identities disappear, terminate with the source-change outcome instead of normal completion.
- `SessionLifecycle` subscribes directly to `SessionPersistencePort.subscribeSourceChanges` to reconcile active challenges against cached active-state revisions (absorbing self-commit revision echoes). `CardIdentityContinuity` communicates only through the narrow continuity adapter.
- Interactive intents (`start`/`act`) wait for background reconciliation rather than failing; only concurrent interactive intents return `busy`.

## Study scheduling

`src/features/flashcards/domain/sessions/scheduler.ts` and `src/features/flashcards/domain/sessions/studySessionEngine.ts` own study semantics:

- Ratings 1–5 currently use fixed review intervals in `FIXED_INTERVAL_DAYS` (`0 / 1 / 3 / 12 / 36` days: Again / Hard / Good / Easy / Effortless). Rating 1 (`不会`) re-queues the card in `repeatQueue` for the end of the session; ratings 1–4 are presented as the primary 4-button memory rating grid, while rating 5 (`轻松` / `Effortless`, internal legacy identifiers `ratings.trash`, `scheduler.rateAsGarbage`) is presented as a separate lightweight secondary action scheduling 36 days later. Keep labels, intervals, and shortcuts (`1–4`, `Space` = 3, `5` = 36 days) aligned.
- Undo restores the affected card's scheduling state prior to its last answer event (never queue-only navigation). Preserve `ts-fsrs` serialized field/due-date integrity.

## Practice, spelling, and challenge

- Startup uses domain-owned `SessionStartRequest`, `PracticeSelection`, and `SpellingSelection`; result snapshots expose mode-neutral `SessionRestartOrigin` mapped by `FlashcardShell` via `routes.fromRestartOrigin` so the domain never names `ViewState`.
- Study results offer `practice-lapses` for unique identities rated Again or Hard in that session (runs ordinary practice in study direction, leaves FSRS schedules unchanged, revalidates identities on every start, preserves original set for replay).
- `sessionPlanner.ts` exposes semantic planning entries only (three setup plans, `evaluateSpellingDeckEligibility`, `planSessionQueue`, `planPracticeCardSet`, `planRetryIncorrectSession`); keep sorting/slicing/per-mode helpers private. `practiceSessionEngine.ts` exposes creation, answer, and undo only.
- Spelling eligibility/normalization lives in `src/features/flashcards/domain/cards/spellingWord.ts` (single-line Latin word/phrase, optional single ATX heading or emphasis wrapper); retrieval/correction transitions live in `spellingSessionEngine.ts`. Key spelling progress strictly by stable identity (never position); only the first retrieval attempt counts toward first-try results.

## Answer presentation & shortcuts

`src/features/flashcards/ui/answerPresentationTransition.ts` owns one learner-visible answer transaction per mounted React adapter:

- Serializes input, retains the prior snapshot during commit/feedback delay, and publishes the next snapshot once.
- Publishes `presentedCard` (encounter identity = mode + session key + stable identity + front/back + direction/question mode + per-mode return token, excluding explanation/source location so those edits re-render in place) and `presentationKey` (adds remount-needed phase such as challenge feedback). Spelling keeps correction within its encounter and starts a new one on return to retrieval.
- `cardPresentation` owns answer visibility (study/practice/non-spelling challenge), automatic pronunciation (scoped strictly to study/practice; challenge/spelling keep feedback-only autoplay), manual `pronounce()`, and `setWordLearningDecks()`. New encounters hide the answer and trigger one autoplay when the word becomes visible; explanation/source-only edits keep visibility and never replay.
- `src/features/flashcards/ui/presentation/CardSurface.tsx` is the sole card stack assembly (question, answer, explanation, context menu, mode children, shared `sessionSurfaceFooter`). Views dispatch via `transition.act(action)` and key local state (spelling/challenge input) from `presentedCard.presentationKey` — never invent per-view timers, pending-action flags, or encounter keys.
- `src/features/flashcards/ui/cardPresentationShortcuts.ts` (`bindTransitionCardShortcuts` / `useCardPresentationShortcuts`) owns study/practice/challenge keyboard dispatch, focus lifetime, and event filtering:
    - Initial mount may focus an unclaimed surface; clicking card content focuses it; new card renders do not steal focus from other controls/views.
    - Interactive controls (inputs, buttons, links, `[contenteditable]`) keep native behavior; open dialogs pause card shortcuts; spelling input and setup-page shortcuts stay outside this module.
    - Pass through composing, modified, consumed, or unmapped keys; prevent default on recognized keys (including study `Space` = rating 3, challenge feedback `Space`/`Enter` = continue) and swallow repeats/busy/stale actions without dispatching, reading latest presented state per event.

## Session persistence

Read [the session persistence rule](../../.claude/rules/session-persistence.md) before changing `sessionPersistence.ts`, `sessionCommitFormat.ts`, or `learningRecords.ts`.

## Testing

Add focused tests under `src/features/flashcards/domain/sessions/__tests__/`, `src/features/flashcards/domain/cards/__tests__/`, and `src/features/flashcards/ui/__tests__/`. Prefer driving behavior through `SessionLifecycle`, `AnswerPresentationTransition`, and `bindTransitionCardShortcuts` rather than internal mocks.
