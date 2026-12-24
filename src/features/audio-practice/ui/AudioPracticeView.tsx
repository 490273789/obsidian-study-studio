import React, { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
	AudioLines,
	CircleAlert,
	ChevronDown,
	EyeOff,
	Headphones,
	Keyboard,
	ListChecks,
	ListMusic,
	LoaderCircle,
	Minus,
	NotebookPen,
	Pause,
	Pencil,
	Play,
	Plus,
	RotateCcw,
	Settings,
	SlidersHorizontal,
	SkipBack,
	SkipForward,
	Sparkles,
	Star,
	Trash2,
	X,
} from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import type { Language } from "../../../core/shared/types";
import { FlashcardButton as Button } from "../../../core/ui/primitives/Button";
import { FlashcardCheckbox } from "../../../core/ui/primitives/Checkbox";
import { ConfirmDialog } from "../../../core/ui/primitives/ConfirmDialog";
import { FlashcardHeader } from "../../../core/ui/primitives/Header";
import { FlashcardInput, FlashcardTextarea } from "../../../core/ui/primitives/Input";
import { ModalSurface } from "../../../core/ui/primitives/Modal";
import { PlaybackRateControl } from "../../../core/ui/primitives/PlaybackRate";
import { FlashcardSelect } from "../../../core/ui/primitives/Select";
import { FlashcardSlider } from "../../../core/ui/primitives/Slider";
import type {
	AudioMaterial,
	AudioPracticeCatalog,
	AudioPracticeFiles,
	TimedTextWord,
} from "../domain/types";
import { AUDIO_PLAYBACK_RATES } from "../domain/types";
import type { AudioPracticeRuntime } from "../domain/audioPracticeRuntime";
import {
	isDraftBusyStatus,
	isDraftGeneratingStatus,
	type SubtitleDraftEngine,
} from "../domain/subtitleDraftEngine";
import { audioFailureCopy } from "../strings/failures";
import { audioPracticeStrings } from "../strings/audioPractice";
import type { AudioPracticeStrings } from "../strings/audioPractice";
import { MaterialEditSession, type MaterialEditSessionSnapshot } from "./materialEditSession";
import {
	CUE_ROW_ATTRIBUTE,
	PracticeViewInteraction,
	type PracticeViewSnapshot,
} from "./practiceViewInteraction";
import { ReviewDialog, timeLabel } from "./ReviewDialog";
import { PracticeSummary } from "./PracticeSummary";
import styles from "./AudioPractice.module.scss";

const CUE_ROW_PROPS = {
	[CUE_ROW_ATTRIBUTE]: "true",
} as React.ButtonHTMLAttributes<HTMLButtonElement>;

const EMPTY_MARKS: readonly string[] = [];

function useVisibleCues(snapshot: PracticeViewSnapshot) {
	const marks =
		snapshot.progress[snapshot.currentMaterialId ?? ""]?.difficultCueIds ?? EMPTY_MARKS;
	const markedIds = useMemo(() => new Set(marks), [marks]);
	const cues = useMemo(
		() =>
			snapshot.difficultOnly
				? snapshot.cues.filter((cue) => markedIds.has(cue.id))
				: snapshot.cues,
		[snapshot.cues, snapshot.difficultOnly, markedIds],
	);
	return { cues, markedIds, markedCount: marks.length };
}

interface AudioPracticeViewProps {
	runtime: AudioPracticeRuntime;
	draftEngine: SubtitleDraftEngine;
	files: AudioPracticeFiles;
	catalog: AudioPracticeCatalog;
	language: Language;
	onOpenSettings: () => void;
}

export function AudioPracticeView(props: AudioPracticeViewProps): React.ReactNode {
	const { runtime, draftEngine, files, catalog, language, onOpenSettings } = props;
	const media = useRef<HTMLAudioElement>(null);
	const practiceRef = useRef<HTMLElement>(null);
	const interaction = useMemo(
		() => new PracticeViewInteraction({ runtime, containerRef: practiceRef }),
		[runtime],
	);
	useEffect(() => () => interaction.dispose(), [interaction]);
	const {
		view: snapshot,
		completion,
		elapsedMs: sessionElapsedMs,
		canPracticeDifficult,
	} = useSyncExternalStore(
		interaction.subscribe,
		interaction.getSnapshot,
		interaction.getSnapshot,
	);
	const draft = useSyncExternalStore(
		draftEngine.subscribe,
		draftEngine.getSnapshot,
		draftEngine.getSnapshot,
	);
	const editSession = useMemo(
		() => new MaterialEditSession({ runtime, files, catalog }),
		[runtime, files, catalog],
	);
	useEffect(() => () => editSession.dispose(), [editSession]);
	const edit = useSyncExternalStore(
		editSession.subscribe,
		editSession.getSnapshot,
		editSession.getSnapshot,
	);
	const t = audioPracticeStrings(language);
	const [reviewOpen, setReviewOpen] = useState(false);
	const [materialToolsOpen, setMaterialToolsOpen] = useState(false);
	const [libraryCollapsed, setLibraryCollapsed] = useState(true);
	const [playerOptionsOpen, setPlayerOptionsOpen] = useState(false);
	const [regenerateConfirmOpen, setRegenerateConfirmOpen] = useState(false);
	const [removalTarget, setRemovalTarget] = useState<AudioMaterial | null>(null);
	const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
	const libraryId = useId();
	const libraryAnchorRef = useRef<HTMLDivElement>(null);
	const playerOptionsRef = useRef<HTMLDivElement>(null);
	const materialActionsId = useId();
	const playerOptionsId = useId();
	const operation = snapshot.materialOperation;
	const materialBusy = operation.status === "pending" || snapshot.loading;
	const busy = materialBusy || isDraftBusyStatus(draft.status);
	const operationError = operation.failure
		? audioFailureCopy(language, operation.failure).message
		: null;
	const material = snapshot.currentMaterial;
	const completed = completion !== null;
	const generating = isDraftGeneratingStatus(draft.status);
	const reviewReady = draft.status === "review";
	const draftFailure = draft.failure ? audioFailureCopy(language, draft.failure) : null;
	const playbackFailure = snapshot.failure ? audioFailureCopy(language, snapshot.failure) : null;
	const pendingCues = reviewReady ? draft.cues.filter((cue) => cue.needsReview).length : 0;
	const openMaterialDialog = (mode: "add" | "edit") => {
		if (mode === "edit") {
			if (material) editSession.openEdit(material);
		} else editSession.openAdd();
	};
	useEffect(() => {
		const audio = media.current;
		if (!audio) return;
		return interaction.bindMedia(audio);
	}, [interaction]);
	useEffect(() => {
		interaction.syncCueScroll(snapshot.currentCueId, practiceRef.current);
	}, [snapshot.currentCueId, snapshot.playing, completed, interaction]);
	useEffect(() => {
		if (libraryCollapsed) return;
		return bindPopoverDismiss(libraryAnchorRef.current, () => setLibraryCollapsed(true));
	}, [libraryCollapsed]);
	useEffect(() => {
		if (!playerOptionsOpen) return;
		return bindPopoverDismiss(playerOptionsRef.current, () => setPlayerOptionsOpen(false));
	}, [playerOptionsOpen]);
	return (
		<div className={cls("fc-page fc-page--fill", styles.page)}>
			<FlashcardHeader
				icon={Headphones}
				title={t.title}
				right={
					<Button
						preset="icon"
						icon={Settings}
						aria-label={t.settings}
						title={t.settings}
						onClick={onOpenSettings}
					/>
				}
			/>

			{/* oxlint-disable-next-line jsx-a11y/media-has-caption -- Captions are rendered by the synchronized PracticeSurface below. */}
			<audio ref={media} preload="metadata" />
			<div className={cls("fc-page__content", styles.workspace)}>
				<main className={styles.stage}>
					{!material &&
						(snapshot.loading ? (
							<div className={cls("fc-panel", styles.empty)}>
								<span className={styles.emptyIcon} aria-hidden="true">
									<LoaderCircle size={26} className={styles.spinning} />
								</span>
								<p className={styles.emptyText}>{t.loadingMaterials}</p>
							</div>
						) : (
							<div className={cls("fc-panel", styles.empty)}>
								<span className={styles.emptyIcon} aria-hidden="true">
									<Headphones size={26} strokeWidth={1.6} />
								</span>
								<p className={styles.emptyText}>{t.empty}</p>
								<Button
									variant="primary"
									icon={Plus}
									disabled={materialBusy}
									onClick={() => openMaterialDialog("add")}
								>
									{t.add}
								</Button>
							</div>
						))}
					{material && (
						<>
							<section className={styles.materialBar} aria-label={material.title}>
								<div className={styles.materialIdentity}>
									<h2 className={styles.materialTitle}>{material.title}</h2>
									<div className={cls("fc-meta", styles.materialMeta)}>
										<span className="fc-meta__text" title={material.audioPath}>
											{fileName(material.audioPath)}
										</span>
										<span className="fc-meta__dot" aria-hidden="true" />
										<span className="fc-meta__text">
											{snapshot.cues.length
												? t.segments(snapshot.cues.length)
												: t.noSubtitlesYet}
										</span>
										{snapshot.duration ? (
											<>
												<span className="fc-meta__dot" aria-hidden="true" />
												<span className="fc-meta__text">
													{timeLabel(snapshot.duration)}
												</span>
											</>
										) : null}
									</div>
								</div>
								<div className={styles.materialControls}>
									{reviewReady && (
										<Button
											size="sm"
											variant="ghost"
											icon={ListChecks}
											title={t.reviewHint}
											aria-label={t.review}
											onClick={() => setReviewOpen(true)}
										>
											{t.draftReady}
											{pendingCues > 0 && ` · ${pendingCues}`}
										</Button>
									)}
									<div className={styles.libraryAnchor} ref={libraryAnchorRef}>
										<Button
											size="sm"
											variant="ghost"
											icon={ListMusic}
											aria-label={
												libraryCollapsed
													? t.expandLibrary
													: t.collapseLibrary
											}
											aria-expanded={!libraryCollapsed}
											aria-controls={libraryId}
											onClick={() => setLibraryCollapsed(!libraryCollapsed)}
										>
											{t.library}
										</Button>
										<aside
											id={libraryId}
											className={cls("fc-panel", styles.library)}
											hidden={libraryCollapsed}
											aria-label={t.library}
										>
											<header className={styles.libraryHeader}>
												<h2 className={styles.libraryTitle}>
													{t.library}
													<span className={styles.libraryCount}>
														{snapshot.materials.length}
													</span>
												</h2>
												<div className={styles.libraryActions}>
													<Button
														preset="icon"
														icon={Plus}
														aria-label={t.add}
														title={t.add}
														disabled={materialBusy}
														onClick={() => openMaterialDialog("add")}
													/>
												</div>
											</header>
											<div className={styles.materialList}>
												{snapshot.materials.length === 0 && (
													<p className={styles.libraryEmpty}>
														{t.libraryEmpty}
													</p>
												)}
												{snapshot.materials.map((item) => {
													const active = item.id === material?.id;
													const markedCount =
														snapshot.progress[item.id]?.difficultCueIds
															.length ?? 0;
													return (
														<div
															key={item.id}
															className={cls(
																styles.materialRow,
																active && styles.materialRowActive,
															)}
														>
															<Button
																variant="ghost"
																className={styles.materialSelect}
																disabled={materialBusy}
																aria-current={
																	active ? "true" : undefined
																}
																aria-label={
																	markedCount > 0
																		? `${item.title} · ${t.summaryMarks(markedCount)}`
																		: undefined
																}
																onClick={() =>
																	void runtime
																		.selectMaterial(item.id)
																		.then(
																			() => {
																				if (
																					runtime.getSnapshot()
																						.currentMaterialId ===
																					item.id
																				)
																					setMaterialToolsOpen(
																						false,
																					);
																			},
																			() => {},
																		)
																}
															>
																<span
																	className={styles.materialName}
																>
																	{item.title}
																</span>
																<span
																	className={styles.materialPath}
																>
																	{fileName(item.audioPath)}
																</span>
															</Button>
															{markedCount > 0 && (
																<span
																	className={styles.materialMark}
																	aria-hidden="true"
																	title={t.summaryMarks(
																		markedCount,
																	)}
																>
																	<Star
																		size={11}
																		aria-hidden="true"
																	/>
																	{markedCount}
																</span>
															)}
															<Button
																preset="icon"
																size="sm"
																icon={Trash2}
																className={styles.materialRemove}
																aria-label={`${t.remove}: ${item.title}`}
																title={t.remove}
																disabled={materialBusy}
																onClick={() => {
																	setRemovalTarget(item);
																}}
															/>
														</div>
													);
												})}
											</div>
											<p className={styles.libraryHint}>{t.removeHint}</p>
										</aside>
									</div>
									<Button
										size="sm"
										variant="ghost"
										icon={ChevronDown}
										aria-label={t.materialTools}
										aria-expanded={materialToolsOpen}
										aria-controls={materialActionsId}
										onClick={() => setMaterialToolsOpen(!materialToolsOpen)}
									>
										{t.manage}
									</Button>
								</div>
								<div
									id={materialActionsId}
									hidden={!materialToolsOpen}
									className={styles.materialActions}
								>
									<Button
										variant="neutral"
										icon={Pencil}
										className={styles.editMaterialButton}
										aria-label={t.original}
										title={t.original}
										disabled={busy}
										onClick={() => openMaterialDialog("edit")}
									>
										<span className={styles.editMaterialLabel}>
											{t.editMaterial}
										</span>
									</Button>
									<span className={styles.actionsDivider} aria-hidden="true" />
									<Button
										variant={snapshot.cues.length ? "ghost" : "primary"}
										icon={Sparkles}
										className={cls(
											styles.regenerateButton,
											snapshot.cues.length === 0 && styles.regenerateAiButton,
										)}
										disabled={busy}
										title={snapshot.cues.length ? t.regenerate : t.generate}
										onClick={() => {
											if (!material) return;
											if (snapshot.cues.length > 0) {
												setRegenerateConfirmOpen(true);
											} else {
												void draftEngine.generateForMaterial(material, {
													force: true,
												});
											}
										}}
									>
										{snapshot.cues.length ? t.regenerate : t.generate}
									</Button>
								</div>
							</section>
							{(generating ||
								draft.status === "error" ||
								draft.status === "cancelled") && (
								<output
									className={styles.statusStrip}
									data-tone={
										generating
											? "busy"
											: draft.status === "error"
												? "error"
												: "muted"
									}
								>
									<span className={styles.statusIcon} aria-hidden="true">
										{generating ? (
											<LoaderCircle size={16} className={styles.spinning} />
										) : (
											<CircleAlert size={16} />
										)}
									</span>
									<span className={styles.statusText}>
										{generating
											? `${draft.status === "preparing" ? t.preparing : draft.status === "aligning" ? t.aligning : t.transcribing}${draft.totalChunks > 0 ? ` · ${t.chunks(draft.completedChunks, draft.totalChunks)}` : ""}`
											: draft.status === "error"
												? draft.failure
													? audioFailureCopy(language, draft.failure)
															.message
													: t.failed
												: t.cancelled}
									</span>
									{generating && (
										<Button size="sm" onClick={() => draftEngine.cancel()}>
											{t.cancel}
										</Button>
									)}
									{!generating &&
										(draft.status === "error" ||
											draft.status === "cancelled") && (
											<Button
												size="sm"
												icon={
													draftFailure?.action === "open-settings"
														? Settings
														: draftFailure?.action === "choose-file"
															? Pencil
															: RotateCcw
												}
												disabled={busy}
												onClick={() => {
													if (draftFailure?.action === "choose-file") {
														openMaterialDialog("edit");
														return;
													}
													if (draftFailure?.action === "open-settings") {
														onOpenSettings();
														return;
													}
													if (material)
														void draftEngine.generateForMaterial(
															material,
														);
												}}
											>
												{draftFailure?.action === "open-settings"
													? t.openSettings
													: draftFailure?.action === "choose-file"
														? t.editMaterial
														: t.retry}
											</Button>
										)}
								</output>
							)}
							{draft.status === "review" && draft.notice === "no-word-timestamps" && (
								<p className={styles.notice}>{t.noWordTimestamps}</p>
							)}
							{snapshot.invalidatedMarks > 0 && (
								<p className={styles.notice}>
									{t.marksInvalidated(snapshot.invalidatedMarks)}
								</p>
							)}
							<PracticeSurface
								runtime={runtime}
								snapshot={snapshot}
								t={t}
								surfaceRef={practiceRef}
								onKeyDown={interaction.handleKeyDown}
								playerOptionsOpen={playerOptionsOpen}
								playerOptionsId={playerOptionsId}
								playerOptionsRef={playerOptionsRef}
								onTogglePlayerOptions={() => setPlayerOptionsOpen((open) => !open)}
								onOpenShortcutHelp={() => setShortcutHelpOpen(true)}
								onGenerateSubtitles={
									snapshot.cues.length === 0 && material
										? () => {
												void draftEngine.generateForMaterial(material, {
													force: true,
												});
											}
										: undefined
								}
							>
								{completion && (
									<PracticeSummary
										completion={completion}
										elapsedMs={sessionElapsedMs}
										t={t}
										canPracticeDifficult={canPracticeDifficult}
										onReplay={interaction.replay}
										onPracticeDifficult={interaction.practiceDifficult}
									/>
								)}
							</PracticeSurface>
						</>
					)}
					{operationError && edit.failure === null && (
						<div role="alert" className={styles.alert}>
							{operationError}
							<Button
								preset="icon"
								icon={X}
								aria-label={t.close}
								onClick={() => runtime.dismissMaterialOperationFailure()}
							/>
						</div>
					)}
					{playbackFailure && (
						<p role="alert" className={styles.alert}>
							{playbackFailure.message}
							{material && playbackFailure.action === "choose-file" && (
								<Button size="sm" onClick={() => openMaterialDialog("edit")}>
									{t.editMaterial}
								</Button>
							)}
						</p>
					)}
					{draft.failure && (!material || (draft.status !== "error" && !reviewOpen)) && (
						<p role="alert" className={styles.alert}>
							{audioFailureCopy(language, draft.failure).message}
						</p>
					)}
				</main>
			</div>
			{edit.open && (
				<MaterialDialog
					edit={edit}
					t={t}
					language={language}
					busy={
						edit.busy ||
						materialBusy ||
						(edit.mode === "edit" &&
							generating &&
							edit.expectedMaterial?.id === material?.id)
					}
					error={edit.failure ? audioFailureCopy(language, edit.failure).message : null}
					onCancel={() => editSession.cancel()}
					onField={(field, value) => editSession.setField(field, value)}
					onText={(value) => editSession.setText(value)}
					onReadTextFile={(path) => void editSession.readTextFile(path)}
					onSubmit={() => void editSession.submit()}
				/>
			)}
			{reviewOpen && (reviewReady || draft.status === "saving") && material && (
				<ReviewDialog
					draft={draft}
					material={material}
					engine={draftEngine}
					onPreview={(start, end) => runtime.preview(start, end)}
					t={t}
					busy={busy}
					error={draft.failure ? audioFailureCopy(language, draft.failure).message : null}
					onRequestClose={() => {
						setReviewOpen(false);
					}}
				/>
			)}
			{regenerateConfirmOpen && material && (
				<ConfirmDialog
					kicker={t.regenerateConfirmKicker}
					title={t.regenerateConfirmTitle}
					message={t.regenerateConfirmDesc}
					tone="danger"
					cancelText={t.cancel}
					confirmText={t.regenerateConfirmAction}
					onCancel={() => setRegenerateConfirmOpen(false)}
					onConfirm={() => {
						setRegenerateConfirmOpen(false);
						void draftEngine.generateForMaterial(material, { force: true });
					}}
				/>
			)}
			{removalTarget && (
				<ConfirmDialog
					kicker={t.removeConfirmKicker}
					title={t.removeConfirmTitle}
					message={t.removeConfirmDesc(removalTarget.title)}
					tone="danger"
					cancelText={t.cancel}
					confirmText={t.removeConfirmAction}
					onCancel={() => setRemovalTarget(null)}
					onConfirm={() => {
						const target = removalTarget;
						setRemovalTarget(null);
						void runtime.removeMaterial(target.id).catch(() => {});
					}}
				/>
			)}
			{shortcutHelpOpen && (
				<ShortcutDialog t={t} onClose={() => setShortcutHelpOpen(false)} />
			)}
		</div>
	);
}

type MaterialFieldName = "title" | "audioPath" | "subtitlePath";

interface MaterialDialogProps {
	readonly edit: MaterialEditSessionSnapshot;
	readonly t: AudioPracticeStrings;
	readonly language: Language;
	readonly busy: boolean;
	readonly error: string | null;
	readonly initialFocusProps?: { "data-modal-initial-focus": string };
	onCancel(): void;
	onField(field: MaterialFieldName, value: string): void;
	onText(value: string): void;
	onReadTextFile(path: string): void;
	onSubmit(): void;
}

function MaterialDialog(props: MaterialDialogProps): React.ReactNode {
	const { t } = props;
	const titleId = useId();
	return (
		<ModalSurface
			className={styles.materialDialog}
			labelledBy={titleId}
			onRequestClose={() => props.onCancel()}
			isDismissible={!props.busy}
		>
			{({ requestClose, initialFocusProps }) => (
				<>
					<div className="flashcard-modal-header">
						<div className="flashcard-modal-heading">
							<span id={titleId} className="flashcard-modal-title">
								<NotebookPen size={17} />
								{props.edit.mode === "edit" ? t.original : t.add}
							</span>
							<span className="flashcard-modal-subtitle">{t.materialDialogHint}</span>
						</div>
						<Button
							preset="icon"
							icon={X}
							disabled={props.busy}
							aria-label={t.close}
							title={t.close}
							onClick={requestClose}
						/>
					</div>
					<MaterialForm
						{...props}
						initialFocusProps={initialFocusProps}
						onCancel={requestClose}
					/>
				</>
			)}
		</ModalSurface>
	);
}

function MaterialForm(props: MaterialDialogProps): React.ReactNode {
	const { edit, t } = props;
	const { fields, candidates } = edit;
	return (
		<form
			className={styles.materialForm}
			onSubmit={(event) => {
				event.preventDefault();
				if (props.busy || edit.readingText || !fields.audioPath) return;
				props.onSubmit();
			}}
		>
			<div className={cls("flashcard-modal-body", styles.materialBody)}>
				{props.error && (
					<p role="alert" className={styles.alert}>
						{props.error}
					</p>
				)}
				<label className={styles.field}>
					<span>{t.name}</span>
					<FlashcardInput
						disabled={props.busy}
						value={fields.title}
						onChange={(event) => props.onField("title", event.target.value)}
						{...props.initialFocusProps}
					/>
				</label>
				<label className={styles.field}>
					<span>{t.audio}</span>
					<FlashcardSelect
						disabled={props.busy}
						value={fields.audioPath}
						onChange={(event) => props.onField("audioPath", event.target.value)}
						required
					>
						<option value="">{t.choose}</option>
						{candidates.audioPaths.map((path) => (
							<option key={path}>{path}</option>
						))}
					</FlashcardSelect>
				</label>
				<div className={styles.fieldGrid}>
					<label className={styles.field}>
						<span>{t.subtitle}</span>
						<FlashcardSelect
							disabled={props.busy}
							value={fields.subtitlePath ?? ""}
							onChange={(event) => props.onField("subtitlePath", event.target.value)}
						>
							<option value="">{t.noSubtitle}</option>
							{candidates.subtitlePaths.map((path) => (
								<option key={path}>{path}</option>
							))}
						</FlashcardSelect>
					</label>
					<label className={styles.field}>
						<span>{t.textFile}</span>
						<FlashcardSelect
							disabled={props.busy}
							defaultValue=""
							onChange={(event) => props.onReadTextFile(event.target.value)}
						>
							<option value="">{t.choose}</option>
							{candidates.textPaths.map((path) => (
								<option key={path}>{path}</option>
							))}
						</FlashcardSelect>
					</label>
				</div>
				<label className={styles.field}>
					<span>{t.text}</span>
					<FlashcardTextarea
						disabled={props.busy}
						value={fields.text}
						onChange={(event) => props.onText(event.target.value)}
						rows={5}
					/>
				</label>
				{edit.readFailure && (
					<p role="alert" className={styles.alert}>
						{audioFailureCopy(props.language, edit.readFailure).message}
					</p>
				)}
			</div>
			<div className={cls("flashcard-modal-footer", styles.dialogFooter)}>
				<Button disabled={props.busy} onClick={() => props.onCancel()}>
					{t.cancel}
				</Button>
				<Button
					type="submit"
					variant="primary"
					disabled={props.busy || edit.readingText || !edit.canSubmit}
				>
					{edit.mode === "edit" ? t.save : t.create}
				</Button>
			</div>
		</form>
	);
}

interface ShortcutDialogProps {
	readonly t: AudioPracticeStrings;
	readonly onClose: () => void;
}

function ShortcutDialog(props: ShortcutDialogProps): React.ReactNode {
	const { t } = props;
	const titleId = useId();
	const groups = [
		{
			title: t.shortcutGroupPlayback,
			items: [
				{ keys: ["Space"], desc: t.shortcutSpaceDesc },
				{ keys: ["←", "↑"], desc: t.shortcutPrevDesc },
				{ keys: ["→", "↓"], desc: t.shortcutNextDesc },
				{ keys: ["Shift + ←", "Shift + →", "J", "L"], desc: t.shortcutSeekDesc },
				{ keys: ["R"], desc: t.shortcutRepeatDesc },
			],
		},
		{
			title: t.shortcutGroupPractice,
			items: [
				{ keys: ["S", "D"], desc: t.shortcutDifficultDesc },
				{ keys: ["H"], desc: t.shortcutRevealDesc },
			],
		},
		{
			title: t.shortcutGroupSpeed,
			items: [{ keys: ["[", "]"], desc: t.shortcutSpeedDesc }],
		},
	];

	return (
		<ModalSurface
			className={styles.shortcutDialog}
			labelledBy={titleId}
			onRequestClose={props.onClose}
		>
			{({ requestClose }) => (
				<>
					<div className="flashcard-modal-header">
						<div className="flashcard-modal-heading">
							<span id={titleId} className="flashcard-modal-title">
								<Keyboard size={17} />
								{t.shortcutHelpTitle}
							</span>
							<span className="flashcard-modal-subtitle">
								{t.shortcutHelpSubtitle}
							</span>
						</div>
						<Button
							preset="icon"
							icon={X}
							aria-label={t.close}
							title={t.close}
							onClick={requestClose}
						/>
					</div>
					<div className={cls("flashcard-modal-body", styles.shortcutBody)}>
						{groups.map((group) => (
							<section key={group.title} className={styles.shortcutSection}>
								<h3 className={styles.shortcutSectionTitle}>{group.title}</h3>
								<dl className={styles.shortcutList}>
									{group.items.map((item) => (
										<div key={item.desc} className={styles.shortcutRow}>
											<dt className={styles.shortcutKeys}>
												{item.keys.map((k) => (
													<kbd key={k} className={styles.kbd}>
														{k}
													</kbd>
												))}
											</dt>
											<dd className={styles.shortcutDesc}>{item.desc}</dd>
										</div>
									))}
								</dl>
							</section>
						))}
					</div>
				</>
			)}
		</ModalSurface>
	);
}

function TimedCueText({
	runtime,
	offset,
	text,
	words,
}: {
	text: string;
	words: readonly TimedTextWord[];
	runtime: AudioPracticeRuntime;
	offset: number;
}): React.ReactNode {
	const readSpokenCount = () => {
		const time = runtime.getSnapshot().currentTime - offset;
		// Word timings are ordered and non-overlapping.
		const next = words.findIndex((word) => !(time >= word.start));
		return next === -1 ? words.length : next;
	};
	const spokenCount = useSyncExternalStore(runtime.subscribe, readSpokenCount, readSpokenCount);
	let cursor = 0;
	for (const word of words) {
		if (
			word.startOffset < cursor ||
			word.endOffset <= word.startOffset ||
			word.endOffset > text.length
		)
			return text;
		cursor = word.endOffset;
	}
	const parts: React.ReactNode[] = [];
	cursor = 0;
	for (const [index, word] of words.entries()) {
		if (word.startOffset > cursor) parts.push(text.slice(cursor, word.startOffset));
		const end = words[index + 1]?.startOffset ?? text.length;
		const spoken = index < spokenCount;
		parts.push(
			<span
				key={index}
				className={spoken ? styles.cueWordSpoken : undefined}
				data-spoken-word={spoken ? "true" : undefined}
			>
				{text.slice(word.startOffset, end)}
			</span>,
		);
		cursor = end;
	}
	return parts;
}

export function PracticeSurface({
	runtime,
	snapshot,
	t,
	surfaceRef,
	onKeyDown,
	playerOptionsOpen = false,
	playerOptionsId = "audio-practice-player-options",
	playerOptionsRef,
	onTogglePlayerOptions,
	onOpenShortcutHelp,
	onGenerateSubtitles,
	children,
}: {
	runtime: AudioPracticeRuntime;
	snapshot: PracticeViewSnapshot;
	t: AudioPracticeStrings;
	surfaceRef?: React.Ref<HTMLElement>;
	onKeyDown?: (event: React.KeyboardEvent<HTMLElement>) => void;
	playerOptionsOpen?: boolean;
	playerOptionsId?: string;
	playerOptionsRef?: React.Ref<HTMLDivElement>;
	onTogglePlayerOptions?: () => void;
	onOpenShortcutHelp?: () => void;
	onGenerateSubtitles?: () => void;
	children?: React.ReactNode;
}): React.ReactNode {
	const { cues, markedIds } = useVisibleCues(snapshot);
	const { currentCueId, blind, revealed } = snapshot;
	const awaitingFollowAlong = snapshot.pauseReason === "sentence-end";
	const wordTimings = snapshot.currentMaterial?.wordTimings;
	const position = useMemo(
		() => (currentCueId ? cues.findIndex((cue) => cue.id === currentCueId) : -1),
		[cues, currentCueId],
	);
	const offset = snapshot.currentMaterial
		? (snapshot.progress[snapshot.currentMaterial.id]?.offset ?? 0)
		: 0;
	const cueList = useMemo(() => {
		const activeIndex = currentCueId ? cues.findIndex((item) => item.id === currentCueId) : -1;
		return (
			<ol className={styles.cueList}>
				{cues.map((cue, index) => {
					const active = cue.id === currentCueId;
					const words = active ? wordTimings?.[cue.id] : undefined;
					const passed = activeIndex > index;
					const marked = markedIds.has(cue.id);
					const hidden = blind && !(active && revealed);
					const isFocusTarget = active || (!currentCueId && index === 0);
					const maskWidthCh = Math.max(
						10,
						Math.min(44, Math.round(cue.text.trim().length * 0.75)),
					);
					return (
						<li
							key={cue.id}
							data-current-cue={active ? "true" : undefined}
							data-passed-cue={passed ? "true" : undefined}
							className={cls(
								styles.cue,
								active && styles.cueActive,
								passed && styles.cuePassed,
								marked && styles.cueMarked,
							)}
						>
							<Button
								preset="icon"
								variant="ghost"
								size="sm"
								tabIndex={isFocusTarget ? 0 : -1}
								icon={Star}
								iconSize={14}
								className={cls(styles.cueStar, marked && styles.cueStarActive)}
								active={marked}
								aria-pressed={marked}
								aria-label={`${t.difficult}: ${timeLabel(cue.start)}`}
								title={`${t.difficult} (S)`}
								onClick={() => runtime.toggleDifficult(cue.id)}
							/>
							<div className={styles.cueBody}>
								<Button
									{...CUE_ROW_PROPS}
									variant="ghost"
									tabIndex={isFocusTarget ? 0 : -1}
									className={styles.cueSelect}
									aria-current={active ? "true" : undefined}
									onClick={(event) => {
										const ownerWindow =
											event?.currentTarget?.ownerDocument?.defaultView ??
											(typeof window !== "undefined" ? window : null);
										const sel =
											ownerWindow?.getSelection()?.toString().trim() ?? "";
										if (sel) return;
										runtime.selectCue(cue.id, true);
									}}
								>
									<span className={styles.cueIndex}>
										{String(index + 1).padStart(2, "0")}
									</span>
									<span className={styles.cueTime}>{timeLabel(cue.start)}</span>
									<span className={styles.cueText}>
										{hidden ? (
											<span
												className={styles.cueHidden}
												style={
													{
														"--cue-mask-ch": `${maskWidthCh}ch`,
													} as React.CSSProperties
												}
											>
												<EyeOff size={13} aria-hidden="true" />
												<span
													className={styles.cueHiddenBar}
													aria-hidden="true"
												/>
												<span className={styles.cueHiddenLabel}>
													{t.hidden}
												</span>
											</span>
										) : words?.length ? (
											<TimedCueText
												runtime={runtime}
												offset={offset}
												text={cue.text}
												words={words}
											/>
										) : (
											cue.text
										)}
									</span>
								</Button>
								{active && (hidden || awaitingFollowAlong) && (
									<div
										className={styles.cueActions}
										onClickCapture={(event) => {
											event.currentTarget
												.closest("section")
												?.focus({ preventScroll: true });
										}}
									>
										{awaitingFollowAlong && <output>{t.followAlong}</output>}
										{hidden && (
											<Button
												size="sm"
												variant="ghost"
												onClick={() => runtime.reveal()}
											>
												{t.reveal}
											</Button>
										)}
										{awaitingFollowAlong && (
											<>
												<Button
													size="sm"
													variant="ghost"
													icon={RotateCcw}
													onClick={() => runtime.repeat()}
												>
													{t.repeatSentence}
												</Button>
												{index + 1 < cues.length && (
													<Button
														size="sm"
														variant="ghost"
														icon={SkipForward}
														onClick={() => runtime.next()}
													>
														{t.next}
													</Button>
												)}
											</>
										)}
									</div>
								)}
							</div>
						</li>
					);
				})}
			</ol>
		);
	}, [
		cues,
		markedIds,
		currentCueId,
		blind,
		revealed,
		awaitingFollowAlong,
		wordTimings,
		runtime,
		offset,
		t,
	]);
	return (
		// The practice panel is a composite keyboard surface with its own focus target.
		/* oxlint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */
		<section
			ref={surfaceRef}
			className={cls("fc-panel fc-focus-ring", styles.practice)}
			aria-label={t.captions}
			tabIndex={0}
			onKeyDown={onKeyDown}
		>
			<header className={styles.practiceHeader}>
				<fieldset className={styles.modeSwitch} aria-label={t.mode}>
					<Button
						size="sm"
						variant="ghost"
						icon={ListMusic}
						active={snapshot.mode === "sentence"}
						aria-pressed={snapshot.mode === "sentence"}
						onClick={() => runtime.setMode("sentence")}
					>
						{t.sentence}
					</Button>
					<Button
						size="sm"
						variant="ghost"
						icon={AudioLines}
						active={snapshot.mode === "continuous"}
						aria-pressed={snapshot.mode === "continuous"}
						disabled={snapshot.difficultOnly}
						title={snapshot.difficultOnly ? t.modeLocked : t.continuous}
						onClick={() => runtime.setMode("continuous")}
					>
						{t.continuous}
					</Button>
				</fieldset>
				<span className={styles.toolbarDivider} aria-hidden="true" />
				<div className={styles.toggleGroup}>
					<FlashcardCheckbox
						checked={snapshot.blind}
						onChange={(event) => runtime.setBlind(event.target.checked)}
						label={t.blind}
					/>
					<FlashcardCheckbox
						checked={snapshot.difficultOnly}
						onChange={(event) => runtime.setDifficultOnly(event.target.checked)}
						label={
							markedIds.size
								? `${t.difficultOnly} (${markedIds.size})`
								: t.difficultOnly
						}
					/>
				</div>
				<span className={styles.toolbarSpacer} />
				{snapshot.difficultOnly && (
					<span className={styles.cueCount}>{t.segments(cues.length)}</span>
				)}
				<Button
					size="sm"
					variant="ghost"
					icon={Keyboard}
					className={styles.shortcutButton}
					aria-label={t.shortcutHelpTitle}
					title={t.shortcutHelpTitle}
					onClick={onOpenShortcutHelp}
				>
					{t.shortcutHelp}
				</Button>
			</header>
			<div className={styles.cueScroll}>
				{cues.length === 0 ? (
					<div className={styles.cueEmpty}>
						<ListMusic size={24} strokeWidth={1.6} aria-hidden="true" />
						<p>{snapshot.cues.length ? t.noDifficult : t.noCues}</p>
						{snapshot.difficultOnly && (
							<Button size="sm" onClick={() => runtime.setDifficultOnly(false)}>
								{t.showAll}
							</Button>
						)}
						{snapshot.cues.length === 0 && onGenerateSubtitles && (
							<Button variant="primary" icon={Sparkles} onClick={onGenerateSubtitles}>
								{t.generate}
							</Button>
						)}
					</div>
				) : (
					cueList
				)}
			</div>
			{children}
			{renderPlayerDock(
				runtime,
				snapshot,
				t,
				position,
				cues.length,
				playerOptionsOpen,
				playerOptionsId,
				playerOptionsRef,
				onTogglePlayerOptions,
			)}
		</section>
	);
}

function SeekControl({
	runtime,
	duration,
	t,
}: {
	runtime: AudioPracticeRuntime;
	duration: number;
	t: AudioPracticeStrings;
}): React.ReactNode {
	const readTime = () => runtime.getSnapshot().currentTime;
	const currentTime = useSyncExternalStore(runtime.subscribe, readTime, readTime);
	return (
		<div className={styles.seekRow}>
			<span className={styles.time}>{timeLabel(currentTime)}</span>
			<FlashcardSlider
				wrapperClassName={styles.seek}
				aria-label={t.progress}
				min={0}
				max={duration}
				step={0.05}
				value={Math.min(currentTime, duration)}
				disabled={!duration}
				onChange={(event) => runtime.seekTo(Number(event.target.value))}
			/>
			<span className={styles.time}>{timeLabel(duration)}</span>
		</div>
	);
}

function renderPlayerDock(
	runtime: AudioPracticeRuntime,
	snapshot: PracticeViewSnapshot,
	t: AudioPracticeStrings,
	position: number,
	cueCount: number,
	optionsOpen: boolean,
	optionsId: string,
	optionsRef?: React.Ref<HTMLDivElement>,
	onToggleOptions?: () => void,
): React.ReactNode {
	const duration = snapshot.duration ?? 0;
	const offset = snapshot.currentMaterial
		? (snapshot.progress[snapshot.currentMaterial.id]?.offset ?? 0)
		: 0;
	const hasCues = cueCount > 0;
	const playLabel = snapshot.playing
		? t.pause
		: snapshot.pauseReason === "sentence-end"
			? t.repeatSentence
			: snapshot.pauseReason === "manual"
				? t.resume
				: t.play;
	const cueProgressPercent =
		hasCues && position >= 0 ? Math.min(100, Math.round(((position + 1) / cueCount) * 100)) : 0;
	return (
		<footer className={styles.player} aria-label={t.playbackOptions}>
			<SeekControl runtime={runtime} duration={duration} t={t} />
			<div className={styles.playerRow}>
				<div className={styles.nowPlaying}>
					<div className={cls("fc-meta", styles.nowPlayingMeta)}>
						<span className={styles.modePill}>
							{snapshot.mode === "sentence" ? t.sentence : t.continuous}
						</span>
						<span className="fc-meta__dot" aria-hidden="true" />
						<span className="fc-meta__text">
							{position >= 0
								? t.cueCounter(position + 1, cueCount)
								: hasCues || snapshot.difficultOnly
									? t.segments(cueCount)
									: t.noCues}
						</span>
						{hasCues && position >= 0 && (
							<span
								className={cls("fc-meter", styles.cueMeter)}
								aria-hidden="true"
								data-tone={position + 1 >= cueCount ? "done" : undefined}
							>
								<i style={{ width: `${cueProgressPercent}%` }} />
							</span>
						)}
					</div>
				</div>
				<fieldset className={styles.transport} aria-label={t.playbackControls}>
					<Button
						preset="icon"
						variant="ghost"
						icon={SkipBack}
						aria-label={t.previous}
						title={`${t.previous} (← / ↑)`}
						disabled={!hasCues || position === 0}
						onClick={() => runtime.previous()}
					/>
					<Button
						preset="icon"
						variant="ghost"
						icon={RotateCcw}
						aria-label={t.repeat}
						title={`${t.repeat} (R)`}
						disabled={position < 0}
						onClick={() => runtime.repeat()}
					/>
					<Button
						preset="icon"
						variant="primary"
						icon={snapshot.playing ? Pause : Play}
						iconSize={20}
						className={styles.playButton}
						disabled={snapshot.difficultOnly && !hasCues}
						aria-label={playLabel}
						title={`${playLabel} (${t.spaceKey})`}
						onClick={() => runtime.togglePlayback()}
					/>
					<Button
						preset="icon"
						variant="ghost"
						icon={SkipForward}
						aria-label={t.next}
						title={`${t.next} (→ / ↓)`}
						disabled={!hasCues || position === cueCount - 1}
						onClick={() => runtime.next()}
					/>
				</fieldset>
				<div ref={optionsRef} className={styles.playerOptions} data-expanded={optionsOpen}>
					{snapshot.playbackRate !== 1 && (
						<button
							type="button"
							className={styles.activeRateBadge}
							title={`${t.rate}: ${snapshot.playbackRate}x`}
							aria-label={`${t.rate}: ${snapshot.playbackRate}x`}
							onClick={onToggleOptions}
						>
							{snapshot.playbackRate}x
						</button>
					)}
					{Math.abs(offset) > 0.001 && (
						<button
							type="button"
							className={styles.activeOffsetBadge}
							title={`${t.offsetHint} (${offset > 0 ? "+" : ""}${offset}s)`}
							aria-label={`${t.offsetHint} (${offset > 0 ? "+" : ""}${offset}s)`}
							onClick={onToggleOptions}
						>
							{offset > 0 ? `+${offset}` : offset}s
						</button>
					)}
					<Button
						size="sm"
						variant="ghost"
						icon={SlidersHorizontal}
						active={optionsOpen}
						className={styles.playerOptionsToggle}
						aria-expanded={optionsOpen}
						aria-controls={optionsId}
						onClick={onToggleOptions}
					>
						{t.playbackOptions}
					</Button>
					<div id={optionsId} className={styles.playerOptionFields}>
						<div className={styles.playerOptionRow}>
							<span className={styles.optionRowLabel}>{t.rate}</span>
							<PlaybackRateControl
								className={styles.rateControl}
								label={t.rate}
								value={snapshot.playbackRate}
								rates={AUDIO_PLAYBACK_RATES}
								align="end"
								onChange={(rate) =>
									runtime.setPlaybackRate(
										rate as (typeof AUDIO_PLAYBACK_RATES)[number],
									)
								}
							/>
						</div>
						<div className={styles.offsetControl}>
							<span className={styles.offsetLabel} title={t.offsetHint}>
								{t.offset}
							</span>
							<div className={styles.offsetStepper}>
								<Button
									preset="icon"
									size="sm"
									icon={Minus}
									variant="ghost"
									className={styles.offsetStepButton}
									aria-label={t.offsetStepDown}
									title={t.offsetStepDown}
									onClick={() =>
										runtime.setOffset(Number((offset - 0.1).toFixed(1)))
									}
								/>
								<FlashcardInput
									type="number"
									step="0.1"
									inputSize="sm"
									fullWidth={false}
									className={styles.offsetInput}
									aria-label={t.offsetHint}
									title={t.offsetHint}
									value={offset}
									onChange={(event) => {
										if (Number.isFinite(event.target.valueAsNumber))
											runtime.setOffset(event.target.valueAsNumber);
									}}
								/>
								<Button
									preset="icon"
									size="sm"
									icon={Plus}
									variant="ghost"
									className={styles.offsetStepButton}
									aria-label={t.offsetStepUp}
									title={t.offsetStepUp}
									onClick={() =>
										runtime.setOffset(Number((offset + 0.1).toFixed(1)))
									}
								/>
							</div>
							{Math.abs(offset) > 0.001 && (
								<Button
									preset="icon"
									size="sm"
									icon={RotateCcw}
									variant="ghost"
									className={styles.offsetResetButton}
									aria-label={t.offsetReset}
									title={t.offsetReset}
									onClick={() => runtime.setOffset(0)}
								/>
							)}
						</div>
					</div>
				</div>
			</div>
		</footer>
	);
}

/**
 * Attaches outside-click and Escape dismissal to the container's own `ownerDocument`
 * so popovers work identically inside Obsidian desktop popout windows.
 */
export function bindPopoverDismiss(
	container:
		| (Pick<HTMLElement, "contains" | "ownerDocument"> & {
				onWindowMigrated?: (listener: (win: Window) => void) => () => void;
		  })
		| null,
	onDismiss: () => void,
): () => void {
	if (!container) return () => {};
	const handlePointerDown = (event: PointerEvent) => {
		if (container.contains(event.target as Node | null)) return;
		onDismiss();
	};
	const handleKeyDown = (event: KeyboardEvent) => {
		if (event.key === "Escape") onDismiss();
	};
	const bind = (doc: Document) => {
		doc.addEventListener("pointerdown", handlePointerDown, true);
		doc.addEventListener("keydown", handleKeyDown);
		return () => {
			doc.removeEventListener("pointerdown", handlePointerDown, true);
			doc.removeEventListener("keydown", handleKeyDown);
		};
	};
	let unbind = bind(container.ownerDocument);
	const stopMigration = container.onWindowMigrated?.((win) => {
		unbind();
		unbind = bind(win.document);
	});
	return () => {
		stopMigration?.();
		unbind();
	};
}

function fileName(path: string): string {
	return path.split("/").pop() ?? path;
}
