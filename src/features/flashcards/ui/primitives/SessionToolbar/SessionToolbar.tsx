import React from "react";
import { Pencil, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button";
import { FlashcardMenu, type FlashcardMenuItem } from "../../../../../core/ui/primitives/Menu";
import { SessionTimer } from "../../../../../core/ui/primitives/SessionTimer";
import type { CardPresentationSnapshot } from "../../answerPresentationTransition";
import { useFlashcardI18n } from "../../../strings/context";

/** Shared toolbar control for the study/practice auto-pronunciation toggle. */
export function autoPronunciationControl(
	cardPresentation: CardPresentationSnapshot,
	onToggle: () => void,
	enableTitle: string,
	disableTitle: string,
) {
	return cardPresentation.pronunciationEnabled
		? {
				enabled: cardPresentation.autoPronunciationEnabled,
				onToggle,
				enableTitle,
				disableTitle,
			}
		: undefined;
}

interface SessionToolbarProps {
	mode: string;
	deckName: string;
	progress: string;
	progressTitle?: string;
	progressPercent: number;
	repeatBadge?: string;
	startTime?: number;
	showTimer?: boolean;
	busy?: boolean;
	metrics?: React.ReactNode;
	extraActions?: React.ReactNode;
	extraMenuItems?: FlashcardMenuItem[];
	onEdit?: () => void;
	onDelete?: () => void;
	onClose: () => void;
	editTitle?: string;
	deleteTitle?: string;
	closeTitle: string;
	autoPronunciation?: {
		enabled: boolean;
		onToggle: () => void;
		enableTitle: string;
		disableTitle: string;
	};
	pronunciationHint?: {
		label: string;
		title: string;
		onClick: () => void;
	};
}

export function SessionToolbar({
	mode,
	deckName,
	progress,
	progressTitle,
	progressPercent,
	repeatBadge,
	startTime,
	showTimer = false,
	busy = false,
	metrics,
	extraActions,
	extraMenuItems,
	onEdit,
	onDelete,
	onClose,
	editTitle,
	deleteTitle,
	closeTitle,
	autoPronunciation,
	pronunciationHint,
}: SessionToolbarProps) {
	const { t } = useFlashcardI18n();
	const normalizedProgress = Number.isFinite(progressPercent)
		? Math.min(Math.max(progressPercent, 0), 100)
		: 0;
	const visualProgress = normalizedProgress > 0 ? Math.max(normalizedProgress, 0.5) : 0;
	const autoLabel = autoPronunciation?.enabled
		? t("pronunciation.autoShort")
		: t("pronunciation.autoOffShort");
	const autoTitle = autoPronunciation?.enabled
		? autoPronunciation.disableTitle
		: autoPronunciation?.enableTitle;
	const autoAccessibleLabel = autoTitle ? `${autoLabel} (${autoTitle})` : autoLabel;
	const items: FlashcardMenuItem[] = [];
	if (onEdit)
		items.push({
			key: "edit",
			label: editTitle || t("cardEditor.editCurrentTitle"),
			icon: Pencil,
			onSelect: onEdit,
			disabled: busy,
		});
	if (extraMenuItems?.length) {
		items.push(...extraMenuItems);
	}
	if (onDelete)
		items.push({
			key: "delete",
			label: deleteTitle || t("cardEditor.deleteCurrentTitle"),
			icon: Trash2,
			onSelect: onDelete,
			danger: true,
			separatorBefore: true,
			disabled: busy,
		});
	return (
		<div className="flashcard-session-shell">
			<header className="flashcard-session-header">
				<FlashcardButton
					preset="icon"
					icon={X}
					onClick={onClose}
					disabled={busy}
					className="flashcard-session-close"
					title={closeTitle}
					aria-label={closeTitle}
				/>
				<div className="flashcard-session-identity">
					<span className="flashcard-session-mode">{mode}</span>
					<h1 className="flashcard-deck-title" title={deckName}>
						{deckName}
					</h1>
				</div>
				<div className="flashcard-session-header-tools">
					<div className="flashcard-session-progress" title={progressTitle}>
						<span className="flashcard-session-progress-text">{progress}</span>
						{repeatBadge && (
							<span className="flashcard-session-repeat-badge">{repeatBadge}</span>
						)}
					</div>
					{showTimer && startTime != null && (
						<SessionTimer startTime={startTime} className="flashcard-session-timer" />
					)}
					{(autoPronunciation ||
						pronunciationHint ||
						extraActions ||
						items.length > 0) && (
						<div className="flashcard-session-actions">
							{autoPronunciation ? (
								<FlashcardButton
									variant="ghost"
									size="sm"
									icon={autoPronunciation.enabled ? Volume2 : VolumeX}
									iconSize={15}
									onClick={(event) => {
										if (event.detail > 0) {
											event.currentTarget
												.closest<HTMLElement>(".flashcard-study")
												?.focus({ preventScroll: true });
										}
										autoPronunciation.onToggle();
									}}
									disabled={busy}
									className="flashcard-session-auto-pronunciation"
									title={autoAccessibleLabel}
									aria-label={autoAccessibleLabel}
									aria-pressed={autoPronunciation.enabled}
									active={autoPronunciation.enabled}
								>
									<span className="flashcard-session-auto-label">
										{autoLabel}
									</span>
								</FlashcardButton>
							) : pronunciationHint ? (
								<FlashcardButton
									variant="ghost"
									size="sm"
									icon={Volume2}
									iconSize={15}
									onClick={pronunciationHint.onClick}
									disabled={busy}
									className="flashcard-session-pronunciation-hint"
									title={pronunciationHint.title}
									aria-label={pronunciationHint.title}
								>
									<span className="flashcard-session-auto-label">
										{pronunciationHint.label}
									</span>
								</FlashcardButton>
							) : null}
							{extraActions}
							{items.length > 0 && (
								<FlashcardMenu
									items={items}
									triggerTitle={t("cardEditor.showActions")}
									ariaLabel={t("cardEditor.showActions")}
									triggerSize="sm"
									triggerClassName="flashcard-session-actions-toggle"
									menuClassName="flashcard-session-actions-menu"
									align="end"
									presentation="floating"
									disabled={busy}
								/>
							)}
						</div>
					)}
				</div>
			</header>
			{metrics && <div className="flashcard-session-metrics">{metrics}</div>}
			<div className="flashcard-session-progress-rail">
				<progress
					className="flashcard-session-progress-native"
					aria-label={t("study.progress")}
					aria-valuetext={repeatBadge ? `${progress} (${repeatBadge})` : progress}
					max={100}
					value={Math.round(normalizedProgress)}
				/>
				<div className="flashcard-session-progress-track" aria-hidden="true">
					<div
						className="flashcard-session-progress-fill"
						style={{ transform: `scaleX(${visualProgress / 100})` }}
					/>
				</div>
			</div>
		</div>
	);
}
