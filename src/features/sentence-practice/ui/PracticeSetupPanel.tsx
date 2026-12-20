import React from "react";
import { AlertCircle, LoaderCircle, Sparkles, X } from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import { FlashcardButton } from "../../../core/ui/primitives/Button";
import { FlashcardSelect } from "../../../core/ui/primitives/Select";
import { FlashcardCheckbox } from "../../../core/ui/primitives/Checkbox";
import { FlashcardInput, FlashcardTextarea } from "../../../core/ui/primitives/Input";
import type {
	SentencePracticeConfigPatch,
	SentencePracticeDraftConfig,
	SentencePracticePhase,
} from "../domain/runtime";
import {
	DIFFICULTY_LEVEL_VALUES,
	MAX_QUESTION_COUNT,
	MAX_TARGET_WORDS,
	MIN_QUESTION_COUNT,
	type SentenceDifficulty,
	type SentencePracticeFailure,
} from "../domain/types";
import type { SentencePracticeStrings } from "../strings/sentencePractice";
import { AiErrorBanner } from "./AiErrorBanner";
import styles from "./SentencePractice.module.scss";

interface PracticeSetupPanelProps {
	readonly config: SentencePracticeDraftConfig;
	readonly phase: SentencePracticePhase;
	readonly error: SentencePracticeFailure | null;
	readonly strings: SentencePracticeStrings;
	readonly formatFailure: (failure: SentencePracticeFailure) => string;
	readonly onUpdateConfig: (patch: SentencePracticeConfigPatch) => void;
	readonly onGenerate: () => void;
	readonly onCancel: () => void;
	readonly onOpenAiSettings: () => void;
}

export const PracticeSetupPanel: React.FC<PracticeSetupPanelProps> = ({
	config,
	phase,
	error,
	strings,
	formatFailure,
	onUpdateConfig,
	onGenerate,
	onCancel,
	onOpenAiSettings,
}) => {
	const isGenerating = phase === "generating";
	const vocab = config.parsedVocabulary;
	const parsedCount = vocab.ok
		? vocab.words.length
		: vocab.reason === "too-many"
			? vocab.count
			: 0;
	const isTooManyWords = !vocab.ok && vocab.reason === "too-many";
	const isInvalidToken = !vocab.ok && vocab.reason === "invalid-token";

	const inlineVocabError =
		config.mode === "words" && config.wordsInput.trim().length > 0 && !vocab.ok
			? vocab.reason === "too-many"
				? strings.errors.vocabularyTooMany(vocab.count, vocab.max)
				: vocab.reason === "invalid-token"
					? strings.errors.vocabularyInvalid(vocab.invalidTokens)
					: null
			: null;

	const canGenerate =
		!isGenerating && (config.mode === "free" || (vocab.ok && vocab.words.length > 0));

	const handleTopicKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "Enter" && !event.nativeEvent.isComposing && canGenerate) {
			event.preventDefault();
			onGenerate();
		}
	};

	const renderGenerateControl = () =>
		isGenerating ? (
			<div className={styles.busyGroup}>
				<div className={styles.busyStatus}>
					<LoaderCircle size={15} className={styles.spin} aria-hidden="true" />
					<span>{strings.setup.generating}</span>
				</div>
				<FlashcardButton variant="secondary" size="md" icon={X} onClick={onCancel}>
					{strings.setup.cancelGenerate}
				</FlashcardButton>
			</div>
		) : (
			<FlashcardButton
				variant="primary"
				size="md"
				icon={Sparkles}
				disabled={!canGenerate}
				onClick={onGenerate}
				data-generate
				className={styles.generateBtn}
			>
				{config.mode === "free" || parsedCount > 0
					? strings.setup.generateCount(
							config.mode === "free" ? config.questionCount : parsedCount,
						)
					: strings.setup.generate}
			</FlashcardButton>
		);

	return (
		<section className={styles.setupSection} aria-label={strings.title}>
			<div className={cls("fc-panel", styles.setupCard)}>
				<div className={styles.setupTopBar}>
					<div className={styles.segmented} aria-label={strings.setup.modeLabel}>
						<button
							type="button"
							aria-pressed={config.mode === "free"}
							disabled={isGenerating}
							className={styles.segmentBtn}
							data-active={config.mode === "free"}
							onClick={() => onUpdateConfig({ mode: "free" })}
						>
							{strings.modes.free}
						</button>
						<button
							type="button"
							aria-pressed={config.mode === "words"}
							disabled={isGenerating}
							className={styles.segmentBtn}
							data-active={config.mode === "words"}
							onClick={() => onUpdateConfig({ mode: "words" })}
						>
							{strings.modes.words}
						</button>
					</div>

					{config.mode === "words" && (
						<div className={styles.fieldHeaderMeta}>
							<span
								className={styles.wordCounter}
								data-invalid={isTooManyWords || isInvalidToken}
							>
								{strings.setup.wordCount(parsedCount, MAX_TARGET_WORDS)}
							</span>
							{config.wordsInput.length > 0 && (
								<FlashcardButton
									variant="ghost"
									size="sm"
									disabled={isGenerating}
									onClick={() => onUpdateConfig({ wordsInput: "" })}
								>
									{strings.setup.clearWords}
								</FlashcardButton>
							)}
						</div>
					)}
				</div>

				<div className={styles.setupOptions}>
					<label className={styles.setupOption}>
						<span>{strings.setup.difficultyHeading}</span>
						<FlashcardSelect
							disabled={isGenerating}
							value={config.difficulty}
							onChange={(event) =>
								onUpdateConfig({
									difficulty: Number(event.target.value) as SentenceDifficulty,
								})
							}
						>
							{DIFFICULTY_LEVEL_VALUES.map((level) => (
								<option key={level} value={level}>
									{strings.difficulties[level].title} ·{" "}
									{strings.difficulties[level].description}
								</option>
							))}
						</FlashcardSelect>
					</label>
					{config.mode === "free" && (
						<label className={styles.setupOption}>
							<span>{strings.setup.questionCountShort}</span>
							<FlashcardSelect
								disabled={isGenerating}
								value={config.questionCount}
								onChange={(event) =>
									onUpdateConfig({ questionCount: Number(event.target.value) })
								}
							>
								{Array.from(
									{ length: MAX_QUESTION_COUNT - MIN_QUESTION_COUNT + 1 },
									(_, index) => index + MIN_QUESTION_COUNT,
								).map((count) => (
									<option key={count} value={count}>
										{count}
									</option>
								))}
							</FlashcardSelect>
						</label>
					)}
				</div>

				{config.mode === "free" ? (
					<div className={styles.fieldGroup}>
						<label className={styles.fieldLabel} htmlFor="sp-topic-input">
							{strings.setup.topicLabel}
						</label>

						<FlashcardInput
							id="sp-topic-input"
							fullWidth
							disabled={isGenerating}
							value={config.topic}
							placeholder={strings.setup.topicPlaceholder}
							onChange={(e) => onUpdateConfig({ topic: e.target.value })}
							onKeyDown={handleTopicKeyDown}
						/>
					</div>
				) : (
					<div className={styles.fieldGroup}>
						<div className={styles.fieldHeaderRow}>
							<label className={styles.fieldLabel} htmlFor="sp-words-input">
								{strings.setup.wordsLabel}
							</label>
							<span className={styles.fieldMetaHint}>{strings.setup.wordsHint}</span>
						</div>

						<FlashcardTextarea
							id="sp-words-input"
							rows={3}
							disabled={isGenerating}
							invalid={Boolean(inlineVocabError)}
							value={config.wordsInput}
							placeholder={strings.setup.wordsPlaceholder}
							onChange={(e) => onUpdateConfig({ wordsInput: e.target.value })}
						/>

						{vocab.ok && vocab.words.length > 0 && (
							<div className={styles.tokenPreview} aria-live="polite">
								{vocab.words.map((word) => (
									<span key={word} className={styles.targetWordPill}>
										{word}
									</span>
								))}
							</div>
						)}

						{inlineVocabError && (
							<div className={styles.inlineWarning} role="alert">
								<AlertCircle size={15} aria-hidden="true" />
								<span>{inlineVocabError}</span>
							</div>
						)}

						<FlashcardCheckbox
							checked={config.hideTargetWords}
							disabled={isGenerating}
							label={strings.setup.hideTargetWords}
							onChange={(e) => onUpdateConfig({ hideTargetWords: e.target.checked })}
						/>
					</div>
				)}
				<div className={styles.generateRow}>{renderGenerateControl()}</div>
			</div>

			{error && (
				<AiErrorBanner
					error={error}
					message={formatFailure(error)}
					openAiSettingsLabel={strings.setup.openAiSettings}
					onOpenAiSettings={onOpenAiSettings}
				/>
			)}
		</section>
	);
};
