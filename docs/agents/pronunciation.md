# Pronunciation Guide

Read this guide before changing pronunciation settings, playback, spelling autoplay, or local voice selection.

## Runtime authority

`src/features/flashcards/domain/pronunciation/pronunciationRuntime.ts` is a plugin-lifetime service owned by `src/features/flashcards/feature.tsx` and injected into views:

- Its immutable snapshot is the in-process authority for committed pronunciation settings, management activity, voice capability, and playback state. UI and settings adapters must consume this interface rather than creating a second runtime or mirroring/mutating settings locally.
- `configure()` persists through `host.updateSettings({ pronunciation })` (serialized at the composition root) before publishing the committed snapshot, and cancels active playback.

## Voice capability and playback

Pronunciation uses the platform's local `SpeechSynthesis` engine only:

1. Select a local English `SpeechSynthesisVoice` (matching preferred accent if set, else default local English, else any local English voice).
2. If no local English voice is installed, report unavailable (`not-configured`).

- Stop playback on card/session change, view close, consumer unmount, or configuration change; dispose `voiceschanged` listeners on plugin unload.
- Spelling autoplay reads the same runtime snapshot as manual playback and delegates presentation timing to `AnswerPresentationTransition`.

Add focused tests under `src/features/flashcards/domain/pronunciation/__tests__/` (and `sessions/__tests__/` or `ui/__tests__/` for spelling integration).
