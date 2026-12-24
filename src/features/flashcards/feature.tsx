import type { AiService } from "../../core/ai";
import { AI_ENGINE_SECTION_ID } from "../../core/host/sectionIds";
import { createReadingNotes } from "./obsidian/readingNotes";
import { Notice, Platform, type Plugin } from "obsidian";
import { Layers } from "lucide-react";
import { createTranslator, flashcardTranslator } from "./strings/index";
import type { CardSourceMutation } from "../../core/shared/cardSourceMutation";
import { DeckSourceEditException, formatCardSnippet } from "./domain/cards/cardSourceText";
import { createFlashcardSettingsSection, FLASHCARD_SECTION_ID } from "./obsidian/settingsSection";
import type { OutboundPort } from "../../core/net";
import type { WorkbenchStore } from "../../core/storage/workbenchStore";
import { createDeckIndexCacheStore } from "../../core/storage/deckIndexCache";
import type { SerializedDeck } from "./domain/storage/persistenceTypes";
import {
	createFlashcardPersistence,
	type FlashcardPersistence,
} from "./domain/storage/flashcardPersistence";
import {
	createDeckHome,
	type DeckHome,
	type DeckHomeEvent,
	type DeckHomeSettingsPatch,
} from "./domain/decks/deckHome";
import { exportDeckToPdf } from "./domain/decks/deckPdfExporter";
import { createObsidianDeckPdfPort } from "./obsidian/deckPdfAdapter";
import {
	createCardIdentityContinuity,
	type CardIdentityContinuity,
	type ResolutionOutcome,
} from "./domain/identity/cardIdentityContinuity";
import { createCardIdentity } from "./domain/identity/cardIdentity";
import { describeSynchronizationOutcome } from "./domain/identity/synchronizationFeedback";
import { createPronunciationRuntime, type PronunciationRuntime } from "./domain/pronunciation";
import { createSessionLifecycle, type SessionLifecycle } from "./domain/sessions/sessionLifecycle";
import { CardIdentityMigrationModal, CardIdentityRepairModal } from "./obsidian/continuityModals";
import { createObsidianContinuitySourceStore } from "./obsidian/continuityAdapters";
import { createSessionJournalStore } from "./obsidian/sessionJournalAdapter";
import { WorkbenchFlashcardAuthority } from "./obsidian/workbenchFlashcardAuthority";
import { FlashcardApp } from "./ui/FlashcardApp";
import { createReactItemView } from "../../core/host/reactItemView";
import { defineFeatureLifetime } from "../../core/host/featureLifetime";
import type { WorkbenchHost } from "../../core/host/workbench";

/** Obsidian view type of the 闪卡 workbench view. */
const VIEW_TYPE_FLASHCARD = "flashcard-view";

const OPEN_COMMAND_ID = "open-flashcard-view";
const SYNC_COMMAND_ID = "sync-flashcard-decks";
const MIGRATE_IDENTITIES_COMMAND_ID = "migrate-card-identities";
const REPAIR_IDENTITIES_COMMAND_ID = "repair-card-identities";

interface FlashcardFeatureDeps {
	ai: Pick<AiService, "generate"> & Partial<Pick<AiService, "getSnapshot">>;
	store: WorkbenchStore;
	net: OutboundPort;
	plugin?: Plugin;
	repository?: FlashcardPersistence;
}

interface FlashcardServices {
	sessionLifecycle: SessionLifecycle;
	cardIdentityContinuity: CardIdentityContinuity;
	deckHome: DeckHome;
	pronunciationRuntime: PronunciationRuntime;
}

type FlashcardWorkbenchHost = WorkbenchHost<"flashcards">;

/**
 * The 闪卡 workbench feature: 题库首页, 学习会话, 刷题会话, 拼写会话, 单词表, PDF 导出,
 * 卡片身份维护, and the flashcards settings section. Owns every deep module that no
 * other feature uses yet; the repository receives a feature-owned authority adapter
 * instead of the shared store's generic document interface.
 */
export function createFlashcardFeature(deps: FlashcardFeatureDeps) {
	let services: FlashcardServices | null = null;
	let exportNotice: Notice | null = null;

	const t = (host: FlashcardWorkbenchHost) => createTranslator(host.settings.read().language);

	const activeServices = (): FlashcardServices => {
		if (!services) throw new Error("Flashcard feature is not running");
		return services;
	};

	/** A deck settings patch writes both per-deck maps in one durable commit. */
	const saveDeckSettingsPatch = async (
		host: FlashcardWorkbenchHost,
		patch: DeckHomeSettingsPatch,
	): Promise<void> => {
		const deckStudySettings = { ...host.settings.read().deckStudySettings };
		if (patch.overrides === null) {
			delete deckStudySettings[patch.deckId];
		} else {
			deckStudySettings[patch.deckId] = patch.overrides;
		}
		const wordLearningDecks = { ...host.settings.read().wordLearningDecks };
		if (patch.wordLearningEnabled) {
			wordLearningDecks[patch.deckId] = true;
		} else {
			delete wordLearningDecks[patch.deckId];
		}
		await host.settings.update({ deckStudySettings, wordLearningDecks });
	};

	// ------------------------------------------------------------------
	// Deck-home reporting and card identity maintenance
	// ------------------------------------------------------------------

	const reportDeckHomeEvent = (host: FlashcardWorkbenchHost, event: DeckHomeEvent): void => {
		const strings = t(host);
		if (event.kind === "refresh-completed") {
			const message = describeSynchronizationOutcome(
				event.outcome,
				activeServices().cardIdentityContinuity.inspect(),
				host.settings.read().language,
			);
			if (message) new Notice(message, 12000);
			return;
		}
		if (event.kind === "migration-completed") {
			showIdentityResolutionOutcome(host, event.outcome);
			return;
		}
		if (event.kind === "settings-save-failed") {
			new Notice(strings("notice.deckSettingsSaveFailed", { message: event.message }));
			return;
		}
		if (event.kind === "reorder-failed") {
			new Notice(strings("notice.deckOrderSaveFailed", { message: event.message }));
			return;
		}
		if (event.kind === "export-progress") {
			const message =
				event.progress.phase === "rendering"
					? strings("notice.pdfExportRendering", {
							completed: event.progress.completed,
							total: event.progress.total,
						})
					: strings("notice.pdfExportGenerating");
			if (exportNotice) {
				exportNotice.setMessage(message);
			} else {
				exportNotice = new Notice(message, 0);
			}
			return;
		}
		exportNotice?.hide();
		exportNotice = null;
		if (event.kind === "export-completed") {
			if (event.result.kind === "saved") {
				new Notice(
					strings("notice.pdfExportSaved", { filePath: event.result.filePath }),
					8000,
				);
			}
			return;
		}
		new Notice(strings("notice.pdfExportFailed", { message: event.message }));
	};

	const showIdentityResolutionOutcome = (
		host: FlashcardWorkbenchHost,
		outcome: ResolutionOutcome,
	): void => {
		const strings = t(host);
		if (outcome.kind === "applied") {
			new Notice(strings("identity.migrationApplied"));
			return;
		}
		if (outcome.kind === "resumable") {
			new Notice(strings("identity.operationResumable"));
			return;
		}
		if (outcome.kind === "failed") {
			new Notice(strings("identity.operationFailed", { message: outcome.message }));
			return;
		}
		new Notice(
			strings(
				outcome.reason === "active-session"
					? "identity.migrationBlocked"
					: outcome.reason === "legacy-source-mismatch"
						? "identity.migrationSourceMismatch"
						: "identity.previewExpired",
			),
		);
	};

	const applyIdentityResolution = async (
		host: FlashcardWorkbenchHost,
		resolution: Promise<ResolutionOutcome>,
		type: "migration" | "repair",
	): Promise<void> => {
		const outcome = await resolution;
		const strings = t(host);
		if (outcome.kind === "applied") {
			new Notice(
				strings(
					type === "migration" ? "identity.migrationApplied" : "identity.repairApplied",
				),
			);
			return;
		}
		if (outcome.kind === "resumable") {
			new Notice(strings("identity.operationResumable"));
			return;
		}
		if (outcome.kind === "failed") {
			new Notice(strings("identity.operationFailed", { message: outcome.message }));
			return;
		}
		new Notice(
			strings(
				outcome.reason === "active-session"
					? "identity.migrationBlocked"
					: outcome.reason === "legacy-source-mismatch"
						? "identity.migrationSourceMismatch"
						: "identity.previewExpired",
			),
		);
	};

	const openIdentityMigration = async (host: FlashcardWorkbenchHost): Promise<void> => {
		const { cardIdentityContinuity, deckHome } = activeServices();
		const ownerId = "command:migrate-card-identities";
		const request = await deckHome.act({ kind: "request-migration", ownerId });
		if (request.kind === "rejected" && request.reason === "migration-unavailable") {
			new Notice(t(host)("identity.noMigration"));
			return;
		}
		if (request.kind !== "confirmation-required") return;
		const preview = cardIdentityContinuity.inspect().migration;
		if (!preview) {
			await deckHome.act({
				kind: "continue",
				ownerId,
				continuation: request.continuation,
				confirmed: false,
			});
			return;
		}
		new CardIdentityMigrationModal(
			host.app,
			preview,
			t(host),
			() => {
				void deckHome.act({
					kind: "continue",
					ownerId,
					continuation: request.continuation,
					confirmed: true,
				});
			},
			() => {
				void deckHome.act({
					kind: "continue",
					ownerId,
					continuation: request.continuation,
					confirmed: false,
				});
			},
		).open();
	};

	const openIdentityRepair = async (host: FlashcardWorkbenchHost): Promise<void> => {
		const { cardIdentityContinuity } = activeServices();
		const outcome = await cardIdentityContinuity.synchronize();
		if (outcome.kind === "failed") {
			new Notice(t(host)("identity.syncFailed", { message: outcome.message }));
			return;
		}
		const issue = cardIdentityContinuity.inspect().issues[0];
		if (!issue) {
			new Notice(t(host)("identity.noRepair"));
			return;
		}
		new CardIdentityRepairModal(
			host.app,
			issue,
			t(host),
			(successors) => {
				void applyIdentityResolution(
					host,
					cardIdentityContinuity.resolve({
						kind: "repair",
						ticket: issue.ticket,
						issueId: issue.id,
						successors,
					}),
					"repair",
				);
			},
			() => new Notice(t(host)("identity.duplicateAssignment")),
		).open();
	};

	const runIdentitySynchronization = async (host: FlashcardWorkbenchHost): Promise<void> => {
		const { cardIdentityContinuity, deckHome } = activeServices();
		const outcome = await deckHome.act({ kind: "refresh" });
		if (outcome.kind === "applied" && cardIdentityContinuity.inspect().issues.length === 0) {
			new Notice(t(host)("identity.syncCurrent"));
		}
	};

	const module = defineFeatureLifetime({
		id: "flashcards",
		start: (host, lifetime) => {
			const createOwnedPersistence = (): FlashcardPersistence => {
				const journal = createSessionJournalStore(
					host.app?.vault?.adapter,
					deps.plugin?.manifest?.dir,
				);
				return createFlashcardPersistence({
					authority: new WorkbenchFlashcardAuthority({
						store: deps.store,
						adapter: host.app?.vault?.adapter,
						pluginDirectory: deps.plugin?.manifest?.dir,
					}),
					deckIndex: createDeckIndexCacheStore<SerializedDeck>(
						host.app?.vault?.adapter,
						deps.plugin?.manifest?.dir,
					),
					journal: journal ? { store: journal } : null,
					initialSettings: host.settings.read(),
				});
			};
			const repo = deps.repository ?? lifetime.own(createOwnedPersistence());
			void repo.prepare();
			const sessionLifecycleWiring = createSessionLifecycle(repo.sessions);
			// The lifecycle subscribes to repository source changes itself; the feature
			// only owns its lifetime.
			lifetime.defer(() => sessionLifecycleWiring.lifecycle.dispose());
			const cardIdentityContinuity = createCardIdentityContinuity({
				sources: createObsidianContinuitySourceStore(host.app, (release) =>
					lifetime.defer(release),
				),
				state: repo.continuity,
				sessions: sessionLifecycleWiring.continuitySessions,
				createIdentity: createCardIdentity,
			});
			const pronunciationRuntime = lifetime.own(
				createPronunciationRuntime(host.settings.read().pronunciation, {
					persistSettings: async (pronunciation) => {
						await host.settings.update({ pronunciation: { ...pronunciation } });
					},
				}),
			);
			const deckHome = lifetime.own(
				createDeckHome({
					repository: repo.deckHome,
					identity: cardIdentityContinuity,
					saveSettingsPatch: async (patch) => saveDeckSettingsPatch(host, patch),
					saveDeckOrder: async (deckOrder) => {
						await host.settings.update({ deckOrder: [...deckOrder] });
					},
					exportDeck: async (deck, onProgress) => {
						if (!Platform.isDesktopApp) {
							throw new Error(t(host)("notice.pdfExportDesktopOnly"));
						}
						return exportDeckToPdf(
							deck,
							{
								frontColumn: t(host)("common.cardFront"),
								backColumn: t(host)("common.cardBack"),
								cardCount: (count) => t(host)("pdf.cardCount", { count }),
								saveDialogTitle: t(host)("pdf.saveDialogTitle"),
							},
							createObsidianDeckPdfPort(host.app),
							{ onProgress },
						);
					},
					report: (event) => reportDeckHomeEvent(host, event),
				}),
			);
			services = {
				sessionLifecycle: sessionLifecycleWiring.lifecycle,
				cardIdentityContinuity,
				deckHome,
				pronunciationRuntime,
			};
			lifetime.defer(() => {
				exportNotice?.hide();
				exportNotice = null;
				services = null;
			});

			host.registerView(
				VIEW_TYPE_FLASHCARD,
				createReactItemView({
					type: VIEW_TYPE_FLASHCARD,
					icon: "layers",
					title: (language) => createTranslator(language)("main.viewTitle"),
					readSettings: () => host.settings.read(),
					renderErrorMessage: (language) =>
						createTranslator(language)("notice.viewRenderFailed"),
					translator: flashcardTranslator,
					onOpen: () => {
						void deckHome.act({ kind: "refresh" });
					},
					onClose: () => pronunciationRuntime.stop(),
					render: ({ app, settings, rootEl }) => (
						<FlashcardApp
							reading={{
								ai: deps.ai,
								getCard: (deckId, id) => repo.sessions.getCard(deckId, id),
								notes: createReadingNotes(app),
								openSettings: () => host.settingsTab.open(AI_ENGINE_SECTION_ID),
								defaultEngineName: () => {
									const snapshot = deps.ai.getSnapshot?.();
									if (!snapshot) return null;
									const { engines, defaults } = snapshot.settings;
									const llmEngines = engines.filter((e) => e.kind === "llm");
									const preferred = defaults.llm
										? llmEngines.find((e) => e.id === defaults.llm)
										: undefined;
									const engine = preferred ?? llmEngines[0];
									if (!engine || engine.kind !== "llm") return null;
									const label = engine.name || engine.model || engine.provider;
									return label.trim() || null;
								},
								remember: async (patch) => {
									await host.settings.update((current) => ({
										readingPreferences: {
											...current.readingPreferences,
											...patch,
										},
									}));
								},
								notify: (message) => {
									new Notice(message);
								},
							}}
							app={app}
							modalHost={rootEl}
							cardIdentityContinuity={cardIdentityContinuity}
							sessionLifecycle={sessionLifecycleWiring.lifecycle}
							pronunciationRuntime={pronunciationRuntime}
							deckHome={deckHome}
							settings={settings}
							onOpenSettings={() => host.settingsTab.open(FLASHCARD_SECTION_ID)}
							shortcuts={host.featureShortcuts()}
						/>
					),
				}),
			);

			// Catalog identity powers generated open commands and the feature shortcuts
			// displayed on the flashcard landing page.
			host.catalog({
				id: "flashcards",
				icon: Layers,
				order: 0,
				title: (language) => createTranslator(language)("main.viewTitle"),
				openCommandId: OPEN_COMMAND_ID,
				shortcutKey: "flashcards",
				settingsSectionId: FLASHCARD_SECTION_ID,
				available: () => true,
				open: () => {
					void host.activateView(VIEW_TYPE_FLASHCARD);
				},
			});
			const settingsSection = createFlashcardSettingsSection({
				host,
				tags: repo.tags,
				continuity: cardIdentityContinuity,
				pronunciation: pronunciationRuntime,
			});
			lifetime.defer(() => settingsSection.hide?.());
			host.settingsSection(settingsSection);

			return () => {
				const strings = t(host);
				host.chrome((chrome) => {
					chrome.ribbon("layers", strings("main.ribbonOpenFlashcards"), () => {
						void host.activateView(VIEW_TYPE_FLASHCARD);
					});
					chrome.command({
						id: SYNC_COMMAND_ID,
						name: strings("main.commandSyncDecks"),
						run: () => {
							void runIdentitySynchronization(host);
						},
					});
					chrome.command({
						id: MIGRATE_IDENTITIES_COMMAND_ID,
						name: strings("main.commandMigrateCardIdentities"),
						run: () => {
							void openIdentityMigration(host);
						},
					});
					chrome.command({
						id: REPAIR_IDENTITIES_COMMAND_ID,
						name: strings("main.commandRepairCardIdentities"),
						run: () => {
							void openIdentityRepair(host);
						},
					});
				});
			};
		},
	});
	const sourceEditAdapter: CardSourceMutation = {
		prepare: (path, expectedContent) =>
			activeServices().cardIdentityContinuity.sourceEdits.prepare(path, expectedContent),
		change: (request) => activeServices().cardIdentityContinuity.sourceEdits.change(request),
		formatSnippet: (content, options) => {
			const newline = options?.newline ?? "\n";
			const rawTag = deps.store
				.getSettings()
				.flashcardTags?.find((tag) => tag.trim())
				?.trim();
			const starterTag = !rawTag
				? "#wordTag"
				: rawTag.startsWith("#")
					? rawTag
					: `#${rawTag}`;
			try {
				const text = formatCardSnippet(content, {
					newline,
					...(options?.forEmptyDeck
						? { starterTag, createIdentity: () => crypto.randomUUID() }
						: {}),
				});
				return { kind: "formatted", text };
			} catch (error) {
				if (error instanceof DeckSourceEditException) {
					const editError = error.editError;
					if (editError.type === "reserved-marker") {
						return { kind: "validation-failed", error: editError };
					}
					if (
						editError.type === "missing-front" ||
						editError.type === "missing-back" ||
						editError.type === "source-file-invalid"
					) {
						return { kind: "validation-failed", error: { type: editError.type } };
					}
				}
				return { kind: "validation-failed", error: { type: "source-file-invalid" } };
			}
		},
	};
	return { ...module, sourceEditAdapter };
}
