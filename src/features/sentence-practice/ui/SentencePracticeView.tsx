import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ExternalLink, History, PenLine, Settings, Trash2 } from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import type { Language } from "../../../core/shared/types";
import { FlashcardButton } from "../../../core/ui/primitives/Button";
import { ConfirmDialog } from "../../../core/ui/primitives/ConfirmDialog";
import { FlashcardHeader } from "../../../core/ui/primitives/Header";
import { formatLocalDateTime } from "../domain/markdownLog";
import type { SentencePracticeRuntime } from "../domain/runtime";
import type { SentencePracticeFailure } from "../domain/types";
import {
	formatSentencePracticeFailure,
	sentencePracticeStrings,
} from "../strings/sentencePractice";
import { HistoryPanel } from "./HistoryPanel";
import { PracticeAnsweringPanel } from "./PracticeAnsweringPanel";
import { PracticeRecordReview } from "./PracticeRecordReview";
import { PracticeResultPanel } from "./PracticeResultPanel";
import { PracticeSetupPanel } from "./PracticeSetupPanel";
import styles from "./SentencePractice.module.scss";

interface SentencePracticeViewProps {
	readonly runtime: SentencePracticeRuntime;
	readonly language: Language;
	readonly onOpenLogFile: () => void;
	readonly onOpenSettings: () => void;
	readonly onOpenAiSettings: () => void;
}

type ViewPageKey = "workspace" | "answering" | "result" | "detail";

const PAGE_DEPTH: Record<ViewPageKey, number> = {
	workspace: 0,
	answering: 1,
	detail: 1,
	result: 2,
};

export const SentencePracticeView: React.FC<SentencePracticeViewProps> = ({
	runtime,
	language,
	onOpenLogFile,
	onOpenSettings,
	onOpenAiSettings,
}) => {
	const snapshot = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot);
	const t = sentencePracticeStrings(language);
	const [confirmAbandonOpen, setConfirmAbandonOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const returnRecordId = useRef<string | null>(null);
	const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
	const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

	useEffect(() => {
		if (snapshot.history.status === "idle") {
			void runtime.refreshHistory();
		}
	}, [runtime, snapshot.history.status]);

	const selectedRecord = snapshot.history.selectedRecordId
		? (snapshot.history.records.find((r) => r.id === snapshot.history.selectedRecordId) ?? null)
		: null;

	useEffect(() => {
		if (!selectedRecord || confirmAbandonOpen || pendingDeleteId) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			event.preventDefault();
			runtime.closeHistoryDetail();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [selectedRecord, confirmAbandonOpen, pendingDeleteId, runtime]);

	const pageKey: ViewPageKey = selectedRecord
		? "detail"
		: (snapshot.phase === "answering" || snapshot.phase === "grading") && snapshot.activeSet
			? "answering"
			: snapshot.phase === "result" && snapshot.result
				? "result"
				: "workspace";

	const previousPage = useRef(pageKey);
	useEffect(() => {
		const root = rootRef.current;
		if (!root || previousPage.current === pageKey) return;
		previousPage.current = pageKey;
		const heading = root.querySelector("h1");
		let destination: HTMLElement | null = heading;
		if (pageKey === "answering") {
			destination = root.querySelector("textarea") ?? heading;
		} else if (pageKey === "workspace") {
			const row = Array.from(
				root.querySelectorAll<HTMLButtonElement>("[data-record-id]"),
			).find((button) => button.dataset.recordId === returnRecordId.current);
			destination =
				row ?? root.querySelector<HTMLButtonElement>("[data-generate]:enabled") ?? heading;
			returnRecordId.current = null;
		}
		if (destination === heading && heading) heading.tabIndex = -1;
		destination?.focus();
	}, [pageKey]);

	const leaveResult = () => {
		if (snapshot.saveState === "failed") setConfirmDiscardOpen(true);
		else runtime.startAnotherRound();
	};

	const statusText =
		snapshot.phase === "generating"
			? t.setup.generating
			: snapshot.phase === "grading"
				? t.answering.grading
				: snapshot.phase === "answering" && snapshot.activeSet
					? t.answering.progress(
							snapshot.answeredCount,
							snapshot.activeSet.questions.length,
						)
					: snapshot.saveState === "saving"
						? t.result.saving
						: snapshot.saveState === "saved"
							? t.result.savedTo(snapshot.history.path)
							: "";

	const [navTransition, setNavTransition] = useState<{
		readonly page: ViewPageKey;
		readonly direction: "forward" | "backward" | null;
	}>({ page: pageKey, direction: null });
	if (navTransition.page !== pageKey) {
		setNavTransition({
			page: pageKey,
			direction:
				PAGE_DEPTH[pageKey] >= PAGE_DEPTH[navTransition.page] ? "forward" : "backward",
		});
	}
	const direction = navTransition.page === pageKey ? navTransition.direction : null;

	const formatFailure = useCallback(
		(failure: SentencePracticeFailure) => formatSentencePracticeFailure(language, failure),
		[language],
	);

	const handleRequestAbandon = () => {
		if (!runtime.hasAnyAnswer()) {
			runtime.abandonPractice();
			return;
		}
		setConfirmAbandonOpen(true);
	};

	const renderUtilityButtons = () => (
		<>
			<FlashcardButton
				preset="icon"
				icon={ExternalLink}
				onClick={onOpenLogFile}
				title={t.openLogFile}
				aria-label={t.openLogFile}
			/>
			<FlashcardButton
				preset="icon"
				icon={Settings}
				onClick={onOpenSettings}
				title={t.settingsTooltip}
				aria-label={t.settingsTooltip}
			/>
		</>
	);

	return (
		<div ref={rootRef} className={cls("fc-page", "fc-page--fill", styles.root)}>
			<output className={styles.srOnly}>{statusText}</output>
			{pageKey === "detail" && selectedRecord ? (
				<FlashcardHeader
					left={
						<FlashcardButton
							variant="ghost"
							size="sm"
							icon={ArrowLeft}
							onClick={() => runtime.closeHistoryDetail()}
						>
							{t.history.back}
						</FlashcardButton>
					}
					icon={History}
					title={t.history.detailTitle}
					badge={formatLocalDateTime(selectedRecord.createdAt)}
					right={
						<div className={styles.headerRight}>
							<FlashcardButton
								preset="icon"
								icon={ExternalLink}
								onClick={onOpenLogFile}
								title={t.openLogFile}
								aria-label={t.openLogFile}
							/>
							<FlashcardButton
								preset="icon"
								icon={Trash2}
								disabled={Boolean(snapshot.history.deletingRecordId)}
								onClick={() => setPendingDeleteId(selectedRecord.id)}
								title={t.history.deleteRecord}
								aria-label={t.history.deleteRecord}
							/>
						</div>
					}
				/>
			) : pageKey === "result" ? (
				<FlashcardHeader
					left={
						<FlashcardButton
							variant="ghost"
							size="sm"
							icon={ArrowLeft}
							disabled={snapshot.saveState === "saving"}
							onClick={leaveResult}
						>
							{t.history.back}
						</FlashcardButton>
					}
					icon={PenLine}
					title={t.result.pageTitle}
					right={<div className={styles.headerRight}>{renderUtilityButtons()}</div>}
				/>
			) : (
				<FlashcardHeader
					icon={PenLine}
					title={t.title}
					right={<div className={styles.headerRight}>{renderUtilityButtons()}</div>}
				/>
			)}

			{pageKey === "detail" && selectedRecord && (
				<div
					key="detail"
					className={cls(
						"fc-page__body",
						styles.body,
						direction && styles.pageTransition,
					)}
					data-direction={direction ?? undefined}
				>
					<PracticeRecordReview record={selectedRecord} strings={t} />
				</div>
			)}

			{pageKey === "answering" && snapshot.activeSet && (
				<div
					key="answering"
					className={cls(
						"fc-page__body",
						styles.answerBody,
						direction && styles.pageTransition,
					)}
					data-direction={direction ?? undefined}
				>
					<PracticeAnsweringPanel
						set={snapshot.activeSet}
						answers={snapshot.answers}
						answeredCount={snapshot.answeredCount}
						hideTargetWords={snapshot.config.hideTargetWords}
						phase={snapshot.phase}
						error={snapshot.practiceError}
						strings={t}
						formatFailure={formatFailure}
						onChangeAnswer={(id, text) => runtime.setAnswer(id, text)}
						onToggleHideTargetWords={(hideTargetWords) =>
							runtime.updateConfig({ hideTargetWords })
						}
						onSubmit={() => void runtime.submitForGrading()}
						onCancelGrade={() => runtime.cancelRequest()}
						onRequestAbandon={handleRequestAbandon}
						onOpenAiSettings={onOpenAiSettings}
					/>
				</div>
			)}

			{pageKey === "result" && snapshot.result && (
				<div
					key="result"
					className={cls(
						"fc-page__body",
						styles.body,
						direction && styles.pageTransition,
					)}
					data-direction={direction ?? undefined}
				>
					<PracticeResultPanel
						record={snapshot.result}
						logFilePath={snapshot.history.path}
						saveState={snapshot.saveState}
						saveError={snapshot.saveError}
						strings={t}
						formatFailure={formatFailure}
						onRetrySave={() => void runtime.retrySave()}
						onAnotherRound={leaveResult}
						onOpenLogFile={onOpenLogFile}
						onOpenSettings={onOpenSettings}
					/>
				</div>
			)}

			{pageKey === "workspace" && (
				<div
					key="workspace"
					className={cls(
						"fc-page__content",
						styles.workspaceSplit,
						direction && styles.pageTransition,
					)}
					data-direction={direction ?? undefined}
				>
					<div className={styles.practicePane}>
						<PracticeSetupPanel
							config={snapshot.config}
							phase={snapshot.phase}
							error={snapshot.practiceError}
							strings={t}
							formatFailure={formatFailure}
							onUpdateConfig={(patch) => runtime.updateConfig(patch)}
							onGenerate={() => void runtime.generate()}
							onCancel={() => runtime.cancelRequest()}
							onOpenAiSettings={onOpenAiSettings}
						/>
					</div>
					<div className={styles.historyPane}>
						<HistoryPanel
							history={snapshot.history}
							strings={t}
							formatFailure={formatFailure}
							onRefresh={() => void runtime.refreshHistory()}
							onOpenLogFile={onOpenLogFile}
							onChangeFilter={(filter) => runtime.setHistoryFilter(filter)}
							onSelectRecord={(id) => {
								returnRecordId.current = id;
								runtime.openHistoryDetail(id);
							}}
						/>
					</div>
				</div>
			)}

			{confirmDiscardOpen && (
				<ConfirmDialog
					kicker={t.result.pageTitle}
					title={t.result.discardTitle}
					message={t.result.discardMessage}
					confirmText={t.result.discardAction}
					cancelText={t.result.stay}
					tone="danger"
					onCancel={() => setConfirmDiscardOpen(false)}
					onConfirm={() => {
						setConfirmDiscardOpen(false);
						runtime.startAnotherRound({ discardUnsaved: true });
					}}
				/>
			)}

			{confirmAbandonOpen && (
				<ConfirmDialog
					kicker={t.answering.abandonConfirmKicker}
					title={t.answering.abandonConfirmTitle}
					message={t.answering.abandonConfirmMessage}
					confirmText={t.answering.abandonConfirmAction}
					cancelText={t.answering.cancel}
					tone="danger"
					onConfirm={() => {
						setConfirmAbandonOpen(false);
						runtime.abandonPractice();
					}}
					onCancel={() => setConfirmAbandonOpen(false)}
				/>
			)}

			{pendingDeleteId && (
				<ConfirmDialog
					kicker={t.history.deleteConfirmKicker}
					title={t.history.deleteConfirmTitle}
					message={t.history.deleteConfirmMessage}
					confirmText={t.history.deleteConfirmAction}
					cancelText={t.history.cancel}
					tone="danger"
					onConfirm={() => {
						const targetId = pendingDeleteId;
						setPendingDeleteId(null);
						void runtime.deleteHistoryRecord(targetId);
					}}
					onCancel={() => setPendingDeleteId(null)}
				/>
			)}
		</div>
	);
};
