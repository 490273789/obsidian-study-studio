import React from "react";
import { Notice, Platform, type Plugin } from "obsidian";
import { BookOpen } from "lucide-react";
import type { AiService } from "../../core/ai";
import type { OutboundPort } from "../../core/net";
import { DictionaryRuntime } from "./domain/dictionaryRuntime";
import { dictionaryStrings } from "./strings/dictionary";
import type { Language } from "../../core/shared/types";
import type { CardSourceMutation } from "../../core/shared/cardSourceMutation";
import { FlashcardButton } from "../../core/ui/primitives/Button";
import { DictionaryFavoriteView, DictionaryView } from "./ui";
import { playDictionaryAudio, stopDictionaryAudio } from "./ui/audio";
import { DictionaryFavoriteModal } from "./obsidian/favoriteModal";
import { DictionaryFavoriteBatchModal } from "./obsidian/favoriteBatchModal";
import { FavoriteCategoryModal } from "./obsidian/favoriteCategoryModal";
import { DictionaryFavoritePresentation } from "./obsidian/favoritePresentation";
import { ObsidianDictionaryFavoriteStore } from "./obsidian/favoriteStore";
import { DictionarySettingsEditor } from "./obsidian/settingsEditor";
import { createDictionarySettingsStore, DEVICE_CATALOG_KEY } from "./obsidian/settingsStore";
import { LookupAssistantCard } from "./ui/LookupAssistantCard";
import { DEFAULT_LOOKUP_ASSISTANT_SETTINGS } from "./domain/configuration";
import {
	isEnglishWordOrPhrase,
	LookupAssistantSession,
	orderSelectionDictionaries,
	resolveSelectionSourceIds,
} from "./domain/lookupAssistantSession";
import { DEFAULT_OPEN_MAIN_SHORTCUT, parseOpenMainShortcut } from "./domain/openMainShortcut";
import type { LookupAssistantSettings } from "./domain/types";
import { selectionHelperStrings } from "../../core/selectionHelper/strings/selectionPopup";
import type {
	SelectionSlotAction,
	SelectionSlotDefinition,
	SelectionSlotSettingsContext,
} from "../../core/selectionHelper/domain/types";
import type { SettingsGroupBuilder } from "../../core/settings/presentation";
import { createReactItemView } from "../../core/host/reactItemView";
import { defineFeatureLifetime } from "../../core/host/featureLifetime";
import { cls } from "../../core/shared/classNames";
import styles from "./ui/Dictionary.module.scss";
import type {
	WorkbenchHost,
	WorkbenchModule,
	WorkbenchSettingsSection,
} from "../../core/host/workbench";

const OPEN_COMMAND_ID = "open-dictionary";
const LOOKUP_SELECTION_COMMAND_ID = "dictionary-lookup-selection";

/** Settings section id this feature contributes. */
const DICTIONARY_SECTION_ID = "dictionary";

/** Obsidian view types of the dictionary lookup view and the favorites sidebar. */
const VIEW_TYPE_DICTIONARY = "flashcard-dictionary-view";
export const VIEW_TYPE_DICTIONARY_FAVORITE = "flashcard-dictionary-favorite-view";

interface DictionaryFeatureDeps {
	sourceEdits?: CardSourceMutation;
	ai: AiService;
	net: OutboundPort;
	plugin: Plugin;
}

export interface DictionaryFeature extends WorkbenchModule<"dictionary"> {
	readonly lookupSlot: SelectionSlotDefinition;
	readonly selectionAction: SelectionSlotAction;
}

type DictionaryWorkbenchHost = WorkbenchHost<"dictionary">;

/**
 * The 词典 workbench feature: dictionary lookup, the favorites sidebar, and the
 * dictionary settings section. Owns its runtime, its views, its chrome, and its
 * persisted settings slice.
 */
export function createDictionaryFeature(deps: DictionaryFeatureDeps): DictionaryFeature {
	let active: {
		host: DictionaryWorkbenchHost;
		runtime: DictionaryRuntime;
		store: ReturnType<typeof createDictionarySettingsStore>;
		favorites: DictionaryFavoritePresentation;
	} | null = null;
	let lookupSettingsSaving = false;
	const searchFocus = new Map<HTMLElement, () => void>();

	const openSettings = (host: DictionaryWorkbenchHost): void => {
		host.settingsTab.open(DICTIONARY_SECTION_ID);
	};

	/** A view only resets its session once the last leaf of that type is gone. */
	const resetWhenClosed = (
		host: DictionaryWorkbenchHost,
		viewType: string,
		reset: () => void,
	): void => {
		queueMicrotask(() => {
			if (host.app.workspace.getLeavesOfType(viewType).length === 0) reset();
		});
	};

	const openPage = async (host: DictionaryWorkbenchHost): Promise<void> => {
		try {
			await host.activateView(VIEW_TYPE_DICTIONARY, { mainTab: true });
			const workspace = host.app.workspace;
			const leaf = workspace
				.getLeavesOfType(VIEW_TYPE_DICTIONARY)
				.find((candidate) => candidate.getRoot() === workspace.rootSplit);
			if (!leaf) return;
			for (const [root, focus] of searchFocus) {
				if (leaf.view.containerEl.contains(root)) {
					focus();
					break;
				}
			}
		} catch (error) {
			console.error("Failed to open the dictionary view:", error);
			new Notice(dictionaryStrings(host.settings.read().language).openFailed);
		}
	};

	const openQuery = async (
		host: DictionaryWorkbenchHost,
		dictionary: DictionaryRuntime,
		query: string,
		mainTab = false,
	): Promise<void> => {
		const strings = dictionaryStrings(host.settings.read().language);
		try {
			const lookup = dictionary.query.send({ type: "lookup", query });
			await host.activateView(VIEW_TYPE_DICTIONARY, mainTab ? { mainTab: true } : undefined);
			await lookup;
		} catch (error) {
			console.error("Failed to open the dictionary view:", error);
			new Notice(strings.openFailed);
		}
	};

	const enabledLookupSources = (): {
		id: string;
		label: string;
		kind: "dictionary" | "ai";
	}[] => {
		if (!active) return [];
		return active.runtime.settings
			.getDictionarySettings()
			.sources.filter((s) => s.enabled)
			.map((s) => ({
				id: s.id,
				label: s.label,
				kind: s.kind === "ai" ? "ai" : "dictionary",
			}));
	};

	const lookupPreferences = (): LookupAssistantSettings =>
		active
			? active.store.getDictionarySettings().lookupAssistant
			: DEFAULT_LOOKUP_ASSISTANT_SETTINGS;

	const createLookupAssistantSession = (word: string) => {
		const prefs = lookupPreferences();
		return new LookupAssistantSession({
			initialWord: word,
			availableSources: enabledLookupSources(),
			selectedDictionaries: prefs.selectedDictionaries,
			selectionRequired: prefs.selectionRequired,
			dictionaryOrder: prefs.dictionaryOrder,
			createQuerySession: (query, sourceIds) =>
				active?.runtime.createSelectionLookupSession(query, sourceIds) ?? null,
		});
	};

	const contributeLookupSettings = (
		group: SettingsGroupBuilder,
		context: SelectionSlotSettingsContext,
	): void => {
		if (!active) return;
		const prefs = lookupPreferences();
		const sources = enabledLookupSources();
		const strings = dictionaryStrings(context.language).lookupAssistantSettings;
		const disabled = context.disabled || lookupSettingsSaving;

		const saveLookupAssistant = async (patch: Partial<LookupAssistantSettings>) => {
			if (!active || lookupSettingsSaving) return;
			lookupSettingsSaving = true;
			context.refresh();
			try {
				const saved = await active.store.updateDictionarySettings((draft) => {
					Object.assign(draft.lookupAssistant, patch);
				});
				if (!saved) throw new Error("Could not save lookup assistant preferences");
			} finally {
				lookupSettingsSaving = false;
				context.refresh();
			}
		};

		const setOpenMainShortcut = async (value: string) => {
			const shortcut = parseOpenMainShortcut(value);
			if (!shortcut) {
				new Notice(strings.shortcutInvalid);
				context.refresh();
				return;
			}
			await saveLookupAssistant({ openMainShortcut: shortcut });
		};

		const toggleDictionary = async (id: string, enabled: boolean) => {
			const { selectedDictionaries: configured, selectionRequired } = lookupPreferences();
			const base =
				selectionRequired || configured.length > 0
					? [...configured]
					: sources.map((source) => source.id);
			const selectedDictionaries = enabled
				? Array.from(new Set([...base, id]))
				: base.filter((item) => item !== id);
			await saveLookupAssistant({
				selectedDictionaries,
				selectionRequired: selectedDictionaries.length === 0,
			});
		};

		const moveDictionary = async (fromIndex: number, toIndex: number) => {
			const currentOrder = lookupPreferences().dictionaryOrder;
			const dictionaryOrder = orderSelectionDictionaries(sources, currentOrder).map(
				(source) => source.id,
			);
			const [moved] = dictionaryOrder.splice(fromIndex, 1);
			if (!moved) return;
			dictionaryOrder.splice(toIndex, 0, moved);
			// Keep preferences for dictionaries that are temporarily unavailable.
			const available = new Set(dictionaryOrder);
			await saveLookupAssistant({
				dictionaryOrder: [
					...dictionaryOrder,
					...currentOrder.filter((id) => !available.has(id)),
				],
			});
		};

		group.row(
			"open-main-shortcut",
			{
				name: strings.openMainShortcut,
				description: strings.openMainShortcutDesc,
			},
			(row) => {
				row.keybinding("binding", {
					value: prefs.openMainShortcut,
					disabled,
					emptyLabel: DEFAULT_OPEN_MAIN_SHORTCUT,
					recordingLabel: strings.shortcutRecording,
					conflictMessage: strings.shortcutInvalid,
					unavailableValues: [],
					onChange: setOpenMainShortcut,
				});
				row.button("reset", {
					label: strings.shortcutReset,
					disabled: disabled || prefs.openMainShortcut === DEFAULT_OPEN_MAIN_SHORTCUT,
					onPress: () => setOpenMainShortcut(DEFAULT_OPEN_MAIN_SHORTCUT),
				});
			},
		);

		if (sources.length === 0) return;
		const selectedSet = new Set(
			prefs.selectionRequired || prefs.selectedDictionaries.length > 0
				? prefs.selectedDictionaries
				: sources.map((source) => source.id),
		);
		group.reorderable(
			"dictionary-selection",
			{
				name: strings.dictSelectionHeading,
				description: selectedSet.size
					? strings.dictSelectionDesc
					: strings.dictSelectionRequired,
			},
			{
				allowDrag: true,
				disabled,
				items: orderSelectionDictionaries(sources, prefs.dictionaryOrder).map(
					(dictionary) => ({
						id: dictionary.id,
						label: dictionary.label,
						kindLabel: "",
						enabled: selectedSet.has(dictionary.id),
						onToggle: (enabled) => toggleDictionary(dictionary.id, enabled),
					}),
				),
				onMove: moveDictionary,
				tooltips: {
					drag: strings.dictDrag,
					moveUp: strings.dictMoveUp,
					moveDown: strings.dictMoveDown,
				},
			},
		);
	};

	const lookupSlot: SelectionSlotDefinition = {
		acceptsText: isEnglishWordOrPhrase,
		contributeSettings: contributeLookupSettings,
		render: (props) => {
			return (
				<LookupAssistantCard
					{...props}
					createSession={createLookupAssistantSession}
					openMainShortcut={lookupPreferences().openMainShortcut}
					openFavorite={async (word) => {
						if (!active) return;
						await active.favorites.open(word);
					}}
					openInMainTab={async (query) => {
						if (!active) return;
						await openQuery(active.host, active.runtime, query, true);
					}}
				/>
			);
		},
	};
	const selectionAction: SelectionSlotAction = {
		id: "lookup",
		label: (language) => selectionHelperStrings(language).lookup,
		icon: <BookOpen aria-hidden="true" />,
		isPrimary: true,
		keyEquivalents: ["1"],
		slotId: "dictionary",
		isEligible: (ctx) => {
			if (!isEnglishWordOrPhrase(ctx.text)) return false;
			const prefs = lookupPreferences();
			return (
				resolveSelectionSourceIds(
					enabledLookupSources(),
					prefs.selectedDictionaries,
					prefs.dictionaryOrder,
					prefs.selectionRequired,
				).length > 0
			);
		},
	};

	/**
	 * The 词典 feature keeps both views registered while disabled: the previous
	 * adapters rendered this placeholder instead of the lookup UI.
	 */
	const renderDictionaryBody = (
		host: DictionaryWorkbenchHost,
		language: Language,
		body: () => React.ReactNode,
	): React.ReactNode => {
		if (host.settings.read().dictionary.enabled) return body();
		const strings = dictionaryStrings(language);
		return (
			<div className={cls("flashcard-dictionary-disabled", styles.disabled)}>
				<p className="fc-kicker">{strings.disabled}</p>
				<FlashcardButton variant="primary" onClick={() => openSettings(host)}>
					{strings.openSettings}
				</FlashcardButton>
			</div>
		);
	};

	const section = (editor: DictionarySettingsEditor): WorkbenchSettingsSection => {
		return {
			id: DICTIONARY_SECTION_ID,
			category: "content",
			order: 3,
			label: (language) => dictionaryStrings(language).settingsHeading,
			presentation: () => editor.presentation(),
			activate: () => editor.activate(),
			hide: () => editor.hide(),
		};
	};

	const module = defineFeatureLifetime({
		id: "dictionary",
		start: (host, lifetime) => {
			const store = createDictionarySettingsStore(
				host.settings,
				Platform.isDesktopApp ? { app: host.app, device: window.localStorage } : undefined,
			);
			const dictionary = lifetime.own(
				new DictionaryRuntime({
					favoriteStore: new ObsidianDictionaryFavoriteStore(host.app, deps.sourceEdits),
					app: host.app,
					settings: store,
					ai: deps.ai,
					language: () => host.settings.read().language,
					net: deps.net,
					notify: (message) => new Notice(message),
				}),
			);
			let batchModal: DictionaryFavoriteBatchModal | null = null;
			const openBatchFavorite = (): void => {
				if (batchModal) return;
				batchModal = new DictionaryFavoriteBatchModal(
					host.app,
					dictionary.createFavoriteBatch(),
					() => host.settings.read().language,
					() => {
						batchModal = null;
					},
				);
				batchModal.open();
			};
			lifetime.defer(() => batchModal?.forceClose());
			const favorites = lifetime.own(
				new DictionaryFavoritePresentation({
					session: dictionary.favorites,
					mode: () => host.settings.read().dictionary.favoriteOpenMode,
					sidebar: {
						open: () =>
							host.activateView(VIEW_TYPE_DICTIONARY_FAVORITE, {
								rightSidebar: true,
							}),
					},
					createModal: (onClosing) =>
						new DictionaryFavoriteModal(
							host.app,
							dictionary.favorites,
							() => host.settings.read().language,
							onClosing,
							() =>
								new FavoriteCategoryModal(
									host.app,
									dictionary.categories,
									dictionaryStrings(host.settings.read().language),
									{ kind: "create", select: true },
								).open(),
						),
					reportOpenFailure: (error) => {
						console.error("Failed to open the dictionary favorite form:", error);
						new Notice(
							dictionaryStrings(host.settings.read().language).favoriteOpenFailed,
						);
					},
				}),
			);
			active = { host, runtime: dictionary, favorites, store };
			if (Platform.isDesktopApp) {
				const changed = (event: StorageEvent) => {
					if (event.key !== DEVICE_CATALOG_KEY && event.key !== null) return;
					dictionary.applySettings();
					host.settingsTab.refresh();
				};
				window.addEventListener("storage", changed);
				lifetime.defer(() => window.removeEventListener("storage", changed));
			}
			const editor = new DictionarySettingsEditor(
				dictionary,
				deps.ai,
				() => host.settings.read().language,
				// Source changes also affect the selection helper's dictionary choices.
				() => host.settingsTab.refresh(),
			);
			lifetime.defer(() => {
				editor.hide();
				searchFocus.clear();
				stopDictionaryAudio();
				lookupSettingsSaving = false;
				active = null;
			});

			host.registerView(
				VIEW_TYPE_DICTIONARY,
				createReactItemView({
					type: VIEW_TYPE_DICTIONARY,
					icon: "book-open",
					title: (language) => dictionaryStrings(language).displayName,
					// The sandbox document receives the current appearance mode independently of CSS.
					trackTheme: true,
					acquire: ({ rootEl }) => {
						let input: HTMLInputElement | null = null;
						let pending = false;
						searchFocus.set(rootEl, () => {
							pending = true;
							if (input) {
								pending = false;
								input.focus();
							}
						});
						return {
							resource: (element: HTMLInputElement | null): void => {
								input = element;
								if (input && pending) {
									pending = false;
									input.focus();
								}
							},
							dispose: () => {
								pending = false;
								input = null;
								searchFocus.delete(rootEl);
							},
						};
					},
					readSettings: () => host.settings.read(),
					renderErrorMessage: (language) => dictionaryStrings(language).openFailed,
					onClose: () =>
						resetWhenClosed(
							host,
							VIEW_TYPE_DICTIONARY,
							() => void dictionary.query.send({ type: "clear" }),
						),
					render: ({ language, theme, resource }) =>
						renderDictionaryBody(host, language, () => (
							<DictionaryView
								query={dictionary.query}
								searchInputRef={resource}
								language={language}
								onOpenFavorite={(word) => favorites.open(word)}
								onOpenBatchFavorite={openBatchFavorite}
								onOpenSettings={() => openSettings(host)}
								onPlayAudio={async (url) => {
									if (!(await playDictionaryAudio(url))) {
										new Notice(dictionaryStrings(language).errors.network);
									}
								}}
								theme={theme}
							/>
						)),
				}),
			);
			host.registerView(
				VIEW_TYPE_DICTIONARY_FAVORITE,
				createReactItemView({
					type: VIEW_TYPE_DICTIONARY_FAVORITE,
					icon: "bookmark",
					title: (language) => dictionaryStrings(language).favoriteSidebarTitle,
					readSettings: () => host.settings.read(),
					renderErrorMessage: (language) =>
						dictionaryStrings(language).favoriteRenderFailed,
					acquire: () => ({ resource: undefined, dispose: favorites.attachSidebar() }),
					render: ({ language }) =>
						renderDictionaryBody(host, language, () => (
							<DictionaryFavoriteView
								session={dictionary.favorites}
								language={language}
								onCreateCategory={() =>
									new FavoriteCategoryModal(
										host.app,
										dictionary.categories,
										dictionaryStrings(language),
										{ kind: "create", select: true },
									).open()
								}
							/>
						)),
				}),
			);

			host.catalog({
				id: "dictionary",
				icon: BookOpen,
				order: 20,
				title: (language) => dictionaryStrings(language).displayName,
				openCommandId: OPEN_COMMAND_ID,
				settingsSectionId: DICTIONARY_SECTION_ID,
				available: () => host.settings.read().dictionary.enabled,
				open: () => openPage(host),
			});
			host.settingsSection(section(editor));

			return () => {
				dictionary.applySettings();
				favorites.refresh();
				const strings = dictionaryStrings(host.settings.read().language);
				host.chrome((chrome) => {
					if (!host.settings.read().dictionary.enabled) return;
					chrome.command({
						id: LOOKUP_SELECTION_COMMAND_ID,
						name: strings.selectionCommand,
						selection: {
							run: (selection) => void openQuery(host, dictionary, selection),
						},
					});
				});
			};
		},
	});

	return { ...module, lookupSlot, selectionAction };
}
