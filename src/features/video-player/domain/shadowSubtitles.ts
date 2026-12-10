import { parseSubtitles } from "../../../core/media/subtitles";
import { errorMessage } from "../../../core/shared/utils";
import {
	emptyShadowDocument,
	type ShadowingCueRow,
	type ShadowingWorkspaceState,
	type ShadowingWorkspaceViewAction,
	type ShadowSubtitleCheckpoint,
	type ShadowSubtitleCue,
	type ShadowSubtitleDocument,
	type ShadowSubtitleJobConfig,
	type ShadowSubtitlePorts,
	type ShadowTranscriptionCue,
	type ShadowVideoSource,
} from "./types";

export type DraftAction = Extract<
	ShadowingWorkspaceViewAction,
	{
		type:
			| "set-cue-field"
			| "save-cue-edit"
			| "request-cue-reload"
			| "cancel-cue-reload"
			| "confirm-cue-reload"
			| "discard-deleted-draft";
	}
>;

type DraftEditor = NonNullable<ShadowingWorkspaceState["editor"]>;
type DeletedDraft = ShadowingWorkspaceState["deletedDrafts"][number];
type DraftSnapshot = Pick<ShadowingWorkspaceState, "editor" | "deletedDrafts">;

export interface ShadowSubtitlesViewState {
	readonly status: ShadowingWorkspaceState["status"];
	readonly processedSeconds: number;
	readonly totalSeconds: number | null;
	readonly taskError: string | null;
	readonly translationFailed: boolean;
	readonly cues: readonly ShadowingCueRow[];
	readonly hasCandidate: boolean;
	readonly hasPrevious: boolean;
	readonly editor: DraftEditor | null;
	readonly deletedDrafts: readonly DeletedDraft[];
}

interface CueState {
	readonly identity: object;
	readonly version: number;
}

interface CueDraft {
	readonly cueId: string;
	baseVersion: number;
	baseText: string;
	baseTranslation: string;
	text: string;
	translation: string;
	busy: boolean;
	saveConflict: boolean;
	failure: string | null;
	confirmingReload: boolean;
}

interface SourceDrafts {
	readonly id: string;
	readonly drafts: Map<string, CueDraft>;
	/** Each presentation gets a distinct object, even when it reuses the same draft. */
	opened: { readonly draft: CueDraft } | null;
}

interface ShadowSubtitlesOptions {
	readonly ports: ShadowSubtitlePorts;
	readonly onChange: () => void;
	readonly reportDetachedFailure?: (error: unknown) => void;
}

const EMPTY_CUES: readonly ShadowingCueRow[] = Object.freeze([]);
const EMPTY_DRAFT_SNAPSHOT: DraftSnapshot = {
	editor: null,
	deletedDrafts: Object.freeze([]),
};

/**
 * Private subtitle subsystem owned by `ShadowingWorkspaceSession`.
 * Combines Video subtitle document storage, Video subtitle task execution,
 * and Video subtitle editing behind one internal collaborator without version-token seam leaks.
 */
export class ShadowSubtitles {
	private readonly ports: ShadowSubtitlePorts;
	private readonly onChange: () => void;
	private readonly reportDetachedFailure?: (error: unknown) => void;

	private documents: Record<string, ShadowSubtitleDocument> = {};
	private cueViews = new Map<string, readonly ShadowingCueRow[]>();
	private tasks: ShadowSubtitleCheckpoint[];
	private controller: AbortController | null = null;
	private activeId: string | null = null;
	private activeDone: Promise<void> | null = null;
	private finishActive: (() => void) | null = null;
	private disposed = false;
	private documentTransactions = new Map<string, Promise<unknown>>();
	private cueStates = new WeakMap<ShadowSubtitleCue, CueState>();
	private nextCueVersion = 0;
	private translations: Promise<void> = Promise.resolve();
	private translationFailures: Record<string, string> = {};
	private lifetimeController = new AbortController();

	private readonly draftSources = new Map<string, SourceDrafts>();
	private activeDraftSource: SourceDrafts | null = null;
	private draftSnapshot: DraftSnapshot = EMPTY_DRAFT_SNAPSHOT;
	private draftViewDirty = false;

	constructor(options: ShadowSubtitlesOptions) {
		this.ports = options.ports;
		this.onChange = options.onChange;
		this.reportDetachedFailure = options.reportDetachedFailure;
		this.tasks = options.ports.checkpoints.load().map((task) => ({
			...task,
			status: task.status === "complete" ? "complete" : "paused",
		}));
	}

	getViewState(sourceId: string | null): ShadowSubtitlesViewState {
		const document = sourceId ? this.documents[sourceId] : undefined;
		const task = sourceId ? this.tasks.find((item) => item.source.id === sourceId) : undefined;
		const status: ShadowingWorkspaceState["status"] =
			task?.status === "running"
				? "transcribing"
				: task?.status === "failed"
					? "error"
					: (task?.status ?? "idle");
		const translationError = sourceId ? this.translationFailures[sourceId] : undefined;
		const drafts =
			sourceId && this.activeDraftSource?.id === sourceId
				? this.snapshotDraftsForView()
				: EMPTY_DRAFT_SNAPSHOT;

		return {
			status,
			processedSeconds: task?.nextOffset ?? 0,
			totalSeconds: task?.totalDuration || null,
			taskError: task?.error ?? translationError ?? null,
			translationFailed: !!translationError,
			cues: (sourceId ? this.cueViews.get(sourceId) : undefined) ?? EMPTY_CUES,
			hasCandidate: !!document?.candidate,
			hasPrevious: !!document?.previous,
			editor: drafts.editor,
			deletedDrafts: drafts.deletedDrafts,
		};
	}

	activateSource(sourceId: string | null): void {
		this.activeDraftSource = null;
		this.draftSnapshot = EMPTY_DRAFT_SNAPSHOT;
		this.draftViewDirty = false;
		if (!sourceId || this.disposed) return;
		let source = this.draftSources.get(sourceId);
		if (!source) {
			source = { id: sourceId, drafts: new Map(), opened: null };
			this.draftSources.set(sourceId, source);
		}
		if (source.opened) source.opened = { draft: source.opened.draft };
		this.activeDraftSource = source;
		this.draftViewDirty = true;
	}

	selectCue(cueId: string | null): void {
		if (!this.activeDraftSource) return;
		this.openDraft(
			this.activeDraftSource,
			cueId === null ? undefined : this.activeDraftSource.drafts.get(cueId),
		);
	}

	toggleEditor(cueId: string | null): void {
		const source = this.activeDraftSource;
		if (!source) return;
		if (source.opened) {
			this.openDraft(source);
		} else {
			if (cueId === null) return;
			let draft = source.drafts.get(cueId);
			if (!draft) {
				const cue = this.findCue(source.id, cueId);
				if (!cue) return;
				draft = {
					cueId: cue.id,
					baseVersion: this.cueStates.get(cue)!.version,
					baseText: cue.text,
					baseTranslation: cue.translation,
					text: cue.text,
					translation: cue.translation,
					busy: false,
					saveConflict: false,
					failure: null,
					confirmingReload: false,
				};
				source.drafts.set(cueId, draft);
			}
			this.openDraft(source, draft);
		}
		this.onChange();
	}

	clearDrafts(): void {
		const active = this.activeDraftSource?.id ?? null;
		this.draftSources.clear();
		this.activateSource(active);
		this.onChange();
	}

	async actOnDraft(action: DraftAction): Promise<void> {
		const source = this.activeDraftSource;
		if (!source) return;
		const snapshot = this.snapshotDraftsForView();
		if (action.type === "discard-deleted-draft") {
			if (!snapshot.deletedDrafts.includes(action.draft)) return;
			const draft = source.drafts.get(action.draft.cueId);
			if (draft) {
				this.removeDraft(source, draft);
				this.publishDraftChange();
			}
			return;
		}
		const opened = source.opened;
		const editor = snapshot.editor;
		if (!opened || !editor || editor.busy) return;
		if (action.expectedEditor !== undefined && action.expectedEditor !== editor) return;
		const draft = opened.draft;
		switch (action.type) {
			case "set-cue-field":
				if (editor.deleted) return;
				draft[action.field] = action.value;
				draft.failure = null;
				break;
			case "request-cue-reload":
				if (!editor.deleted && !editor.conflict && !editor.failure) return;
				draft.confirmingReload = true;
				break;
			case "cancel-cue-reload":
				draft.confirmingReload = false;
				break;
			case "save-cue-edit":
				if (!editor.canSave) return;
				return this.runDraftWork(source, draft, async () => {
					const saved = await this.commitCueEdit(source.id, draft);
					if (this.draftSources.get(source.id) !== source) {
						if (!saved) {
							throw new Error("字幕已变化，请重新打开修正。");
						}
						return;
					}
					if (!saved) {
						draft.saveConflict = true;
						return;
					}
					if (source.opened !== opened && source.opened?.draft === draft) {
						this.resetDraft(draft, saved);
					} else {
						this.removeDraft(source, draft);
					}
				});
			case "confirm-cue-reload":
				if (!draft.confirmingReload) return;
				return this.runDraftWork(source, draft, async () => {
					await this.reloadSource(source.id, draft.cueId);
					if (this.draftSources.get(source.id) !== source) return;
					const cue = this.findCue(source.id, draft.cueId);
					if (cue) this.resetDraft(draft, cue);
				});
		}
		this.publishDraftChange();
	}

	async restore(id: string): Promise<void> {
		await this.documentTransaction(id, async () => {
			if (this.documents[id]) return;
			const document = await this.ports.store.load(id);
			if (!this.disposed) {
				this.acceptDocument(id, structuredClone(document ?? emptyShadowDocument(id)));
				this.publish(false);
			}
		});
	}

	/** Reconcile an external vault edit after pausing this source's current work. */
	async reloadSource(id: string, editedCueId?: string): Promise<void> {
		this.pause(id);
		if (this.activeId === id) await this.activeDone;
		await this.translations;
		await this.documentTransaction(id, async () => {
			if (this.disposed) return;
			const document = (await this.ports.store.load(id)) ?? emptyShadowDocument(id);
			if (this.disposed) return;
			const reloaded = structuredClone(document);
			if (editedCueId !== undefined) {
				this.preserveUnchangedCueVersions(id, reloaded, editedCueId);
			}
			this.acceptDocument(id, reloaded);
			delete this.translationFailures[id];
			this.tasks = this.tasks.filter(
				(item) => item.source.id !== id || item.status === "complete",
			);
			this.publish();
		});
	}

	async start(source: ShadowVideoSource, config?: ShadowSubtitleJobConfig): Promise<void> {
		const resolvedConfig = await this.resolveConfig(source, config);
		await this.restore(source.id);
		await this.documentTransaction(source.id, async () => {
			if (this.disposed) return;
			const existing = this.tasks.find((task) => task.source.id === source.id);
			if (existing && (existing.status === "running" || existing.status === "queued")) return;
			const document = this.cloneDocument(this.documents[source.id]!);
			const candidate = document.cues.length ? [] : null;
			if (
				candidate === null ? document.candidate !== null : document.candidate?.length !== 0
			) {
				document.revision++;
			}
			document.candidate = candidate;
			await this.saveDocument(source.id, document);
			if (existing) this.tasks = this.tasks.filter((task) => task !== existing);
			this.tasks.push({
				source: { ...source },
				config: resolvedConfig,
				nextOffset: 0,
				totalDuration: 0,
				status: this.disposed ? "paused" : "queued",
				error: null,
			});
			this.publish();
		});
		void this.pump();
	}

	pause(id: string): void {
		const task = this.tasks.find((item) => item.source.id === id);
		if (!task || task.status === "complete") return;
		task.status = "paused";
		if (this.activeId === id) this.controller?.abort();
		this.publish();
	}

	async resume(id: string): Promise<void> {
		const task = this.tasks.find((item) => item.source.id === id);
		if (!task || task.status === "complete" || task.status === "running") return;
		if (
			this.ports.serviceSignature &&
			(await this.ports.serviceSignature(task.source)) !== task.config.serviceSignature
		) {
			task.status = "failed";
			task.error = "转写或翻译服务配置已变化，请重新生成字幕。";
			this.publish();
			return;
		}
		if (this.disposed) return;
		task.status = "queued";
		task.error = null;
		this.publish();
		void this.pump();
	}

	async importSubtitles(
		id: string,
		text: string,
		format: "srt" | "vtt",
		role: "original" | "translation" | "bilingual" = "original",
	): Promise<void> {
		await this.restore(id);
		this.pause(id);
		const imported = parseShadowSubtitleImport(text, format);
		if (role === "bilingual") {
			for (const cue of imported) {
				const lines = cue.text.split("\n").map((line) => line.trim());
				if (
					lines.length !== 2 ||
					!/[A-Za-z]/.test(lines[0]!) ||
					/[\u3400-\u9FFF]/.test(lines[0]!) ||
					!/[\u3400-\u9FFF]/.test(lines[1]!)
				) {
					throw new Error(
						"双语字幕须每条恰有两行：第一行英文，第二行中文；请先手动整理字幕。",
					);
				}
				cue.text = lines[0]!;
				cue.translation = lines[1]!;
				cue.translationEdited = true;
			}
		}
		await this.documentTransaction(id, async () => {
			const document = this.cloneDocument(this.documents[id]!);
			if (role !== "translation") {
				document.candidate = imported;
			} else {
				if (!document.cues.length) throw new Error("请先导入原文字幕，再导入翻译。");
				if (
					imported.some(
						(item) =>
							!document.cues.some(
								(cue) =>
									Math.abs(item.start - cue.start) < 0.25 &&
									Math.abs(item.end - cue.end) < 0.25,
							),
					)
				) {
					throw new Error("部分翻译字幕无法按时间匹配，请先调整时间。");
				}
				document.candidate = structuredClone(document.cues);
				for (const cue of document.candidate) {
					const match = imported.find(
						(item) =>
							Math.abs(item.start - cue.start) < 0.25 &&
							Math.abs(item.end - cue.end) < 0.25,
					);
					if (match) {
						cue.translation = match.text;
						cue.translationEdited = true;
					}
				}
			}
			document.revision++;
			await this.saveDocument(id, document);
		});
	}

	async adoptCandidate(id: string): Promise<void> {
		await this.documentTransaction(id, async () => {
			const current = this.documents[id];
			if (!current?.candidate) return;
			const task = this.tasks.find((item) => item.source.id === id);
			if (task && (task.status === "running" || task.status === "queued")) {
				throw new Error("请等待生成结束或暂停后采用字幕。");
			}
			const document = this.cloneDocument(current);
			document.previous = document.cues;
			document.cues = document.candidate!;
			document.candidate = null;
			document.revision++;
			await this.saveDocument(id, document, true);
		});
	}

	async restorePrevious(id: string): Promise<void> {
		await this.documentTransaction(id, async () => {
			const current = this.documents[id];
			if (!current?.previous) return;
			this.pause(id);
			const document = this.cloneDocument(current);
			const cues = document.cues;
			document.cues = document.previous!;
			document.previous = cues;
			document.revision++;
			await this.saveDocument(id, document, true);
		});
	}

	async translateSubtitles(
		source: ShadowVideoSource,
		config?: ShadowSubtitleJobConfig,
	): Promise<void> {
		const resolvedConfig = await this.resolveConfig(source, config);
		await this.restore(source.id);
		const existing = this.tasks.find((task) => task.source.id === source.id);
		if (existing && existing.config.serviceSignature !== resolvedConfig.serviceSignature) {
			if (existing.status !== "complete") {
				throw new Error("服务配置已变化，请完成或重新生成字幕任务。");
			}
			existing.config = { ...resolvedConfig };
		}
		if (!existing) {
			this.tasks.push({
				source: { ...source },
				config: resolvedConfig,
				nextOffset: 0,
				totalDuration: 0,
				status: "complete",
				error: null,
			});
		}
		this.publish();
		await this.retryTranslation(source.id);
	}

	async retryTranslation(id: string): Promise<void> {
		await this.restore(id);
		const document = this.documents[id]!;
		const task = this.tasks.find((item) => item.source.id === id);
		if (!task) throw new Error("请先选择翻译配置。");
		if (
			this.ports.serviceSignature &&
			(await this.ports.serviceSignature(task.source)) !== task.config.serviceSignature
		) {
			throw new Error("翻译服务配置已变化，请重新选择配置。");
		}
		for (const cue of document.candidate ?? document.cues) {
			if (!cue.translation && !cue.translationEdited) {
				this.queueTranslation(id, cue, task, this.lifetimeController.signal);
			}
		}
		await this.translations;
	}

	dispose(): void {
		this.disposed = true;
		this.lifetimeController.abort();
		this.controller?.abort();
		for (const task of this.tasks) {
			if (task.status === "running" || task.status === "queued") task.status = "paused";
		}
		this.persistCheckpoints();
		this.activateSource(null);
		this.draftSources.clear();
		this.cueViews.clear();
	}

	private async commitCueEdit(
		sourceId: string,
		draft: CueDraft,
	): Promise<ShadowSubtitleCue | null> {
		const nextText = draft.text !== draft.baseText ? draft.text : undefined;
		const nextTranslation =
			draft.translation !== draft.baseTranslation ? draft.translation : undefined;
		const baseVersion = draft.baseVersion;
		return this.documentTransaction(sourceId, async () => {
			const current = this.documents[sourceId];
			const currentCue = current?.cues.find((item) => item.id === draft.cueId);
			if (!currentCue || this.cueStates.get(currentCue)?.version !== baseVersion) {
				return null;
			}
			const document = this.cloneDocument(current!);
			const cue = document.cues.find((item) => item.id === draft.cueId)!;
			if (nextText !== undefined) {
				cue.text = nextText;
				if (!cue.translationEdited && nextTranslation === undefined) {
					cue.translation = "";
				}
				cue.textEdited = true;
				cue.revision++;
			}
			if (nextTranslation !== undefined) {
				cue.translation = nextTranslation;
				cue.translationEdited = true;
			}
			document.revision++;
			await this.saveDocument(sourceId, document);
			return cue;
		});
	}

	private openDraft(source: SourceDrafts, draft?: CueDraft): void {
		source.opened = draft ? { draft } : null;
		this.draftSnapshot = { ...this.draftSnapshot, editor: null };
		this.draftViewDirty = true;
	}

	private removeDraft(source: SourceDrafts, draft: CueDraft): void {
		source.drafts.delete(draft.cueId);
		if (source.opened?.draft === draft) source.opened = null;
	}

	private resetDraft(draft: CueDraft, cue: ShadowSubtitleCue): void {
		draft.baseVersion = this.cueStates.get(cue)!.version;
		draft.baseText = cue.text;
		draft.baseTranslation = cue.translation;
		draft.text = cue.text;
		draft.translation = cue.translation;
		draft.saveConflict = false;
	}

	private publishDraftChange(): void {
		this.draftViewDirty = true;
		this.onChange();
	}

	private async runDraftWork(
		source: SourceDrafts,
		draft: CueDraft,
		work: () => Promise<void>,
	): Promise<void> {
		draft.busy = true;
		draft.failure = null;
		draft.confirmingReload = false;
		this.publishDraftChange();
		if (this.draftSources.get(source.id) !== source) return;
		try {
			await work();
		} catch (error) {
			if (this.draftSources.get(source.id) !== source) {
				this.reportDetachedFailure?.(error);
			} else {
				draft.failure = errorMessage(error);
			}
		} finally {
			if (this.draftSources.get(source.id) === source) {
				draft.busy = false;
				this.publishDraftChange();
			}
		}
	}

	private snapshotDraftsForView(): DraftSnapshot {
		const source = this.activeDraftSource;
		if (!source) return EMPTY_DRAFT_SNAPSHOT;
		if (!this.draftViewDirty) return this.draftSnapshot;
		this.draftViewDirty = false;

		const { editor: previousEditor, deletedDrafts: previousDeleted } = this.draftSnapshot;
		const deletedDrafts: DeletedDraft[] = [];
		let editor: DraftEditor | null = null;
		for (const draft of source.drafts.values()) {
			const isOpen = source.opened?.draft === draft;
			// A write can publish its new version before the save promise delivers it.
			if (!isOpen && draft.busy) continue;
			const latestCue = draft.busy ? undefined : this.findCue(source.id, draft.cueId);
			const deleted = !draft.busy && !latestCue;
			if (deleted) {
				const row = {
					sourceId: source.id,
					cueId: draft.cueId,
					text: draft.text,
					translation: draft.translation,
				};
				const previous = previousDeleted.find((item) => item.cueId === row.cueId);
				deletedDrafts.push(
					previous &&
						previous.text === row.text &&
						previous.translation === row.translation
						? previous
						: Object.freeze(row),
				);
			}
			if (isOpen) {
				const latestVersion = draft.busy
					? draft.baseVersion
					: latestCue
						? this.cueStates.get(latestCue)!.version
						: null;
				editor = this.projectDraftEditor(draft, latestVersion, previousEditor);
			}
		}
		this.draftSnapshot = {
			editor,
			deletedDrafts:
				deletedDrafts.length === previousDeleted.length &&
				deletedDrafts.every((row, index) => row === previousDeleted[index])
					? previousDeleted
					: Object.freeze(deletedDrafts),
		};
		return this.draftSnapshot;
	}

	private projectDraftEditor(
		draft: CueDraft,
		latestVersion: number | null,
		previous: DraftEditor | null,
	): DraftEditor {
		const deleted = latestVersion === null;
		const conflict = !deleted && (draft.saveConflict || latestVersion !== draft.baseVersion);
		const editor: DraftEditor = {
			cueId: draft.cueId,
			text: draft.text,
			translation: draft.translation,
			busy: draft.busy,
			deleted,
			conflict,
			failure: draft.failure,
			confirmingReload: draft.confirmingReload,
			canSave:
				!deleted &&
				!conflict &&
				!draft.busy &&
				!draft.confirmingReload &&
				draft.text.trim().length > 0 &&
				(draft.text !== draft.baseText || draft.translation !== draft.baseTranslation),
		};
		if (
			previous &&
			previous.cueId === editor.cueId &&
			previous.text === editor.text &&
			previous.translation === editor.translation &&
			previous.busy === editor.busy &&
			previous.deleted === editor.deleted &&
			previous.conflict === editor.conflict &&
			previous.failure === editor.failure &&
			previous.confirmingReload === editor.confirmingReload &&
			previous.canSave === editor.canSave
		) {
			return previous;
		}
		return Object.freeze(editor);
	}

	private findCue(sourceId: string, cueId: string): ShadowSubtitleCue | undefined {
		return this.documents[sourceId]?.cues.find((item) => item.id === cueId);
	}

	private publish(saveCheckpoints = true): void {
		if (saveCheckpoints) this.persistCheckpoints();
		this.draftViewDirty = true;
		if (!this.disposed) this.onChange();
	}

	private persistCheckpoints(): void {
		try {
			this.ports.checkpoints.save(structuredClone(this.tasks));
		} catch (error) {
			reportSubtitlePublicationError(this.ports.reportError, error);
		}
	}

	private async resolveConfig(
		source: ShadowVideoSource,
		config?: ShadowSubtitleJobConfig,
	): Promise<ShadowSubtitleJobConfig> {
		if (config) return { ...config };
		return {
			sourceSignature: this.ports.sourceSignature
				? await this.ports.sourceSignature(source)
				: "",
			serviceSignature: this.ports.serviceSignature
				? await this.ports.serviceSignature(source)
				: "",
		};
	}

	/** Holds the source's committed document stable through disk I/O, including failed writes. */
	private documentTransaction<T>(id: string, operation: () => Promise<T>): Promise<T> {
		const next = (this.documentTransactions.get(id) ?? Promise.resolve())
			.catch(() => undefined)
			.then(operation);
		this.documentTransactions.set(id, next);
		return next;
	}

	private cloneDocument(document: ShadowSubtitleDocument): ShadowSubtitleDocument {
		const clone = structuredClone(document);
		for (const key of ["cues", "candidate", "previous"] as const) {
			const original = document[key];
			const copied = clone[key];
			if (!original || !copied) continue;
			for (let index = 0; index < original.length; index++) {
				const state = this.cueStates.get(original[index]!);
				if (state) this.cueStates.set(copied[index]!, state);
			}
		}
		return clone;
	}

	private allCues(document: ShadowSubtitleDocument): ShadowSubtitleCue[] {
		return [...document.cues, ...(document.candidate ?? []), ...(document.previous ?? [])];
	}

	private preserveUnchangedCueVersions(
		sourceId: string,
		reloaded: ShadowSubtitleDocument,
		editedCueId: string,
	): void {
		const previous = this.documents[sourceId];
		if (!previous) return;
		const previousCues = indexUniqueCues(previous.cues);
		for (const [id, cue] of indexUniqueCues(reloaded.cues)) {
			if (!cue || id === editedCueId) continue;
			const original = previousCues.get(id);
			if (original && sameCue(original, cue)) {
				this.cueStates.set(cue, this.cueStates.get(original)!);
			}
		}
	}

	private acceptDocument(
		id: string,
		document: ShadowSubtitleDocument,
		replaceActive = false,
	): void {
		const previous = this.documents[id];
		const originals = new Map(
			(previous ? this.allCues(previous) : []).map((cue) => [
				this.cueStates.get(cue)!.identity,
				cue,
			]),
		);
		const replaced = new Set(replaceActive ? document.cues : []);
		for (const cue of new Set(this.allCues(document))) {
			const state = this.cueStates.get(cue);
			const original = state && originals.get(state.identity);
			if (!original || !sameCue(original, cue) || replaced.has(cue)) {
				this.cueStates.set(cue, {
					identity: state?.identity ?? {},
					version: ++this.nextCueVersion,
				});
			}
		}
		this.documents[id] = document;
		this.cueViews.set(
			id,
			document.cues.length ? document.cues.map((cue) => ({ ...cue })) : EMPTY_CUES,
		);
		if (this.activeDraftSource?.id === id) this.draftViewDirty = true;
	}

	/** Only call inside documentTransaction; an uncommitted draft never enters shared state. */
	private async saveDocument(
		id: string,
		document: ShadowSubtitleDocument,
		replaceActive = false,
	): Promise<void> {
		await this.ports.store.save(document);
		this.acceptDocument(id, document, replaceActive);
		this.publish();
	}

	private async pump(): Promise<void> {
		if (this.activeId || this.disposed) return;
		const task = this.tasks.find((item) => item.status === "queued");
		if (!task) return;
		this.activeId = task.source.id;
		this.activeDone = new Promise<void>((resolve) => {
			this.finishActive = resolve;
		});
		const controller = new AbortController();
		this.controller = controller;
		task.status = "running";
		this.publish();
		try {
			await this.restore(task.source.id);
			while (!controller.signal.aborted && !this.disposed) {
				const chunk = await this.retry(
					() => this.ports.extract(task.source, task.nextOffset, controller.signal),
					controller.signal,
				);
				if (chunk.sourceSignature !== task.config.sourceSignature) {
					throw new Error("视频文件已变化，请重新生成字幕。");
				}
				const cues = await this.retry(
					() => this.ports.transcribe(chunk.audio, task, controller.signal),
					controller.signal,
				);
				if (controller.signal.aborted || this.disposed) break;
				const complete = await this.documentTransaction(task.source.id, async () => {
					if (controller.signal.aborted || this.disposed) return false;
					const document = this.cloneDocument(this.documents[task.source.id]!);
					const target = document.candidate ?? document.cues;
					const added: ShadowSubtitleCue[] = [];
					for (const raw of cues) {
						if (
							!Number.isFinite(raw.start) ||
							!Number.isFinite(raw.end) ||
							raw.start < 0 ||
							raw.end <= raw.start ||
							!raw.text.trim()
						) {
							continue;
						}
						const start = task.nextOffset + raw.start;
						const end = Math.min(task.nextOffset + raw.end, chunk.totalDuration);
						if (
							end <= start ||
							target.some(
								(cue) =>
									Math.abs(cue.start - start) < 1 &&
									cue.text.trim() === raw.text.trim(),
							)
						) {
							continue;
						}
						const cue = makeShadowCue(`generated-${task.nextOffset}-${target.length}`, {
							start,
							end,
							text: raw.text,
						});
						target.push(cue);
						added.push(cue);
					}
					target.sort((a, b) => a.start - b.start);
					document.revision++;
					await this.saveDocument(task.source.id, document);
					for (const cue of added) {
						this.queueTranslation(task.source.id, cue, task, controller.signal);
					}
					task.totalDuration = chunk.totalDuration;
					const done = task.nextOffset + chunk.duration >= chunk.totalDuration - 0.01;
					task.nextOffset = done
						? chunk.totalDuration
						: task.nextOffset + Math.max(1, chunk.duration - 1);
					this.publish();
					return done;
				});
				if (complete) {
					await this.translations;
					task.status = "complete";
					break;
				}
			}
		} catch (error) {
			if (!controller.signal.aborted) {
				task.status = "failed";
				task.error = errorMessage(error);
			}
		} finally {
			if (task.status === "running") task.status = "paused";
			this.activeId = null;
			this.controller = null;
			this.finishActive?.();
			this.finishActive = null;
			this.activeDone = null;
			this.publish();
			void this.pump();
		}
	}

	private queueTranslation(
		id: string,
		cue: ShadowSubtitleCue,
		task: ShadowSubtitleCheckpoint,
		signal: AbortSignal,
	): void {
		if (!this.ports.translate) return;
		const identity = this.cueStates.get(cue)!.identity;
		const revision = cue.revision;
		const text = cue.text;
		this.translations = this.translations.then(async () => {
			if (signal.aborted || this.disposed) return;
			try {
				const translation = await this.ports.translate!(text, task, signal);
				if (!translation.trim()) throw new Error("翻译服务返回了空内容，请重试。");
				await this.documentTransaction(id, async () => {
					if (signal.aborted || this.disposed) return;
					const document = this.cloneDocument(this.documents[id]!);
					const currentCue = this.allCues(document).find(
						(item) => this.cueStates.get(item)?.identity === identity,
					);
					if (
						!currentCue ||
						currentCue.revision !== revision ||
						currentCue.translationEdited
					) {
						return;
					}
					currentCue.translation = translation;
					document.revision++;
					await this.saveDocument(id, document);
					const remaining = document.candidate ?? document.cues;
					if (remaining.every((item) => !!item.translation || item.translationEdited)) {
						delete this.translationFailures[id];
						this.publish();
					}
				});
			} catch (error) {
				if (!signal.aborted && !this.disposed) {
					this.translationFailures[id] = errorMessage(error);
					this.publish();
				}
			}
		});
	}

	private async retry<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
		for (let attempt = 0; ; attempt++) {
			if (signal.aborted) throw new Error("已取消");
			try {
				return await operation();
			} catch (error) {
				const status = (error as { status?: number })?.status;
				if (
					signal.aborted ||
					attempt >= 2 ||
					(status !== undefined && status !== 408 && status !== 429 && status < 500)
				) {
					throw error;
				}
			}
		}
	}
}

/** Parses external SRT or VTT subtitles using the core unified subtitle parser. */
function parseShadowSubtitleImport(text: string, _format?: "srt" | "vtt"): ShadowSubtitleCue[] {
	const parsed = parseSubtitles(text);
	return parsed.map((cue, index) =>
		makeShadowCue(`import-${index}`, {
			start: cue.start,
			end: cue.end,
			text: cue.text,
		}),
	);
}

function makeShadowCue(id: string, cue: ShadowTranscriptionCue): ShadowSubtitleCue {
	return {
		...cue,
		id,
		translation: "",
		revision: 1,
		textEdited: false,
		translationEdited: false,
	};
}

function indexUniqueCues(
	cues: readonly ShadowSubtitleCue[],
): Map<string, ShadowSubtitleCue | null> {
	const byId = new Map<string, ShadowSubtitleCue | null>();
	for (const cue of cues) byId.set(cue.id, byId.has(cue.id) ? null : cue);
	return byId;
}

/** Reports subtitle publication/checkpoint errors without crashing the caller. */
export function reportSubtitlePublicationError(
	reportError: ((error: unknown) => void) | undefined,
	error: unknown,
): void {
	try {
		if (reportError) reportError(error);
		else console.error("Video subtitle publication failed", error);
	} catch (reportingError) {
		console.error("Video subtitle error reporting failed", reportingError, error);
	}
}

function sameCue(left: ShadowSubtitleCue, right: ShadowSubtitleCue): boolean {
	return (
		left.id === right.id &&
		left.start === right.start &&
		left.end === right.end &&
		left.text === right.text &&
		left.translation === right.translation &&
		left.revision === right.revision &&
		left.textEdited === right.textEdited &&
		left.translationEdited === right.translationEdited
	);
}
