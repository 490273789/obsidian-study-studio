import { preferences, type ReadingPreferences } from "../domain/reading/preferences";
import { normalizeDeckCategories, type DeckCategory } from "./deckCategories";
import { stringArrayEquals } from "../../../core/shared/utils";
import { normalizeLanguage } from "../../../core/i18n";
import { DEFAULT_PRACTICE_MESSAGES, getDefaultPracticeMessages } from "../strings/index";
import { settingsRecord, type SettingsSlice } from "../../../core/settings/slice";
import type { StudySettings } from "../../../core/shared/types";

/**
 * The 闪卡 feature's own settings keys: 题库 tags, deck order and per-题库 study
 * overrides, the FSRS study parameters, and the practice completion messages.
 */
export interface FlashcardStudySettings extends StudySettings {
	readingPreferences?: ReadingPreferences;
	/** Tags to scan for flashcards. Several source notes may share a tag. */
	flashcardTags: string[];
	/** Ordered home sections. Unassigned tags stay in flashcardTags only. */
	deckCategories: DeckCategory[];
	/** Decks explicitly enabled for English-word spelling practice, keyed by deck ID. */
	wordLearningDecks: Record<string, boolean>;
	/** User-defined deck display order, stored as stable deck IDs. */
	deckOrder: string[];
	/** Practice completion messages when all correct. */
	practicePerfectMessages: string[];
	/** Practice completion messages when there are errors. */
	practiceErrorMessages: string[];
	/** User has edited practice completion messages. */
	practiceMessagesCustomized?: boolean;
	/** Per-deck study setting overrides, keyed by deck ID. */
	deckStudySettings: Record<string, Partial<StudySettings>>;
}

/** Pre-题库-sync settings stored one tag at the top level. */
interface LegacyTagSettings {
	flashcardTag?: string;
}

export const DEFAULT_FLASHCARD_STUDY_SETTINGS: FlashcardStudySettings = {
	readingPreferences: {},
	flashcardTags: ["#wordTag"],
	deckCategories: [],
	wordLearningDecks: {},
	deckOrder: [],
	dailyNewCards: 20,
	dailyReviewCards: 100,
	studyOrder: "random",
	fsrsParameters: {
		requestRetention: 0.9,
		maximumInterval: 365,
	},
	deckStudySettings: {},
	practicePerfectMessages: DEFAULT_PRACTICE_MESSAGES.zh.perfect,
	practiceErrorMessages: DEFAULT_PRACTICE_MESSAGES.zh.error,
	practiceMessagesCustomized: false,
};

const FLASHCARD_SLICE_KEYS = [
	"readingPreferences",
	"flashcardTags",
	"deckCategories",
	"wordLearningDecks",
	"deckOrder",
	"dailyNewCards",
	"dailyReviewCards",
	"studyOrder",
	"fsrsParameters",
	"deckStudySettings",
	"practiceMessagesCustomized",
	"practicePerfectMessages",
	"practiceErrorMessages",
] as const;

export const flashcardSettingsSlice: SettingsSlice<FlashcardStudySettings> = {
	id: "flashcards",
	keys: FLASHCARD_SLICE_KEYS,

	defaults: () => structuredClone(DEFAULT_FLASHCARD_STUDY_SETTINGS),

	normalize: (raw) => {
		const document = settingsRecord(raw);
		const stored = document as Partial<FlashcardStudySettings> & LegacyTagSettings;
		const defaults = DEFAULT_FLASHCARD_STUDY_SETTINGS;

		// Legacy: a single top-level tag became the tag list during 题库 sync.
		const legacyTag = stored.flashcardTag;
		const storedTags = stored.flashcardTags;
		const flashcardTags =
			typeof legacyTag === "string" && legacyTag && !storedTags?.length
				? [legacyTag]
				: Array.isArray(storedTags)
					? storedTags.filter((tag) => typeof tag === "string")
					: [...defaults.flashcardTags];

		const language = normalizeLanguage(document.language);
		const defaultMessages = getDefaultPracticeMessages(language);
		const messagesCustomized =
			stored.practiceMessagesCustomized ?? hasCustomPracticeMessages(stored);

		return {
			readingPreferences: preferences(stored.readingPreferences),
			flashcardTags,
			deckCategories: normalizeDeckCategories(stored.deckCategories, flashcardTags),
			wordLearningDecks: stored.wordLearningDecks ?? {},
			deckOrder: normalizeDeckOrder(stored.deckOrder),
			dailyNewCards: stored.dailyNewCards ?? defaults.dailyNewCards,
			dailyReviewCards: stored.dailyReviewCards ?? defaults.dailyReviewCards,
			studyOrder: stored.studyOrder ?? defaults.studyOrder,
			fsrsParameters: {
				...defaults.fsrsParameters,
				...stored.fsrsParameters,
			},
			deckStudySettings: stored.deckStudySettings ?? {},
			practiceMessagesCustomized: messagesCustomized,
			practicePerfectMessages: messagesCustomized
				? [...(stored.practicePerfectMessages ?? defaultMessages.perfect)]
				: defaultMessages.perfect,
			practiceErrorMessages: messagesCustomized
				? [...(stored.practiceErrorMessages ?? defaultMessages.error)]
				: defaultMessages.error,
		};
	},

	clone: (value) => ({
		...value,
		readingPreferences: { ...value.readingPreferences },
		flashcardTags: [...value.flashcardTags],
		deckCategories: value.deckCategories.map(({ name, tags }) => ({ name, tags: [...tags] })),
		wordLearningDecks: { ...value.wordLearningDecks },
		deckOrder: [...value.deckOrder],
		practicePerfectMessages: [...value.practicePerfectMessages],
		practiceErrorMessages: [...value.practiceErrorMessages],
		fsrsParameters: { ...value.fsrsParameters },
		deckStudySettings: Object.fromEntries(
			Object.entries(value.deckStudySettings).map(([deckId, overrides]) => [
				deckId,
				{
					...overrides,
					fsrsParameters: overrides.fsrsParameters && {
						...overrides.fsrsParameters,
					},
				},
			]),
		),
	}),
};

function normalizeDeckOrder(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return [...new Set(value.filter((deckId): deckId is string => typeof deckId === "string"))];
}

/**
 * A stored message list counts as customized when it differs from the default
 * Chinese messages, regardless of the interface language.
 */
function hasCustomPracticeMessages(settings: Partial<FlashcardStudySettings>): boolean {
	if (
		settings.practicePerfectMessages === undefined &&
		settings.practiceErrorMessages === undefined
	) {
		return false;
	}

	const defaultZh = DEFAULT_PRACTICE_MESSAGES.zh;
	return (
		!stringArrayEquals(
			settings.practicePerfectMessages ?? defaultZh.perfect,
			defaultZh.perfect,
		) || !stringArrayEquals(settings.practiceErrorMessages ?? defaultZh.error, defaultZh.error)
	);
}
