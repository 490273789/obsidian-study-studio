import React, { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { Notice } from "obsidian";
import type {
	PronunciationFailureReason,
	PronunciationRuntime,
	PronunciationSnapshot,
} from "../../../domain/pronunciation";
import { normalizePronunciationText } from "../../../domain/pronunciation";
import { useFlashcardI18n } from "../../../strings/context";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";

interface PronunciationButtonProps {
	text: string;
	shortcut?: string | null;
}

interface PronunciationButtonRuntimeProps extends PronunciationButtonProps {
	runtime: PronunciationRuntime;
}

/**
 * Snapshot fields that can change whether a text is speakable.
 */
function getAvailabilityKey(text: string, snapshot: PronunciationSnapshot): string {
	return JSON.stringify([
		text,
		snapshot.voicesLoaded,
		snapshot.hasLocalEnglishVoice,
		snapshot.settings,
	]);
}

export const PronunciationButton: React.FC<PronunciationButtonRuntimeProps> = ({
	text,
	shortcut = "R",
	runtime,
}) => {
	const { t } = useFlashcardI18n();
	const subscribe = useCallback((listener: () => void) => runtime.subscribe(listener), [runtime]);
	const getSnapshot = useCallback(() => runtime.getSnapshot(), [runtime]);
	const snapshot = useSyncExternalStore(subscribe, getSnapshot);
	const normalizedText = normalizePronunciationText(text);
	const [availability, setAvailability] = useState({
		text: "",
		available: false,
	});

	const availabilityKey = getAvailabilityKey(normalizedText, snapshot);

	useEffect(() => {
		const controller = new AbortController();
		void runtime
			.canSpeak(normalizedText)
			.then((canSpeak) => {
				if (!controller.signal.aborted) {
					setAvailability({
						text: normalizedText,
						available: canSpeak,
					});
				}
			})
			.catch(() => {
				if (!controller.signal.aborted) {
					setAvailability({
						text: normalizedText,
						available: false,
					});
				}
			});
		return () => {
			controller.abort();
		};
	}, [normalizedText, availabilityKey, runtime]);

	const isResolved = availability.text === normalizedText;
	if (!isResolved) return null;

	const label = t("pronunciation.play", { word: normalizedText });
	if (!availability.available) {
		const unavailableLabel = t("pronunciation.notConfigured");
		return (
			<FlashcardButton
				preset="icon"
				icon={VolumeX}
				iconSize={15}
				className="flashcard-pronunciation-button is-unavailable"
				aria-label={unavailableLabel}
				title={unavailableLabel}
				disabled
			/>
		);
	}

	const isSpeaking = snapshot.speakingText === normalizedText;

	return (
		<FlashcardButton
			preset="icon"
			icon={Volume2}
			iconSize={15}
			className={`flashcard-pronunciation-button ${isSpeaking ? "is-speaking" : ""}`}
			aria-label={label}
			title={shortcut ? `${label} (${shortcut})` : label}
			aria-pressed={isSpeaking}
			onClick={(event) => {
				event.currentTarget
					.closest<HTMLElement>(".flashcard-study")
					?.focus({ preventScroll: true });
				void runtime
					.speak(normalizedText, "manual")
					.then((outcome) => {
						if (outcome.status === "failed" || outcome.status === "unavailable") {
							new Notice(getFailureMessage(outcome.reason, t));
						}
					})
					.catch(() => new Notice(t("pronunciation.failed")));
			}}
		/>
	);
};

function getFailureMessage(
	reason: PronunciationFailureReason,
	t: ReturnType<typeof useFlashcardI18n>["t"],
): string {
	switch (reason) {
		case "not-configured":
			return t("pronunciation.notConfigured");
		default:
			return t("pronunciation.failed");
	}
}
