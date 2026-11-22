import React from "react";
import { AlertCircle } from "lucide-react";
import { FlashcardButton } from "../../../core/ui/primitives/Button";
import type { SentencePracticeFailure } from "../domain/types";
import { isAiConfigFailure } from "../strings/sentencePractice";
import styles from "./SentencePractice.module.scss";

export interface AiErrorBannerProps {
	readonly error: SentencePracticeFailure;
	readonly message: string;
	readonly openAiSettingsLabel: string;
	readonly onOpenAiSettings: () => void;
}

export const AiErrorBanner: React.FC<AiErrorBannerProps> = ({
	error,
	message,
	openAiSettingsLabel,
	onOpenAiSettings,
}) => {
	return (
		<div className={styles.errorBanner} role="alert">
			<div className={styles.errorBannerBody}>
				<AlertCircle size={16} aria-hidden="true" />
				<span>{message}</span>
			</div>
			{isAiConfigFailure(error) && (
				<FlashcardButton variant="secondary" size="sm" onClick={onOpenAiSettings}>
					{openAiSettingsLabel}
				</FlashcardButton>
			)}
		</div>
	);
};
