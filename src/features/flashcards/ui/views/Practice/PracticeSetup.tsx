import React, { useId, useLayoutEffect, useState, useSyncExternalStore } from "react";
import {
	ArrowRight,
	BrainCircuit,
	Keyboard,
	Layers,
	ListOrdered,
	Plus,
	Repeat2,
	Shuffle,
	Target,
} from "lucide-react";
import type { CardDirection, Deck } from "../../../../../core/shared/types";
import type { DeckSpellingSnapshot } from "../../../domain/decks/deckHome";
import type { SessionStartRequest } from "../../../domain/sessions/sessionLifecycle";
import type { PracticeSetupPlan, SpellingSetupPlan } from "../../../domain/sessions/sessionPlanner";
import {
	type PracticeCountValidationError,
	type PracticeKind,
	type PracticePreferenceStore,
	type PracticeQuickCountOption,
	type PracticeRangePreview,
	type PracticeRangeValidationError,
	PracticeSetupSession,
} from "../../../domain/sessions/practiceSetupSession";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { FlashcardInput } from "../../../../../core/ui/primitives/Input";
import { useFlashcardI18n } from "../../../strings/context";
import { SetupControlGroup, SetupSelector } from "../../../../../core/ui/primitives/SetupSelector";
import { SetupPage, setupStyles as styles } from "../../primitives/SetupPage/SetupPage";
import { formatDeckCount } from "../Home/deckCountFormat";
import practiceStyles from "./PracticeSetup.module.scss";

const STORAGE_KEY_PREFIX = "study-studio:practice-kind:";

const browserPracticePreferenceStore: PracticePreferenceStore = {
	getPreference(deckId: string): PracticeKind | null {
		try {
			if (typeof window !== "undefined" && window.localStorage) {
				const saved = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${deckId}`);
				if (saved === "spelling" || saved === "flip") return saved;
			}
		} catch {
			// safe fallback
		}
		return null;
	},
	setPreference(deckId: string, kind: PracticeKind): void {
		try {
			if (typeof window !== "undefined" && window.localStorage) {
				window.localStorage.setItem(`${STORAGE_KEY_PREFIX}${deckId}`, kind);
			}
		} catch {
			// safe fallback
		}
	},
};

interface PracticeSetupProps {
	deck: Deck;
	plan: PracticeSetupPlan;
	spellingPlan?: SpellingSetupPlan | null;
	spellingSnapshot?: DeckSpellingSnapshot;
	defaultDirection?: CardDirection;
	initialDirection?: CardDirection;
	initialKind?: PracticeKind;
	preferenceStore?: PracticePreferenceStore;
	onStartSession: (request: SessionStartRequest) => void;
	onOpenStudy?: () => void;
	onOpenAddCard?: () => void;
	onBack: () => void;
}

export const PracticeSetup = React.memo(function PracticeSetup(props: PracticeSetupProps) {
	const {
		deck,
		plan,
		spellingPlan,
		spellingSnapshot,
		defaultDirection,
		initialDirection,
		initialKind,
		preferenceStore,
		onStartSession,
		onOpenStudy,
		onOpenAddCard,
		onBack,
	} = props;
	const { language, t } = useFlashcardI18n();
	const customInputId = useId();
	const customHintId = useId();

	const [session] = useState(
		() =>
			new PracticeSetupSession({
				deck,
				plan,
				spellingPlan,
				spellingSnapshot,
				defaultDirection,
				initialDirection,
				initialKind,
				preferenceStore: preferenceStore ?? browserPracticePreferenceStore,
			}),
	);
	const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
	useLayoutEffect(() => {
		session.updateSource({ deck, plan, spellingPlan, spellingSnapshot });
	}, [session, deck, plan, spellingPlan, spellingSnapshot]);

	const [customOpen, setCustomOpen] = useState(() => snapshot.showCustomEstimate);

	const {
		practiceKind,
		showModeSelector,
		spellingEligible,
		selectionMode,
		maxCount,
		allCountMinutes,
		quickCounts,
		count,
		countInput,
		showCustomEstimate,
		rangeStart,
		rangeEnd,
		rangeStartInput,
		rangeEndInput,
		rangeCount,
		countError,
		rangeError,
		rangePreview,
		activeCount,
		activeMinutes,
		isStartDisabled,
		direction,
		spellingStats,
	} = snapshot;

	const isSpelling = practiceKind === "spelling";
	const isEmptyDeck = maxCount <= 0;
	const isCustomExpanded = customOpen || showCustomEstimate || countError !== null;
	const formattedMaxCount = formatDeckCount(language, maxCount);

	const countErrorMessage = getCountErrorMessage(t, countError, formattedMaxCount);
	const rangeErrorMessage = getRangeErrorMessage(t, rangeError, formattedMaxCount);
	const hasValidationError =
		!isEmptyDeck && (selectionMode === "range" ? rangeError !== null : countError !== null);

	const canAddCard = isEmptyDeck && Boolean(onOpenAddCard);
	const disabled = isEmptyDeck ? !canAddCard : isStartDisabled || hasValidationError;

	const spellingUnavailableReason =
		snapshot.spellingUnavailableReason?.kind === "disabled"
			? t("practice.spellingUnavailable")
			: snapshot.spellingUnavailableReason?.kind === "not-ready"
				? t("home.spellingUnavailableTitle", {
						count: formatDeckCount(
							language,
							snapshot.spellingUnavailableReason.issueCount,
						),
					})
				: undefined;

	const handleStart = () => {
		if (isEmptyDeck) {
			if (canAddCard) onOpenAddCard?.();
			return;
		}
		if (disabled) return;
		const request = session.start();
		if (request) onStartSession(request);
	};

	const handlePickCount = (nextCount: number) => {
		setCustomOpen(false);
		session.act({ type: "pick-count", count: nextCount });
	};

	const handleToggleCustom = () => {
		setCustomOpen(true);
	};

	const selectionDetail =
		selectionMode === "range"
			? renderRangeFields({
					language,
					t,
					startInput: rangeStartInput,
					endInput: rangeEndInput,
					maxCount,
					formattedMaxCount,
					rangeCount,
					rangePreview,
					errorMessage: rangeErrorMessage,
					onChangeStart: (value) => session.act({ type: "edit-range-start", value }),
					onChangeEnd: (value) => session.act({ type: "edit-range-end", value }),
					onCommitRange: () => session.act({ type: "commit-range" }),
				})
			: renderCountFields({
					t,
					inputId: customInputId,
					hintId: customHintId,
					count,
					countInput,
					isCustomExpanded,
					quickCounts,
					maxCount,
					formattedMaxCount,
					allCountMinutes,
					customLabel: isSpelling
						? t("spelling.customCountLabel")
						: t("practice.customCountLabel"),
					errorMessage: countErrorMessage,
					onPickCount: handlePickCount,
					onOpenCustom: handleToggleCustom,
					onChangeCount: (value) => session.act({ type: "edit-count", value }),
					onCommitCount: () => {
						if (countError === null) session.act({ type: "commit-count" });
					},
				});

	const meta = isEmptyDeck ? (
		<span>{t("setup.emptyDeckHint")}</span>
	) : isSpelling ? (
		<>
			<span>{t("setup.fsrsUntracked")}</span>
			<span>
				{t("setup.totalWords", { count: formatDeckCount(language, spellingStats.total) })}
			</span>
			<span>
				{t("setup.unpracticedWords", {
					count: formatDeckCount(language, spellingStats.unpracticed),
				})}
			</span>
			{activeMinutes > 0 && (
				<span>{t("practice.estimatedTime", { minutes: activeMinutes })}</span>
			)}
		</>
	) : (
		<>
			<span>{t("setup.fsrsUntracked")}</span>
			<span>{t("setup.availableCards", { count: formatDeckCount(language, maxCount) })}</span>
			{activeMinutes > 0 && (
				<span>{t("practice.estimatedTime", { minutes: activeMinutes })}</span>
			)}
		</>
	);

	const summary = isEmptyDeck ? undefined : isSpelling ? (
		<>
			{t("practice.typeSpelling")} ·{" "}
			{t(selectionMode === "smart" ? "spelling.smartSelection" : "spelling.rangeSelection")}
			{selectionMode === "range" && ` · ${rangeStart}–${rangeEnd}`}
		</>
	) : (
		<>
			{t("practice.typeCard")} ·{" "}
			{t(selectionMode === "range" ? "practice.modeRange" : "practice.modeRandomCount")} ·{" "}
			{t(direction === "normal" ? "practice.directionNormal" : "practice.directionReversed")}
			{selectionMode === "range" && ` · ${rangeStart}–${rangeEnd}`}
		</>
	);

	const headerRight =
		!isEmptyDeck && onOpenStudy ? (
			<FlashcardButton
				variant="ghost"
				size="sm"
				trailingIcon={ArrowRight}
				onClick={onOpenStudy}
			>
				{t("home.study")}
			</FlashcardButton>
		) : undefined;

	return (
		<SetupPage
			icon={Target}
			title={t("home.practice")}
			headerRight={headerRight}
			deck={deck}
			count={activeCount}
			countLabel={isSpelling ? t("setup.words") : t("setup.questions")}
			countUnit={isSpelling ? t("setup.wordUnit") : t("setup.questionUnit")}
			meta={meta}
			summary={summary}
			startLabel={
				isEmptyDeck
					? t("cardEditor.addCardTitle")
					: isSpelling
						? t("spelling.startSpelling")
						: t("practice.startPractice")
			}
			startIcon={isEmptyDeck ? Plus : undefined}
			hideShortcut={isEmptyDeck}
			disabled={disabled}
			onStart={handleStart}
			onBack={onBack}
		>
			{!isEmptyDeck && (
				<div className={styles.setupCard}>
					{showModeSelector && (
						<SetupControlGroup
							title={t("practice.type")}
							note={
								isSpelling
									? t("practice.typeSpellingNote")
									: t("practice.typeCardNote")
							}
							detail={
								!spellingEligible && spellingUnavailableReason ? (
									<p className={practiceStyles.inlineNotice}>
										{spellingUnavailableReason}
									</p>
								) : undefined
							}
						>
							<SetupSelector
								value={practiceKind}
								ariaLabel={t("practice.type")}
								options={[
									{
										value: "flip",
										label: t("practice.typeCard"),
										icon: Layers,
									},
									{
										value: "spelling",
										label: t("practice.typeSpelling"),
										icon: Keyboard,
										disabled: !spellingEligible,
									},
								]}
								onChange={(kind) => {
									setCustomOpen(false);
									session.act({ type: "set-kind", kind });
								}}
							/>
						</SetupControlGroup>
					)}

					{isSpelling ? (
						<SetupControlGroup
							title={t("spelling.chooseWords")}
							note={
								selectionMode === "range"
									? t("practice.rangeBoundHint", { max: formattedMaxCount })
									: t("spelling.chooseWordsNote")
							}
							detail={selectionDetail}
						>
							<SetupSelector
								value={selectionMode === "range" ? "range" : "smart"}
								ariaLabel={t("spelling.chooseWords")}
								options={[
									{
										value: "smart",
										label: t("spelling.smartSelection"),
										icon: BrainCircuit,
									},
									{
										value: "range",
										label: t("spelling.rangeSelection"),
										icon: ListOrdered,
									},
								]}
								onChange={(mode) =>
									session.act({ type: "set-selection-mode", mode })
								}
							/>
						</SetupControlGroup>
					) : (
						<>
							<SetupControlGroup
								title={t("practice.chooseCount")}
								note={
									selectionMode === "range"
										? t("practice.rangeBoundHint", { max: formattedMaxCount })
										: t("practice.chooseCountNote")
								}
								detail={selectionDetail}
							>
								<SetupSelector
									value={selectionMode === "range" ? "range" : "random"}
									ariaLabel={t("practice.chooseCount")}
									options={[
										{
											value: "random",
											label: t("practice.modeRandomCount"),
											icon: Shuffle,
										},
										{
											value: "range",
											label: t("practice.modeRange"),
											icon: ListOrdered,
										},
									]}
									onChange={(mode) =>
										session.act({ type: "set-selection-mode", mode })
									}
								/>
							</SetupControlGroup>

							<SetupControlGroup
								title={t("mode.direction")}
								note={
									direction === "normal"
										? t("practice.directionNormalNote")
										: t("practice.directionReversedNote")
								}
							>
								<SetupSelector
									value={direction}
									ariaLabel={t("mode.direction")}
									options={[
										{
											value: "normal",
											label: t("practice.directionNormal"),
											icon: ArrowRight,
										},
										{
											value: "reversed",
											label: t("practice.directionReversed"),
											icon: Repeat2,
										},
									]}
									onChange={(dir) =>
										session.act({ type: "set-direction", direction: dir })
									}
								/>
							</SetupControlGroup>
						</>
					)}
				</div>
			)}
		</SetupPage>
	);
});

type Translate = ReturnType<typeof useFlashcardI18n>["t"];

function getCountErrorMessage(
	t: Translate,
	error: PracticeCountValidationError | null,
	formattedMax: string,
): string | null {
	if (error === "empty") return t("practice.countEmptyError", { max: formattedMax });
	if (error === "out-of-range") return t("practice.countOutOfRangeError", { max: formattedMax });
	return null;
}

function getRangeErrorMessage(
	t: Translate,
	error: PracticeRangeValidationError | null,
	formattedMax: string,
): string | null {
	if (error === "empty") return t("practice.rangeEmptyError");
	if (error === "out-of-range") return t("practice.rangeOutOfRangeError", { max: formattedMax });
	if (error === "inverted") return t("practice.rangeInvertedError");
	return null;
}

interface CountFieldsProps {
	t: Translate;
	inputId: string;
	hintId: string;
	count: number;
	countInput: string;
	isCustomExpanded: boolean;
	quickCounts: readonly PracticeQuickCountOption[];
	maxCount: number;
	formattedMaxCount: string;
	allCountMinutes: number;
	customLabel: string;
	errorMessage: string | null;
	onPickCount: (count: number) => void;
	onOpenCustom: () => void;
	onChangeCount: (value: string) => void;
	onCommitCount: () => void;
}

function renderCountFields({
	t,
	inputId,
	hintId,
	count,
	countInput,
	isCustomExpanded,
	quickCounts,
	maxCount,
	formattedMaxCount,
	allCountMinutes,
	customLabel,
	errorMessage,
	onPickCount,
	onOpenCustom,
	onChangeCount,
	onCommitCount,
}: CountFieldsProps): React.JSX.Element {
	return (
		<div className={styles.controlDetail}>
			<div className={styles.quickButtons}>
				{quickCounts.map(({ count: preset, minutes }) => {
					const active = !isCustomExpanded && count === preset;
					return (
						<FlashcardButton
							key={preset}
							type="button"
							className={`${styles.chip} ${practiceStyles.chipWithTime}`}
							active={active}
							pressed={active}
							aria-label={t("practice.chipAria", { count: preset, minutes })}
							onClick={() => onPickCount(preset)}
						>
							<span>{preset}</span>
							<span className={practiceStyles.chipSub}>
								{t("setup.shortMinutes", { minutes })}
							</span>
						</FlashcardButton>
					);
				})}
				<FlashcardButton
					type="button"
					className={`${styles.chip} ${practiceStyles.chipWithTime}`}
					active={!isCustomExpanded && count === maxCount}
					pressed={!isCustomExpanded && count === maxCount}
					aria-label={t("practice.allCardsAria", {
						count: maxCount,
						minutes: allCountMinutes,
					})}
					onClick={() => onPickCount(maxCount)}
				>
					<span>{t("common.all")}</span>
					<span className={practiceStyles.chipSub}>({formattedMaxCount})</span>
				</FlashcardButton>
				<FlashcardButton
					type="button"
					className={`${styles.chip} ${practiceStyles.chipWithTime}`}
					active={isCustomExpanded}
					aria-expanded={isCustomExpanded}
					onClick={onOpenCustom}
				>
					<span>{t("practice.customChip")}</span>
				</FlashcardButton>
			</div>
			{isCustomExpanded && (
				<div className={styles.rangeGroup}>
					<div className={styles.customField}>
						<label htmlFor={inputId} className={styles.inputLabel}>
							{customLabel}
						</label>
						<FlashcardInput
							id={inputId}
							type="number"
							inputMode="numeric"
							className={styles.input}
							value={countInput}
							min={1}
							max={maxCount}
							invalid={errorMessage !== null}
							aria-describedby={hintId}
							onChange={(event) => onChangeCount(event.target.value)}
							onBlur={onCommitCount}
							onKeyDown={(event) => {
								if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
									event.preventDefault();
									onCommitCount();
								}
							}}
						/>
						<span id={hintId} className={styles.inputHint}>
							1–{formattedMaxCount}
						</span>
					</div>
					{errorMessage && (
						<p className={styles.fieldError} role="alert">
							{errorMessage}
						</p>
					)}
				</div>
			)}
		</div>
	);
}

interface RangeFieldsProps {
	language: "zh" | "en";
	t: Translate;
	startInput: string;
	endInput: string;
	maxCount: number;
	formattedMaxCount: string;
	rangeCount: number;
	rangePreview: PracticeRangePreview | null;
	errorMessage: string | null;
	onChangeStart: (value: string) => void;
	onChangeEnd: (value: string) => void;
	onCommitRange: () => void;
}

function renderRangeFields({
	language,
	t,
	startInput,
	endInput,
	maxCount,
	formattedMaxCount,
	rangeCount,
	rangePreview,
	errorMessage,
	onChangeStart,
	onChangeEnd,
	onCommitRange,
}: RangeFieldsProps): React.JSX.Element {
	const hasError = errorMessage !== null;
	const fields = [
		{ label: "practice.rangeStart", value: startInput, onChange: onChangeStart },
		{ label: "practice.rangeEnd", value: endInput, onChange: onChangeEnd },
	] as const;

	return (
		<div className={styles.rangeGroup}>
			<div className={styles.rangeInputs}>
				{fields.map(({ label, value, onChange }) => (
					<label key={label} className={styles.rangeField}>
						<span className={styles.inputLabel}>{t(label)}</span>
						<FlashcardInput
							type="number"
							inputMode="numeric"
							className={styles.input}
							value={value}
							min={1}
							max={maxCount}
							invalid={hasError}
							onChange={(event) => onChange(event.target.value)}
							onBlur={() => {
								if (!hasError) onCommitRange();
							}}
							onKeyDown={(event) => {
								if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
									event.preventDefault();
									if (!hasError) onCommitRange();
								}
							}}
						/>
					</label>
				))}
				<span className={styles.inputHint}>
					{t("practice.rangeBoundHint", { max: formattedMaxCount })}
				</span>
			</div>
			{errorMessage ? (
				<p className={styles.fieldError} role="alert">
					{errorMessage}
				</p>
			) : (
				<div className={practiceStyles.rangePreview}>
					{rangePreview && (
						<span className={practiceStyles.rangeWords}>
							#{formatDeckCount(language, rangePreview.startIndex)}{" "}
							{rangePreview.startText}
							{rangePreview.endIndex > rangePreview.startIndex
								? ` → #${formatDeckCount(language, rangePreview.endIndex)} ${rangePreview.endText}`
								: ""}
						</span>
					)}
					<span className={practiceStyles.rangeCount}>
						{t("practice.rangeSelectedSummary", {
							count: formatDeckCount(language, rangeCount),
						})}
					</span>
				</div>
			)}
		</div>
	);
}
