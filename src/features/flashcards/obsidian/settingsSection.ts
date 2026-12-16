import { Notice } from "obsidian";
import type { OwnedSettings } from "../../../core/host/settingsSlices";
import type { WorkbenchHost, WorkbenchSettingsSection } from "../../../core/host/workbench";
import { defineSettings, type SettingsRowBuilder } from "../../../core/settings/presentation";
import type {
	Language,
	PronunciationAccent,
	PronunciationRate,
	PronunciationSettings,
	StudySettings,
} from "../../../core/shared/types";
import type { CardIdentityContinuity } from "../domain/identity/cardIdentityContinuity";
import { describeSynchronizationOutcome } from "../domain/identity/synchronizationFeedback";
import type { PronunciationRuntime } from "../domain/pronunciation";
import type { FlashcardPersistence } from "../domain/storage/flashcardPersistence";
import {
	categoriesByTag,
	normalizeDeckCategories,
	tagKey,
	type DeckCategory,
} from "../settings/deckCategories";
import { STUDY_ORDER_OPTIONS, STUDY_SETTINGS_LIMITS, parseStudyOrder } from "../settings/studyMeta";
import { createTranslator } from "../strings/index";

/** Settings section id contributed by the flashcards feature. */
export const FLASHCARD_SECTION_ID = "flashcards";

export interface FlashcardSettingsSectionDeps {
	readonly host: WorkbenchHost<"flashcards">;
	readonly tags: FlashcardPersistence["tags"];
	readonly continuity: Pick<CardIdentityContinuity, "synchronize" | "inspect">;
	readonly pronunciation: Pick<PronunciationRuntime, "getSnapshot" | "subscribe" | "configure">;
}

/**
 * Deep settings section for flashcards: owns tag-scan state, collapse toggle,
 * pronunciation subscription lifecycle, validation/persistence, and presentation.
 */
export function createFlashcardSettingsSection(
	deps: FlashcardSettingsSectionDeps,
): WorkbenchSettingsSection {
	const { host } = deps;
	let pronunciationUnsubscribe: (() => void) | null = null;
	let availableTags: string[] = [];
	let isLoadingTags = false;
	let hasLoadedTags = false;
	let tagScanFailed = false;
	let tagsCollapsed: boolean | null = null;
	const collapsedCategories = new Set<string>();

	const stringsForHost = () => createTranslator(host.settings.read().language);

	const writeSettings = async (
		patch: Partial<OwnedSettings<"flashcards">>,
		refreshSection: boolean,
	): Promise<void> => {
		await host.settings.update(patch);
		if (refreshSection) host.settingsTab.refresh(FLASHCARD_SECTION_ID);
	};

	const patchTags = async (
		mutate: (tags: string[], categories: DeckCategory[]) => void,
	): Promise<void> => {
		await host.settings.update(({ flashcardTags, deckCategories }) => {
			mutate(flashcardTags, deckCategories);
			return {
				flashcardTags,
				deckCategories: normalizeDeckCategories(deckCategories, flashcardTags),
			};
		});
		host.settingsTab.refresh(FLASHCARD_SECTION_ID);
	};

	const patchCategories = async (
		mutate: (categories: DeckCategory[], tags: string[]) => void,
	) => {
		await host.settings.update(({ flashcardTags, deckCategories }) => {
			mutate(deckCategories, flashcardTags);
			return { deckCategories };
		});
		host.settingsTab.refresh(FLASHCARD_SECTION_ID);
	};

	const patchStudy = (patch: Partial<StudySettings>): Promise<void> =>
		writeSettings(patch, false);

	const ensureAvailableTagsLoaded = (): void => {
		if (hasLoadedTags || isLoadingTags) return;
		// Opening settings must stay cheap. A full vault scan is reserved for the
		// explicit refresh action; otherwise large vaults make the first render wait.
		if (!deps.tags.hasSnapshot()) return;
		availableTags = deps.tags.read();
		hasLoadedTags = true;
	};

	const cleanMissingConfiguredTags = (
		nextAvailableTags: string[],
		originalTags: string[],
	): { flashcardTags: string[]; removedCount: number } => {
		const availableTagSet = new Set(nextAvailableTags.map((tag) => tag.trim().toLowerCase()));

		const flashcardTags = originalTags.filter((tag) => {
			const normalizedTag = tag.trim();
			return normalizedTag.length === 0 || availableTagSet.has(normalizedTag.toLowerCase());
		});
		return { flashcardTags, removedCount: originalTags.length - flashcardTags.length };
	};

	const refreshAvailableTags = async (options: {
		cleanConfiguredTags: boolean;
	}): Promise<void> => {
		if (isLoadingTags) return;
		const strings = stringsForHost();
		isLoadingTags = true;
		tagScanFailed = false;
		host.settingsTab.refresh(FLASHCARD_SECTION_ID);

		try {
			const outcome = await deps.continuity.synchronize();
			if (outcome.kind === "failed") {
				tagScanFailed = true;
				new Notice(strings("settings.tagsRefreshFailed"));
				return;
			}
			availableTags = deps.tags.read();
			hasLoadedTags = true;
			if (outcome.change.unreadablePaths?.length) {
				tagScanFailed = true;
				const message = describeSynchronizationOutcome(
					outcome,
					deps.continuity.inspect(),
					host.settings.read().language,
				);
				if (message) new Notice(message, 12000);
				return;
			}

			let removedCount = 0;
			if (options.cleanConfiguredTags) {
				await host.settings.update(({ flashcardTags, deckCategories }) => {
					const cleaned = cleanMissingConfiguredTags(availableTags, flashcardTags);
					removedCount = cleaned.removedCount;
					return {
						flashcardTags: cleaned.flashcardTags,
						deckCategories: normalizeDeckCategories(
							deckCategories,
							cleaned.flashcardTags,
						),
					};
				});
			}

			new Notice(
				options.cleanConfiguredTags
					? strings("settings.tagsRefreshedAndCleaned", {
							count: String(removedCount),
						})
					: strings("settings.tagsRefreshed"),
			);
		} catch (error) {
			tagScanFailed = true;
			console.error("Failed to refresh flashcard tags:", error);
			new Notice(strings("settings.tagsRefreshFailed"));
		} finally {
			isLoadingTags = false;
			host.settingsTab.refresh(FLASHCARD_SECTION_ID);
		}
	};

	const configurePronunciation = async (patch: Partial<PronunciationSettings>): Promise<void> => {
		const outcome = await deps.pronunciation.configure(patch);
		if (outcome.status === "applied") return;
		const strings = stringsForHost();
		new Notice(
			outcome.status === "busy"
				? strings("settings.pronunciationBusy")
				: strings("settings.pronunciationSaveFailed"),
		);
	};

	return {
		id: FLASHCARD_SECTION_ID,
		category: "learning",
		order: 0,
		label: (language: Language) => createTranslator(language)("settings.tabFlashcards"),
		presentation: (language: Language) => {
			ensureAvailableTagsLoaded();
			const settings = host.settings.read();
			const t = createTranslator(language);
			const unusedTags = getUnusedTags(availableTags, settings.flashcardTags);
			const pronunciation = deps.pronunciation.getSnapshot();
			const pronunciationSettings = pronunciation.settings;
			const pronunciationBusy = pronunciation.management !== "idle";

			const renderTagEditor = (row: SettingsRowBuilder) => {
				const byTag = categoriesByTag(settings.deckCategories);
				row.editableList("tags", {
					values: settings.flashcardTags,
					grouping: {
						collapsed: [...collapsedCategories],
						onToggle: (name) => {
							if (!collapsedCategories.delete(name)) collapsedCategories.add(name);
							host.settingsTab.refresh(FLASHCARD_SECTION_ID);
						},
						names: settings.deckCategories.map((group) => group.name),
						assignments: settings.flashcardTags.map(
							(tag) => byTag.get(tagKey(tag)) ?? "",
						),
						labels: {
							ungrouped: t("settings.uncategorized"),
							confirm: t("common.confirm"),
							cancel: t("common.cancel"),
							name: t("settings.categoryName"),
							add: t("settings.addCategory"),
							invalid: t("settings.invalidCategory"),
							remove: t("settings.removeCategory"),
							empty: t("settings.emptyCategory"),
							drag: t("settings.dragCategory"),
							assign: t("settings.assignCategory"),
							up: t("settings.categoryUp"),
							down: t("settings.categoryDown"),
						},
						onAdd: (name) => {
							collapsedCategories.delete(name);
							return patchCategories((groups) => groups.push({ name, tags: [] }));
						},
						onRename: (index, name) =>
							patchCategories((groups) => {
								groups[index]!.name = name;
							}),
						onRemove: (index) => {
							collapsedCategories.delete("");
							collapsedCategories.delete(settings.deckCategories[index]!.name);
							return patchCategories((groups) => groups.splice(index, 1));
						},
						onMove: (from, to) =>
							patchCategories((groups) => {
								groups.splice(to, 0, ...groups.splice(from, 1));
							}),
						onAssign: (index, name) =>
							patchCategories((groups, tags) => {
								const tag = tags[index]!;
								if (!tag.trim()) return;
								for (const group of groups) {
									group.tags = group.tags.filter(
										(member) => tagKey(member) !== tagKey(tag),
									);
									if (group.name === name) group.tags.push(tag);
								}
							}),
					},
					placeholder: t("settings.flashcardTagPlaceholder"),
					addLabel: t("settings.addTag"),
					removeAriaLabel: t("settings.removeTag"),
					disabled: isLoadingTags,
					onChange: (index, value) =>
						patchTags((tags, categories) => {
							const previous = tagKey(tags[index]!);
							const next = value.trim();
							if (!tags.some((tag) => tagKey(tag) === tagKey(next))) {
								for (const group of categories) {
									group.tags = group.tags.map((tag) =>
										tagKey(tag) === previous ? next : tag,
									);
								}
							}
							tags[index] = next;
						}),
					onAdd: () => {
						tagsCollapsed = false;
						collapsedCategories.delete("");
						return patchTags((tags) => tags.push(""));
					},
					onRemove: (index) =>
						patchTags((tags) => {
							tags.splice(index, 1);
						}),
				});
			};

			return defineSettings("flashcards", (page) => {
				page.group("flashcards", t("settings.deckSourcesGroup"), (group) => {
					const tagCount = settings.flashcardTags.length;
					const collapsed = tagCount > 1 && (tagsCollapsed ?? tagCount > 3);
					const tagsSummary = collapsed
						? t("settings.flashcardTagsCollapsedDesc", {
								count: tagCount,
								preview: settings.flashcardTags.slice(0, 3).join(", "),
							})
						: t("settings.flashcardTagsDesc");

					group.row(
						"configured-tags",
						{
							name: t("settings.flashcardTagsName"),
							description: tagsSummary,
						},
						(row) => {
							if (tagCount > 1) {
								row.button("toggle-collapse", {
									label: collapsed
										? t("settings.expandTags", { count: tagCount })
										: t("settings.collapseTags"),
									onPress: () => {
										tagsCollapsed = !collapsed;
										host.settingsTab.refresh(FLASHCARD_SECTION_ID);
									},
								});
							}
							if (!collapsed) {
								renderTagEditor(row);
							}
						},
					);
					group.row(
						"discovered-tags",
						{
							name: t("settings.discoveredTagsName"),
							description: t("settings.discoveredTagsDesc"),
						},
						(row) => {
							row.button("refresh", {
								label: isLoadingTags
									? t("settings.refreshingTags")
									: t("settings.refreshTags"),
								disabled: isLoadingTags,
								onPress: () => refreshAvailableTags({ cleanConfiguredTags: false }),
							});
							row.choiceButtons("tags", {
								choices: unusedTags.map((tag) => ({ id: tag, label: tag })),
								disabled: isLoadingTags,
								emptyText: isLoadingTags
									? t("settings.refreshingTags")
									: !hasLoadedTags
										? t("settings.discoveredTagsNotLoaded")
										: availableTags.length > 0
											? t("settings.allDiscoveredTagsAdded")
											: t("settings.noDiscoveredTags"),
								onChoose: (tag) => {
									tagsCollapsed = false;
									collapsedCategories.delete("");
									return patchTags((tags) => tags.push(tag));
								},
							});
						},
					);
					group.row("tag-scan-error", {
						name: t("settings.tagsRefreshFailedName"),
						description: t("settings.tagsRefreshFailedDesc"),
						tone: "warning",
						visible: tagScanFailed,
					});
				});

				page.group("study", t("settings.defaultStudyGroup"), (group) => {
					group.row("scope", {
						name: "",
						description: t("settings.scopeDesc"),
					});
					group.integer(
						"daily-new",
						{
							name: t("settings.dailyNewName"),
							description: t("settings.dailyNewDesc"),
						},
						{
							...STUDY_SETTINGS_LIMITS.dailyNewCards,
							value: settings.dailyNewCards,
							onChange: (value) => patchStudy({ dailyNewCards: value }),
						},
					);
					group.integer(
						"daily-review",
						{
							name: t("settings.dailyReviewName"),
							description: t("settings.dailyReviewDesc"),
						},
						{
							...STUDY_SETTINGS_LIMITS.dailyReviewCards,
							step: 1,
							value: settings.dailyReviewCards,
							onChange: (value) => patchStudy({ dailyReviewCards: value }),
						},
					);
					group.select(
						"study-order",
						{
							name: t("settings.studyOrderName"),
							description: t("settings.studyOrderDesc"),
						},
						{
							value: settings.studyOrder,
							options: STUDY_ORDER_OPTIONS.map((order) => ({
								value: order,
								label: t(
									order === "sequential" ? "order.sequential" : "order.random",
								),
							})),
							onChange: (value) => patchStudy({ studyOrder: parseStudyOrder(value) }),
						},
					);
				});

				page.group("pronunciation", t("settings.pronunciationGroup"), (group) => {
					group.toggle(
						"auto-play",
						{
							name: t("settings.pronunciationAutoName"),
							description: t("settings.pronunciationAutoDesc"),
						},
						{
							value: pronunciationSettings.spellingAutoPlay,
							disabled: pronunciationBusy,
							onChange: (value) =>
								configurePronunciation({ spellingAutoPlay: value }),
						},
					);
					group.select(
						"accent",
						{
							name: t("settings.pronunciationAccentName"),
							description: t("settings.pronunciationAccentDesc"),
						},
						{
							value: pronunciationSettings.accent,
							disabled: pronunciationBusy,
							options: [
								{ value: "system", label: t("settings.pronunciationAccentSystem") },
								{ value: "en-US", label: t("settings.pronunciationAccentUs") },
								{ value: "en-GB", label: t("settings.pronunciationAccentGb") },
							],
							onChange: (value) =>
								configurePronunciation({ accent: parsePronunciationAccent(value) }),
						},
					);
					group.select(
						"rate",
						{ name: t("settings.pronunciationRateName") },
						{
							value: pronunciationSettings.rate,
							disabled: pronunciationBusy,
							options: [
								{ value: "normal", label: t("settings.pronunciationRateNormal") },
								{ value: "slow", label: t("settings.pronunciationRateSlow") },
							],
							onChange: (value) =>
								configurePronunciation({ rate: parsePronunciationRate(value) }),
						},
					);
				});

				page.group("fsrs", t("settings.fsrsGroup"), (group) => {
					group.slider(
						"retention",
						{
							name: t("settings.retentionName"),
							description: t("settings.retentionDesc"),
						},
						{
							...STUDY_SETTINGS_LIMITS.requestRetention,
							value: settings.fsrsParameters.requestRetention,
							onChange: (value) =>
								writeSettings(
									{
										fsrsParameters: {
											...host.settings.read().fsrsParameters,
											requestRetention: value,
										},
									},
									false,
								),
						},
					);
					group.integer(
						"maximum-interval",
						{
							name: t("settings.maxIntervalName"),
							description: t("settings.maxIntervalDesc"),
						},
						{
							min: STUDY_SETTINGS_LIMITS.maximumInterval.min,
							max: STUDY_SETTINGS_LIMITS.maximumInterval.max,
							step: 1,
							value: settings.fsrsParameters.maximumInterval,
							onChange: (value) =>
								writeSettings(
									{
										fsrsParameters: {
											...host.settings.read().fsrsParameters,
											maximumInterval: value,
										},
									},
									false,
								),
						},
					);
				});

				page.group("maintenance", t("settings.deckMaintenanceGroup"), (group) => {
					group.button(
						"clean-tags",
						{
							name: t("settings.cleanTagsName"),
							description: t("settings.cleanTagsDesc"),
						},
						{
							label: t("settings.refreshAndCleanTags"),
							disabled: isLoadingTags || settings.flashcardTags.length === 0,
							onPress: () => refreshAvailableTags({ cleanConfiguredTags: true }),
						},
					);
				});

				page.group("help", t("settings.helpGroup"), (group) => {
					group.row("usage", {
						name: t("settings.helpName"),
						description: [
							{ kind: "paragraph", text: t("settings.cardFormatTitle") },
							{ kind: "code", text: t("settings.cardFormatExample") },
							{ kind: "paragraph", text: t("settings.shortcutsTitle") },
							{
								kind: "list",
								items: [
									t("settings.shortcutSpace"),
									t("settings.shortcutAgain"),
									t("settings.shortcutHard"),
									t("settings.shortcutGood"),
									t("settings.shortcutEasy"),
									t("settings.shortcutTrash"),
									t("settings.shortcutPrevious"),
								],
							},
						],
					});
				});
			});
		},
		activate: () => {
			pronunciationUnsubscribe ??= deps.pronunciation.subscribe(() =>
				host.settingsTab.refresh(FLASHCARD_SECTION_ID),
			);
		},
		hide: () => {
			pronunciationUnsubscribe?.();
			pronunciationUnsubscribe = null;
		},
	};
}

function getUnusedTags(availableTags: string[], configuredTags: string[]): string[] {
	const configured = new Set(configuredTags.map((tag) => tag.trim().toLowerCase()));
	return availableTags.filter((tag) => !configured.has(tag.trim().toLowerCase()));
}

function parsePronunciationAccent(value: string): PronunciationAccent {
	return value === "en-US" || value === "en-GB" ? value : "system";
}

function parsePronunciationRate(value: string): PronunciationRate {
	return value === "slow" ? "slow" : "normal";
}
