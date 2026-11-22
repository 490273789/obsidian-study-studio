import React from "react";
import { AlertCircle, LoaderCircle, Minus, Plus, Sparkles, X } from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import { FlashcardButton } from "../../../core/ui/primitives/Button";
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
	type SentencePracticeFailure,
} from "../domain/types";
import type { SentencePracticeStrings } from "../strings/sentencePractice";
import { AiErrorBanner } from "./AiErrorBanner";
import styles from "./SentencePractice.module.scss";

export interface PracticeSetupPanelProps {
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

	return (
		<section className={styles.stack}>
			<div className={cls("fc-panel", styles.setupCard)}>
				<div className={styles.fieldGroup}>
					<span className={styles.fieldLabel}>{strings.setup.modeLabel}</span>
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
				</div>

				<div className={styles.fieldGroup}>
					<span className={styles.fieldLabel}>{strings.setup.difficultyLabel}</span>
					<div
						className={styles.difficultyGrid}
						aria-label={strings.setup.difficultyLabel}
					>
						{DIFFICULTY_LEVEL_VALUES.map((level) => {
							const copy = strings.difficulties[level];
							const active = config.difficulty === level;
							return (
								<button
									key={level}
									type="button"
									aria-pressed={active}
									disabled={isGenerating}
									className={styles.difficultyCard}
									data-active={active}
									onClick={() => onUpdateConfig({ difficulty: level })}
								>
									<span className={styles.difficultyTitle}>{copy.title}</span>
									<span className={styles.difficultyDesc}>
										{copy.description}
									</span>
								</button>
							);
						})}
					</div>
				</div>

				{config.mode === "free" ? (
					<div className={styles.twoColFields}>
						<div className={styles.fieldGroup}>
							<span className={styles.fieldLabel}>
								{strings.setup.questionCountLabel}
							</span>
							<div className={styles.stepperRow}>
								<FlashcardButton
									preset="icon"
									icon={Minus}
									disabled={
										isGenerating || config.questionCount <= MIN_QUESTION_COUNT
									}
									onClick={() =>
										onUpdateConfig({ questionCount: config.questionCount - 1 })
									}
									aria-label="-"
								/>
								<span className={styles.stepperValue}>{config.questionCount}</span>
								<FlashcardButton
									preset="icon"
									icon={Plus}
									disabled={
										isGenerating || config.questionCount >= MAX_QUESTION_COUNT
									}
									onClick={() =>
										onUpdateConfig({ questionCount: config.questionCount + 1 })
									}
									aria-label="+"
								/>
								<div className={styles.quickCounts}>
									{[3, 5, 8, 10].map((preset) => (
										<button
											key={preset}
											type="button"
											disabled={isGenerating}
											className={styles.quickCountChip}
											data-active={config.questionCount === preset}
											onClick={() =>
												onUpdateConfig({ questionCount: preset })
											}
										>
											{preset}
										</button>
									))}
								</div>
							</div>
						</div>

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
							/>
						</div>
					</div>
				) : (
					<div className={styles.fieldGroup}>
						<div className={styles.fieldHeaderRow}>
							<label className={styles.fieldLabel} htmlFor="sp-words-input">
								{strings.setup.wordsLabel}
							</label>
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
						</div>

						<FlashcardTextarea
							id="sp-words-input"
							rows={4}
							disabled={isGenerating}
							invalid={Boolean(inlineVocabError)}
							value={config.wordsInput}
							placeholder={strings.setup.wordsPlaceholder}
							onChange={(e) => onUpdateConfig({ wordsInput: e.target.value })}
						/>
						<p className={styles.fieldHint}>{strings.setup.wordsHint}</p>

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
			</div>

			{error && (
				<AiErrorBanner
					error={error}
					message={formatFailure(error)}
					openAiSettingsLabel={strings.setup.openAiSettings}
					onOpenAiSettings={onOpenAiSettings}
				/>
			)}

			<div className={styles.actionFooter}>
				{isGenerating ? (
					<>
						<div className={styles.busyStatus}>
							<LoaderCircle size={16} className={styles.spin} aria-hidden="true" />
							<span>{strings.setup.generating}</span>
						</div>
						<FlashcardButton variant="secondary" icon={X} onClick={onCancel}>
							{strings.setup.cancelGenerate}
						</FlashcardButton>
					</>
				) : (
					<FlashcardButton
						variant="primary"
						size="lg"
						icon={Sparkles}
						disabled={!canGenerate}
						onClick={onGenerate}
					>
						{strings.setup.generate}
					</FlashcardButton>
				)}
			</div>
		</section>
	);
};
