import type { Deck, Language } from "../../../core/shared/types";
import type { DeckHome, DeckHomeDestination, DeckHomeOutcome } from "../domain/decks/deckHome";
import type {
	CardIdentityContinuity,
	PluginCardChange,
} from "../domain/identity/cardIdentityContinuity";
import { describeCardChangeOutcome } from "../domain/identity/synchronizationFeedback";
import {
	type LifecycleOutcome,
	type LifecycleReference,
	type SessionLifecycle,
	type SessionStartRequest,
} from "../domain/sessions/sessionLifecycle";
import { errorMessage } from "../../../core/shared/utils";
import { createTranslator } from "../strings";
import * as routes from "./routes";

type ActiveReference = Extract<LifecycleReference, { kind: "active" }>;
type ResultReference = Extract<LifecycleReference, { kind: "result" }>;

interface FlashcardConfirmation {
	readonly title: string;
	readonly message: string;
	readonly confirmText: string;
	readonly tone: "primary" | "danger";
}

export interface CardEditorDraft {
	readonly deckId: string;
	readonly starterDeckName?: string;
	readonly front: string;
	readonly back: string;
	readonly explanation?: string;
}

interface CardEditorSnapshotBase {
	readonly id: number;
	readonly deckId: string;
	readonly starterTag?: string;
	readonly front: string;
	readonly back: string;
	readonly explanation: string;
	readonly saving: boolean;
	readonly error: string | null;
}

type CardEditorSnapshot = CardEditorSnapshotBase &
	({ readonly mode: "create" } | { readonly mode: "edit"; readonly cardId: string });

export interface PageIdentity {
	readonly key: string;
	readonly depth: number;
}

type PageTransitionDirection = "forward" | "backward" | "replace";

interface PageTransition {
	readonly key: string;
	readonly depth: number;
	readonly direction: PageTransitionDirection;
}

interface FlashcardShellSnapshot {
	readonly view: Readonly<routes.ViewState>;
	readonly routeDeck: Deck | null;
	readonly busy: boolean;
	readonly confirmation: (FlashcardConfirmation & { readonly id: number }) | null;
	readonly editor: CardEditorSnapshot | null;
	readonly preparing: boolean;
}

interface FlashcardShellOptions {
	readonly lifecycle: SessionLifecycle;
	readonly home: Pick<DeckHome, "act" | "getDeck" | "subscribe" | "getSnapshot">;
	readonly continuity: Pick<CardIdentityContinuity, "prepareEdit" | "change">;
	readonly ownerId: string;
	readonly language?: Language;
	readonly starterTag?: () => string;
	readonly notify: (message: string) => void;
}

interface ConfirmationRequest {
	readonly lease: object;
	readonly id: number;
	cancelled: boolean;
}

interface PendingConfirmation {
	readonly request: ConfirmationRequest;
	readonly reference?: ActiveReference;
	readonly resolve: (confirmed: boolean) => void;
}

interface EditInteraction {
	readonly id: number;
	readonly controller: AbortController;
}

const INITIAL_TRANSITION: PageTransition = Object.freeze({
	key: "",
	depth: 0,
	direction: "replace",
});

/**
 * View-local shell coordinator owning routes, deck-removal closure, confirmations,
 * card-editing interaction, and page transition direction. Durable session and deck
 * state stay in SessionLifecycle, DeckHome, and CardIdentityContinuity.
 */
export class FlashcardShell {
	private language: Language;
	private starterTagValue: string | null = null;
	private t: ReturnType<typeof createTranslator>;
	private lease: object | null = null;
	private unsubscribeLifecycle: (() => void) | null = null;
	private unsubscribeHome: (() => void) | null = null;
	private readonly listeners = new Set<() => void>();

	private navigationVersion = 0;
	private lifecycleOperation: object | null = null;
	private confirmationVersion = 0;
	private pending: PendingConfirmation | null = null;
	private lastEndNotice: string | null = null;

	private currentEdit: EditInteraction | null = null;
	private nextEditId = 0;
	private transition: PageTransition = INITIAL_TRANSITION;

	private snapshot: FlashcardShellSnapshot = Object.freeze({
		view: Object.freeze({ type: "home" as const }),
		routeDeck: null,
		busy: false,
		confirmation: null,
		editor: null,
		preparing: false,
	});

	constructor(private readonly options: FlashcardShellOptions) {
		this.language = options.language ?? "zh";
		this.t = createTranslator(this.language);
	}

	getSnapshot = (): FlashcardShellSnapshot => this.snapshot;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	setLanguage(language: Language): void {
		this.language = language;
		this.t = createTranslator(language);
	}

	setStarterTag(tag: string): void {
		const trimmed = tag.trim();
		this.starterTagValue = trimmed ? (trimmed.startsWith("#") ? trimmed : `#${trimmed}`) : null;
	}

	/** A reversible view lease supports effect cleanup/setup without ending a shared session. */
	mount(): () => void {
		this.release();
		const lease = {};
		this.lease = lease;
		this.unsubscribeLifecycle = this.options.lifecycle.subscribe(this.lifecycleChanged);
		this.lifecycleChanged();
		return () => {
			if (this.lease === lease) this.release();
		};
	}

	/**
	 * Idempotent for repeated renders of the same page so StrictMode or interrupted
	 * renders do not advance the remembered page transition.
	 */
	resolveTransition(page: PageIdentity): PageTransition {
		if (page.key === this.transition.key) return this.transition;
		const direction: PageTransitionDirection =
			page.depth === this.transition.depth
				? "replace"
				: page.depth > this.transition.depth
					? "forward"
					: "backward";
		this.transition = Object.freeze({ key: page.key, depth: page.depth, direction });
		return this.transition;
	}

	show = (view: routes.ViewState): void => {
		if (!this.lease) return;
		this.navigationVersion++;
		this.confirmationVersion++;
		this.finishConfirmation(false);
		this.publishView(view);
	};

	goHome = (): void => this.show(routes.home());

	navigate = async (destination: DeckHomeDestination, deckId: string): Promise<void> => {
		const lease = this.lease;
		if (!lease) return;
		const version = ++this.navigationVersion;
		const reference = this.options.lifecycle.getSnapshot().reference;
		const outcome = await this.options.home.act({ kind: "navigate", destination, deckId });
		if (!this.isNavigationCurrent(lease, version) || !this.matches(reference)) return;
		if (outcome.kind !== "navigation") {
			this.reportHomeOutcome(outcome);
			return;
		}
		this.publishView(routeForDestination(outcome.destination, outcome.deckId));
	};

	start = async (request: SessionStartRequest): Promise<void> => {
		const lease = this.lease;
		if (!lease || this.lifecycleOperation) return;
		const version = ++this.navigationVersion;
		const outcome = await this.runLifecycle(() => this.options.lifecycle.start(request));
		if (!this.isNavigationCurrent(lease, version) || !this.matches(outcome.snapshot.reference))
			return;
		const fallback =
			request.mode === "study"
				? this.t("notice.todayComplete")
				: request.mode === "spelling" && request.selection.kind === "study-day"
					? this.t("spelling.dayInvalid")
					: request.mode === "challenge"
						? this.t("challenge.noEligible")
						: this.t("notice.deckEmpty");
		if (this.reportLifecycleOutcome(outcome, fallback) && request.mode === "challenge")
			this.publishView(routes.home());
	};

	startChallenge = async (
		request: Extract<SessionStartRequest, { mode: "challenge" }>,
		replaceExisting: boolean,
	): Promise<void> => {
		const reference = this.options.lifecycle.getSnapshot().reference;
		const execute = async () => {
			if (!this.matches(reference)) return;
			await this.start(request);
		};
		if (replaceExisting && request.intent === "new") {
			await this.confirm(
				{
					title: this.t("challenge.restartTitle"),
					message: this.t("challenge.restartConfirm"),
					confirmText: this.t("common.confirm"),
					tone: "danger",
				},
				execute,
			);
		} else await execute();
	};

	exit = async (reference: ActiveReference): Promise<void> => {
		if (this.lifecycleOperation || !this.matches(reference)) return;
		const request = this.beginConfirmation();
		if (!request) return;
		const version = ++this.navigationVersion;
		const confirmed = await this.ask(
			request,
			{
				title: this.t(`${reference.mode}.exitTitle`),
				message: this.t(`${reference.mode}.exitConfirm`),
				confirmText: this.t("common.confirm"),
				tone: "danger",
			},
			reference,
		);
		if (
			!confirmed ||
			!this.isConfirmationCurrent(request) ||
			!this.matches(reference) ||
			this.lifecycleOperation
		)
			return;
		const outcome = await this.runLifecycle(() =>
			this.options.lifecycle.act(reference, { kind: "exit" }),
		);
		if (
			!this.isNavigationCurrent(request.lease, version) ||
			!this.matches(outcome.snapshot.reference)
		)
			return;
		if (this.reportLifecycleOutcome(outcome)) this.publishView(routes.home());
	};

	result = async (
		reference: ResultReference,
		action: "home" | "restart" | "retry-incorrect" | "practice-lapses" | "next-level",
	): Promise<void> => {
		const lease = this.lease;
		const result = this.options.lifecycle.getSnapshot();
		if (
			!lease ||
			this.lifecycleOperation ||
			result.kind !== "result" ||
			!this.matches(reference)
		)
			return;
		const version = ++this.navigationVersion;
		const lifecycleAction =
			action === "restart" &&
			result.mode === "practice" &&
			result.restartOrigin.selection.kind === "identities"
				? "restart-practice"
				: action === "home" || action === "restart"
					? "dismiss"
					: action;
		const outcome = await this.runLifecycle(() =>
			this.options.lifecycle.act(reference, {
				kind: lifecycleAction,
			}),
		);
		if (!this.isNavigationCurrent(lease, version) || !this.matches(outcome.snapshot.reference))
			return;
		const startsCardSet =
			lifecycleAction === "practice-lapses" || lifecycleAction === "restart-practice";
		if (
			!this.reportLifecycleOutcome(
				outcome,
				startsCardSet ? this.t("notice.deckEmpty") : undefined,
			)
		)
			return;
		const omittedCardCount = outcome.kind === "applied" ? (outcome.omittedCardCount ?? 0) : 0;
		if (startsCardSet && omittedCardCount > 0)
			this.options.notify(
				this.t("session.practiceCardsOmitted", { count: omittedCardCount }),
			);
		if (lifecycleAction !== "dismiss") return;
		this.publishView(
			action === "restart"
				? (routes.fromRestartOrigin(result.restartOrigin) ?? routes.home())
				: routes.home(),
		);
	};

	respond = (id: number, confirmed: boolean): void => {
		if (this.pending?.request.id !== id) return;
		const pending = this.pending;
		this.finishConfirmation(
			confirmed && (!pending.reference || this.matches(pending.reference)),
		);
	};

	requestMigration = (deckId?: string): Promise<boolean> => this.runMigration(deckId);

	openCreateCard = (deckId?: string | null): void => {
		const interaction = this.beginEditing();
		if (!interaction) return;
		if (deckId === null) {
			this.options.notify(this.t("notice.noDecks"));
			return;
		}
		if (deckId === undefined) {
			const firstDeckId = this.options.home.getSnapshot().decks[0]?.id;
			if (!firstDeckId) {
				this.publishEditor({
					preparing: false,
					editor: {
						id: interaction.id,
						mode: "create",
						deckId: "",
						starterTag:
							this.starterTagValue ??
							(this.options.starterTag?.().trim() || "#wordTag"),
						front: "",
						back: "",
						explanation: "",
						saving: false,
						error: null,
					},
				});
				return;
			}
			deckId = firstDeckId;
		}
		if (!deckId) {
			this.options.notify(this.t("notice.noDecks"));
			return;
		}
		this.publishEditor({
			preparing: false,
			editor: {
				id: interaction.id,
				mode: "create",
				deckId,
				front: "",
				back: "",
				explanation: "",
				saving: false,
				error: null,
			},
		});
	};

	openEditCard = async (deckId: string, cardId: string): Promise<void> => {
		const interaction = this.beginEditing();
		if (!interaction) return;
		this.publishEditor({ editor: null, preparing: true });
		try {
			const prepared = await this.options.continuity.prepareEdit(deckId, cardId);
			if (!this.isCurrentEdit(interaction)) return;
			if (prepared.kind === "not-found") {
				this.options.notify(this.t("notice.cardMissing"));
			} else if (prepared.kind === "blocked") {
				if (prepared.reason === "migration-required") {
					await this.runMigration(deckId, interaction.controller.signal);
				} else this.options.notify(this.t("identity.editNeedsRepair"));
			} else {
				this.publishEditor({
					preparing: false,
					editor: {
						id: interaction.id,
						mode: "edit",
						deckId,
						cardId: prepared.card.id,
						front: prepared.card.front,
						back: prepared.card.back,
						explanation: prepared.card.explanation ?? "",
						saving: false,
						error: null,
					},
				});
			}
		} catch (error) {
			if (this.isCurrentEdit(interaction)) {
				this.options.notify(
					this.t("cardEditor.prepareFailed", { message: errorMessage(error) }),
				);
			}
		} finally {
			if (this.isCurrentEdit(interaction)) {
				this.publishEditor({ editor: this.snapshot.editor, preparing: false });
			}
		}
	};

	closeCardEditor = (editorId: number): void => {
		if (this.snapshot.editor?.id !== editorId || this.snapshot.editor.saving) return;
		this.invalidateEditing();
	};

	saveCard = async (editorId: number, draft: CardEditorDraft): Promise<void> => {
		const interaction = this.currentEdit;
		const editor = this.snapshot.editor;
		if (
			!interaction ||
			!this.isCurrentEdit(interaction) ||
			!editor ||
			editor.id !== editorId ||
			editor.saving
		)
			return;
		const deckId = editor.mode === "edit" ? editor.deckId : draft.deckId.trim();
		const isStarterCreate = editor.mode === "create" && Boolean(editor.starterTag) && !deckId;
		let starterDeckName = "";
		if (isStarterCreate) {
			starterDeckName = draft.starterDeckName?.trim() ?? "";
			if (!starterDeckName) {
				this.publishEditor({
					editor: { ...editor, error: this.t("cardEditor.deckNameRequired") },
					preparing: this.snapshot.preparing,
				});
				return;
			}
		} else if (!deckId) {
			this.publishEditor({
				editor: { ...editor, error: this.t("cardEditor.deckRequired") },
				preparing: this.snapshot.preparing,
			});
			return;
		}
		const content = {
			front: draft.front.trim(),
			back: draft.back.trim(),
			explanation: draft.explanation?.trim() || undefined,
		};
		const change: PluginCardChange =
			editor.mode === "edit"
				? { kind: "edit", deckId, cardIdentity: editor.cardId, content }
				: isStarterCreate
					? {
							kind: "create-deck-add",
							deckName: starterDeckName,
							tag: editor.starterTag!,
							content,
						}
					: { kind: "add", deckId, content };
		this.publishEditor({
			editor: { ...editor, saving: true, error: null },
			preparing: this.snapshot.preparing,
		});
		try {
			const applied = await this.applyCardChange(interaction, change);
			if (applied && this.isCurrentEdit(interaction)) this.invalidateEditing();
		} finally {
			if (this.isCurrentEdit(interaction) && this.snapshot.editor) {
				this.publishEditor({
					editor: { ...this.snapshot.editor, saving: false },
					preparing: this.snapshot.preparing,
				});
			}
		}
	};

	deleteCard = async (deckId: string, cardId: string): Promise<void> => {
		const interaction = this.beginEditing();
		if (!interaction) return;
		try {
			await this.confirm(
				{
					title: this.t("cardEditor.deleteCurrentTitle"),
					message: this.t("cardEditor.deleteConfirm"),
					confirmText: this.t("settings.delete"),
					tone: "danger",
				},
				async () => {
					if (this.isCurrentEdit(interaction)) {
						await this.applyCardChange(interaction, {
							kind: "delete",
							deckId,
							cardIdentity: cardId,
						});
					}
				},
				interaction.controller.signal,
			);
		} catch (error) {
			this.failEditing(interaction, "delete", errorMessage(error));
		}
	};

	private async runMigration(deckId?: string, signal?: AbortSignal): Promise<boolean> {
		if (signal?.aborted) return false;
		const request = this.beginConfirmation();
		if (!request) return false;
		const removeAbortListener = this.watchAbort(request, signal);
		try {
			const prepared = await this.options.home.act({
				kind: "request-migration",
				ownerId: this.options.ownerId,
				deckId,
			});
			if (prepared.kind !== "confirmation-required") {
				if (this.isConfirmationCurrent(request) && prepared.kind === "rejected") {
					if (prepared.reason === "migration-unavailable") {
						this.options.notify(
							this.t(deckId ? "identity.editNeedsMigration" : "identity.noMigration"),
						);
					} else if (prepared.reason === "busy")
						this.options.notify(this.t("identity.sourceChanging"));
				}
				return false;
			}
			const confirmed =
				this.isConfirmationCurrent(request) &&
				(await this.ask(request, {
					title: this.t("identity.migrationTitle"),
					message:
						prepared.scope.kind === "all"
							? this.t("identity.migrationDescription", {
									sources: prepared.sourceCount,
									cards: prepared.cardCount,
								})
							: this.t("identity.editMigrationDescription", {
									deckName: prepared.deckName ?? prepared.scope.deckId,
									cards: prepared.cardCount,
								}),
					confirmText: this.t(
						prepared.scope.kind === "all"
							? "identity.migrateAllNow"
							: "identity.migrateNow",
					),
					tone: "primary",
				}));
			// Even a late preparation must release its exact continuation, not a newer owner's work.
			const outcome = await this.options.home.act({
				kind: "continue",
				ownerId: this.options.ownerId,
				continuation: prepared.continuation,
				confirmed: confirmed && this.isConfirmationCurrent(request),
			});
			return this.isConfirmationCurrent(request) && outcome.kind === "applied";
		} finally {
			removeAbortListener();
		}
	}

	private async confirm(
		content: FlashcardConfirmation,
		execute: () => Promise<void>,
		signal?: AbortSignal,
	): Promise<void> {
		if (signal?.aborted) return;
		const request = this.beginConfirmation();
		if (!request) return;
		const removeAbortListener = this.watchAbort(request, signal);
		try {
			if ((await this.ask(request, content)) && this.isConfirmationCurrent(request))
				await execute();
		} finally {
			removeAbortListener();
		}
	}

	private beginConfirmation(): ConfirmationRequest | null {
		if (!this.lease) return null;
		const request = { lease: this.lease, id: ++this.confirmationVersion, cancelled: false };
		this.finishConfirmation(false);
		return request;
	}

	private watchAbort(request: ConfirmationRequest, signal?: AbortSignal): () => void {
		if (!signal) return () => undefined;
		const abort = () => {
			request.cancelled = true;
			if (this.pending?.request === request) this.finishConfirmation(false);
		};
		signal.addEventListener("abort", abort, { once: true });
		// Replacing the previous confirmation can notify a caller that aborts synchronously.
		if (signal.aborted) abort();
		return () => signal.removeEventListener("abort", abort);
	}

	private ask(
		request: ConfirmationRequest,
		content: FlashcardConfirmation,
		reference?: ActiveReference,
	): Promise<boolean> {
		if (!this.isConfirmationCurrent(request)) return Promise.resolve(false);
		return new Promise((resolve) => {
			this.pending = { request, reference, resolve };
			this.publishConfirmation(Object.freeze({ ...content, id: request.id }));
		});
	}

	private finishConfirmation(confirmed: boolean): void {
		const pending = this.pending;
		if (!pending) return;
		this.pending = null;
		this.publishConfirmation(null);
		pending.resolve(confirmed);
	}

	private async applyCardChange(
		interaction: EditInteraction,
		change: PluginCardChange,
	): Promise<boolean> {
		try {
			// Invalidation suppresses presentation only; an accepted write must finish in continuity.
			const outcome = await this.options.continuity.change(change);
			if (!this.isCurrentEdit(interaction)) return false;
			if (outcome.kind === "blocked" && outcome.reason === "migration-required") {
				await this.runMigration(
					change.kind === "create-deck-add" ? undefined : change.deckId,
					interaction.controller.signal,
				);
				return false;
			}
			if (outcome.kind !== "applied") {
				this.failEditing(
					interaction,
					change.kind,
					describeCardChangeOutcome(outcome, this.language),
				);
				return false;
			}
			this.options.notify(
				this.t(
					change.kind === "add" || change.kind === "create-deck-add"
						? "notice.cardAdded"
						: change.kind === "edit"
							? "notice.cardSaved"
							: "notice.cardDeleted",
				),
			);
			return true;
		} catch (error) {
			this.failEditing(interaction, change.kind, errorMessage(error));
			return false;
		}
	}

	private failEditing(
		interaction: EditInteraction,
		kind: PluginCardChange["kind"],
		message: string,
	): void {
		if (!this.isCurrentEdit(interaction)) return;
		if (this.snapshot.editor) {
			this.publishEditor({
				editor: { ...this.snapshot.editor, error: message },
				preparing: this.snapshot.preparing,
			});
		}
		this.options.notify(
			this.t(kind === "delete" ? "notice.cardDeleteFailed" : "notice.cardSaveFailed", {
				message,
			}),
		);
	}

	private beginEditing(): EditInteraction | null {
		if (!this.lease) return null;
		this.invalidateEditing();
		const interaction = { id: ++this.nextEditId, controller: new AbortController() };
		this.currentEdit = interaction;
		return interaction;
	}

	private isCurrentEdit(interaction: EditInteraction): boolean {
		return (
			this.lease !== null &&
			this.currentEdit === interaction &&
			!interaction.controller.signal.aborted
		);
	}

	private abortEditing(): void {
		const previous = this.currentEdit;
		this.currentEdit = null;
		previous?.controller.abort();
	}

	private invalidateEditing(): void {
		this.abortEditing();
		if (this.snapshot.editor !== null || this.snapshot.preparing) {
			this.publishEditor({ editor: null, preparing: false });
		}
	}

	private lifecycleChanged = (): void => {
		if (!this.lease) return;
		const snapshot = this.options.lifecycle.getSnapshot();
		if (this.pending?.reference && !this.matches(this.pending.reference)) {
			this.finishConfirmation(false);
		}
		if (snapshot.kind !== "idle") {
			this.syncHomeSubscription();
			return;
		}
		if (snapshot.lastEnd) {
			const noticeId = snapshot.lastEnd.id;
			if (this.lastEndNotice !== noticeId) {
				this.lastEndNotice = noticeId;
				this.show(routes.home());
				this.options.notify(
					this.t(
						snapshot.lastEnd.mode === "challenge"
							? "challenge.sourceEnded"
							: "identity.sessionEndedBySourceChange",
					),
				);
			}
			const lease = this.lease;
			// Let all mounted views see the termination before consuming the shared notice.
			queueMicrotask(() => {
				if (this.lease !== lease || !this.matches(snapshot.reference)) return;
				void this.options.lifecycle.act(snapshot.reference, {
					kind: "acknowledge-end",
					noticeId,
				});
			});
		}
		this.syncHomeSubscription();
		this.homeChanged();
	};

	/**
	 * Subscribes to `DeckHome` only while resting on a deck-specific route so
	 * active sessions leave `DeckHome` with zero subscribers and defer rebuilds.
	 */
	private syncHomeSubscription(): void {
		const needsHome =
			this.lease !== null &&
			this.options.lifecycle.getSnapshot().kind === "idle" &&
			"deckId" in this.snapshot.view;
		if (needsHome) {
			if (!this.unsubscribeHome) {
				this.unsubscribeHome = this.options.home.subscribe(this.homeChanged);
			}
		} else if (this.unsubscribeHome) {
			this.unsubscribeHome();
			this.unsubscribeHome = null;
		}
	}

	private homeChanged = (): void => {
		if (!this.lease) return;
		const view = this.snapshot.view;
		if (this.options.lifecycle.getSnapshot().kind !== "idle" || !("deckId" in view)) return;
		const nextDeck = this.options.home.getDeck(view.deckId) ?? null;
		if (!nextDeck) {
			this.show(routes.home());
			return;
		}
		if (nextDeck !== this.snapshot.routeDeck) {
			this.snapshot = Object.freeze({ ...this.snapshot, routeDeck: nextDeck });
			this.publish();
		}
	};

	private release(): void {
		if (!this.lease) return;
		this.lease = null;
		this.lifecycleOperation = null;
		this.navigationVersion++;
		this.confirmationVersion++;
		this.unsubscribeLifecycle?.();
		this.unsubscribeLifecycle = null;
		this.unsubscribeHome?.();
		this.unsubscribeHome = null;
		if (this.snapshot.busy) {
			this.snapshot = Object.freeze({ ...this.snapshot, busy: false });
		}
		this.finishConfirmation(false);
		this.invalidateEditing();
		void this.options.home.act({ kind: "release-owner", ownerId: this.options.ownerId });
	}

	/** Duplicate clicks must not supersede the navigation belonging to an in-flight commit. */
	private async runLifecycle(
		operation: () => Promise<LifecycleOutcome>,
	): Promise<LifecycleOutcome> {
		const token = {};
		this.lifecycleOperation = token;
		this.snapshot = Object.freeze({ ...this.snapshot, busy: true });
		this.publish();
		try {
			return await operation();
		} finally {
			if (this.lifecycleOperation === token) {
				this.lifecycleOperation = null;
				this.snapshot = Object.freeze({ ...this.snapshot, busy: false });
				this.publish();
			}
		}
	}

	private isConfirmationCurrent(request: ConfirmationRequest): boolean {
		return (
			!request.cancelled &&
			this.lease === request.lease &&
			this.confirmationVersion === request.id
		);
	}

	private isNavigationCurrent(lease: object, version: number): boolean {
		return this.lease === lease && this.navigationVersion === version;
	}

	private matches(reference: LifecycleReference): boolean {
		const current = this.options.lifecycle.getSnapshot().reference;
		return (
			reference.key === current.key &&
			reference.revision === current.revision &&
			reference.kind === current.kind &&
			(!("mode" in reference) || ("mode" in current && reference.mode === current.mode))
		);
	}

	private publishView(view: routes.ViewState): void {
		if (view !== this.snapshot.view) {
			this.abortEditing();
		}
		const routeDeck =
			"deckId" in view ? (this.options.home.getDeck(view.deckId) ?? null) : null;
		this.snapshot = Object.freeze({
			...this.snapshot,
			view,
			routeDeck,
			editor: view === this.snapshot.view ? this.snapshot.editor : null,
			preparing: view === this.snapshot.view ? this.snapshot.preparing : false,
		});
		this.syncHomeSubscription();
		this.publish();
	}

	private publishConfirmation(confirmation: FlashcardShellSnapshot["confirmation"]): void {
		this.snapshot = Object.freeze({ ...this.snapshot, confirmation });
		this.publish();
	}

	private publishEditor(next: {
		readonly editor: CardEditorSnapshot | null;
		readonly preparing: boolean;
	}): void {
		this.snapshot = Object.freeze({
			...this.snapshot,
			editor: next.editor ? Object.freeze(next.editor) : null,
			preparing: next.preparing,
		});
		this.publish();
	}

	private publish(): void {
		for (const listener of this.listeners) listener();
	}

	private reportLifecycleOutcome(outcome: LifecycleOutcome, noEligibleMessage?: string): boolean {
		if (outcome.kind === "applied") return true;
		if (outcome.kind === "failed") this.options.notify(outcome.failure.message);
		else if (outcome.reason === "no-eligible-cards" && noEligibleMessage)
			this.options.notify(noEligibleMessage);
		else if (outcome.reason === "spelling-not-enabled")
			this.options.notify(this.t("spelling.deckNotEnabled"));
		else if (outcome.reason === "stable-card-identity-required")
			this.options.notify(this.t("spelling.identityRequired"));
		else if (outcome.reason === "no-retryable-cards")
			this.options.notify(this.t("session.noRetryCards"));
		else if (outcome.reason === "challenge-progress-changed")
			this.options.notify(this.t("notice.challengeProgressChanged"));
		else if (outcome.reason === "no-challenge-progress")
			this.options.notify(this.t("notice.noChallengeProgress"));
		else if (outcome.reason === "current-card-unavailable")
			this.options.notify(this.t("notice.currentCardUnavailable"));
		return false;
	}

	private reportHomeOutcome(outcome: DeckHomeOutcome): void {
		if (outcome.kind !== "rejected") return;
		switch (outcome.reason) {
			case "deck-missing":
				this.options.notify(this.t("notice.deckMissing"));
				break;
			case "deck-empty":
				this.options.notify(this.t("notice.deckEmpty"));
				break;
			case "spelling-not-enabled":
				this.options.notify(this.t("spelling.deckNotEnabled"));
				break;
			case "spelling-invalid":
				this.options.notify(this.t("spelling.deckInvalid"));
				break;
			case "stable-card-identity-required":
				this.options.notify(this.t("spelling.identityRequired"));
				break;
		}
	}
}

function routeForDestination(destination: DeckHomeDestination, deckId: string): routes.ViewState {
	switch (destination) {
		case "study":
			return routes.studySetup(deckId);
		case "practice":
			return routes.practiceSetup(deckId);
		case "spelling":
			return routes.practiceSetup(deckId, { initialKind: "spelling" });
		case "word-list":
			return routes.wordList(deckId);
	}
}
