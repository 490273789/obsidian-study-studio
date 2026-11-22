import React, { useCallback, useState, useSyncExternalStore } from "react";
import { ExternalLink, History, PenLine, Settings } from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import type { Language } from "../../../core/shared/types";
import { FlashcardButton } from "../../../core/ui/primitives/Button";
import { ConfirmDialog } from "../../../core/ui/primitives/ConfirmDialog";
import { FlashcardHeader } from "../../../core/ui/primitives/Header";
import type { SentencePracticeRuntime } from "../domain/runtime";
import type { SentencePracticeFailure } from "../domain/types";
import {
	formatSentencePracticeFailure,
	sentencePracticeStrings,
} from "../strings/sentencePractice";
import { HistoryPanel } from "./HistoryPanel";
import { PracticeAnsweringPanel } from "./PracticeAnsweringPanel";
import { PracticeResultPanel } from "./PracticeResultPanel";
import { PracticeSetupPanel } from "./PracticeSetupPanel";
import styles from "./SentencePractice.module.scss";

export interface SentencePracticeViewProps {
	readonly runtime: SentencePracticeRuntime;
	readonly language: Language;
	readonly onOpenLogFile: () => void;
	readonly onOpenSettings: () => void;
	readonly onOpenAiSettings: () => void;
}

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
	const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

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

	return (
		<div className={cls("fc-page", "fc-page--fill", styles.root)}>
			<FlashcardHeader
				icon={PenLine}
				title={t.title}
				right={
					<div className={styles.headerRight}>
						<div className={styles.navTabs} role="tablist" aria-label={t.title}>
							<button
								type="button"
								role="tab"
								aria-selected={snapshot.tab === "practice"}
								className={styles.navTab}
								data-active={snapshot.tab === "practice"}
								onClick={() => runtime.setTab("practice")}
							>
								<PenLine size={14} aria-hidden="true" />
								<span>{t.tabs.practice}</span>
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={snapshot.tab === "history"}
								className={styles.navTab}
								data-active={snapshot.tab === "history"}
								onClick={() => runtime.setTab("history")}
							>
								<History size={14} aria-hidden="true" />
								<span>{t.tabs.history}</span>
								{snapshot.history.status === "ready" &&
									snapshot.history.records.length > 0 && (
										<span className={styles.countBadge}>
											{snapshot.history.records.length}
										</span>
									)}
							</button>
						</div>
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
					</div>
				}
			/>

			<div className={cls("fc-page__body", styles.body)}>
				{snapshot.tab === "practice" &&
					(snapshot.phase === "setup" || snapshot.phase === "generating") && (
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
					)}

				{snapshot.tab === "practice" &&
					(snapshot.phase === "answering" || snapshot.phase === "grading") &&
					snapshot.activeSet && (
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
					)}

				{snapshot.tab === "practice" && snapshot.phase === "result" && snapshot.result && (
					<PracticeResultPanel
						record={snapshot.result}
						logFilePath={snapshot.history.path}
						saveState={snapshot.saveState}
						saveError={snapshot.saveError}
						strings={t}
						formatFailure={formatFailure}
						onRetrySave={() => void runtime.retrySave()}
						onAnotherRound={() => runtime.startAnotherRound()}
						onOpenLogFile={onOpenLogFile}
						onOpenSettings={onOpenSettings}
					/>
				)}

				{snapshot.tab === "history" && (
					<HistoryPanel
						history={snapshot.history}
						strings={t}
						formatFailure={formatFailure}
						onRefresh={() => void runtime.refreshHistory()}
						onOpenLogFile={onOpenLogFile}
						onChangeFilter={(filter) => runtime.setHistoryFilter(filter)}
						onToggleExpand={(id) => runtime.toggleExpandedRecord(id)}
						onRequestDelete={(id) => setPendingDeleteId(id)}
					/>
				)}
			</div>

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
