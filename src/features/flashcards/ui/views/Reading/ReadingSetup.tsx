import { useCallback, useId, useMemo, useState, useSyncExternalStore } from "react";
import {
	ArrowRight,
	BookOpenText,
	ChevronRight,
	Layers,
	ListFilter,
	Plus,
	RefreshCw,
	Settings,
	TriangleAlert,
} from "lucide-react";
import { FlashcardButton as Button } from "../../../../../core/ui/primitives/Button";
import { FlashcardSelect } from "../../../../../core/ui/primitives/Select";
import type { DeckHome } from "../../../domain/decks/deckHome";
import {
	deckEligibleCounts,
	deckWordDiagnostics,
	deckWords,
	group,
} from "../../../domain/reading/group";
import { levels, topics, type Level, type Topic } from "../../../domain/reading/preferences";

import type { ReadingWord } from "../../../domain/reading/words";
import type { ReadingStrings } from "../../../strings/reading";
import type { ReadingHost } from "./ReadingEntry";
import { WordPicker } from "./WordPicker";
import styles from "./Reading.module.scss";

export interface ReadingDraft {
	deck: string;
	choices: ReadingWord[];
	selected: ReadingWord[];
	level: Level;
	topic: Topic | "";
}
interface Props {
	source: "manual" | "daily" | "study";
	draft: ReadingDraft;
	fallback: boolean;
	home: DeckHome;
	host: ReadingHost;
	busy: boolean;
	engineName: string | null;
	hasEngineChecker: boolean;
	initialFocusProps?: Record<string, unknown>;
	onClose: () => void;
	onChange: (patch: Partial<ReadingDraft>) => void;
	t: ReadingStrings;
}

export function ReadingSetup({
	source,
	draft,
	fallback,
	home,
	host,
	busy,
	engineName,
	hasEngineChecker,
	initialFocusProps,
	onClose,
	onChange,
	t,
}: Props) {
	const { deck, choices, selected, level, topic } = draft;
	const daily = source === "daily";
	const legendId = useId();
	const subscribeHome = useCallback((listener: () => void) => home.subscribe(listener), [home]);
	const readHome = useCallback(() => home.getSnapshot(), [home]);
	const homeSnapshot = useSyncExternalStore(subscribeHome, readHome, readHome);
	const snapshotDecks = homeSnapshot.decks;

	const allDiagnostics = deckWordDiagnostics(home, "", daily);
	const currentDiagnostics = deck ? deckWordDiagnostics(home, deck, daily) : allDiagnostics;
	const eligibleCounts = daily ? deckEligibleCounts(home, true) : {};

	const noDecks = allDiagnostics.deckCount === 0;
	const allEmpty = daily && allDiagnostics.eligibleWords === 0;
	const currentEmpty = choices.length === 0;
	const distinctWords = useMemo(
		() => group(selected, source === "manual").words,
		[selected, source],
	);
	const distinctCount = distinctWords.length;

	// Pick best target decks for actionable empty-state buttons.
	const targetWordListDeckId = deck || snapshotDecks[0]?.id || "";
	const targetStudyDeckId =
		deck || snapshotDecks.find((d) => d.stats.newCards > 0)?.id || snapshotDecks[0]?.id || "";

	const [switchedNotice, setSwitchedNotice] = useState("");
	const emptyReason = noDecks
		? t.emptyNoDecks
		: daily && currentDiagnostics.newCards > 0
			? t.emptyUnstudied(currentDiagnostics.newCards)
			: currentDiagnostics.totalCards > 0
				? t.emptyFiltered(currentDiagnostics.totalCards)
				: daily
					? t.empty
					: t.none;

	const firstActionFocus = daily && currentEmpty ? initialFocusProps : undefined;
	const firstSelectFocus = !currentEmpty ? initialFocusProps : undefined;
	const emptyNonDailyFocus = !daily && currentEmpty ? initialFocusProps : undefined;
	const showShuffle = daily && currentDiagnostics.eligibleWords > 30;

	return (
		<div className={styles.stack}>
			{daily && (
				<div
					className={`${styles.previewCard} ${currentEmpty ? styles.previewCardEmpty : ""}`}
				>
					<div
						className={`${styles.previewStack} ${currentEmpty ? styles.previewStackEmpty : ""}`}
						aria-hidden="true"
					>
						<div className={styles.previewFace}>
							<span className={styles.previewNumber}>{distinctCount}</span>
							<span className={styles.previewUnit}>{t.targets}</span>
						</div>
					</div>
					<div className={styles.previewMeta}>
						<div className={styles.previewHeadline}>
							{currentEmpty ? t.emptyTitle : t.readyLabel}
						</div>
						<p className={styles.previewSummary}>
							{currentEmpty
								? emptyReason
								: t.dailySummary(selected.length, distinctCount)}
						</p>
						{!currentEmpty && distinctCount > 0 && distinctCount <= 6 && (
							<div className={styles.previewChips}>
								{distinctWords.map((w) => (
									<span key={w.id} className={styles.wordChip}>
										{w.word}
									</span>
								))}
							</div>
						)}
						{currentEmpty && (
							<div className={styles.emptyActions}>
								{noDecks ? (
									host.onCreateDeck && (
										<Button
											variant="primary"
											size="sm"
											icon={Plus}
											onClick={() => {
												onClose();
												host.onCreateDeck?.();
											}}
											{...firstActionFocus}
										>
											{t.createDeck}
										</Button>
									)
								) : (
									<>
										{host.onOpenWordList && targetWordListDeckId && (
											<Button
												variant="primary"
												size="sm"
												icon={ListFilter}
												onClick={() => {
													onClose();
													host.onOpenWordList?.(targetWordListDeckId);
												}}
												{...firstActionFocus}
											>
												{t.openWordList}
											</Button>
										)}
										{host.onOpenStudy && targetStudyDeckId && (
											<Button
												variant="secondary"
												size="sm"
												icon={ArrowRight}
												onClick={() => {
													onClose();
													host.onOpenStudy?.(targetStudyDeckId);
												}}
											>
												{t.goStudy}
											</Button>
										)}
									</>
								)}
							</div>
						)}
					</div>
				</div>
			)}

			<div className={styles.filters}>
				{daily && (
					<label>
						<span>{t.deck}</span>
						<FlashcardSelect
							disabled={busy || noDecks}
							value={deck}
							onChange={(e) => {
								const nextDeck = e.target.value;
								const nextChoices = deckWords(home, nextDeck, true);
								const name =
									snapshotDecks.find((d) => d.id === nextDeck)?.name ?? t.all;
								setSwitchedNotice(`${name} · ${nextChoices.length} ${t.targets}`);
								onChange({
									deck: nextDeck,
									choices: nextChoices,
									selected: nextChoices,
								});
							}}
							{...(daily ? firstSelectFocus : undefined)}
						>
							<option value="">
								{t.all}
								{allDiagnostics.eligibleWords > 0
									? ` (${allDiagnostics.eligibleWords})`
									: ` (${t.noEligibleShort})`}
							</option>
							{snapshotDecks.map((d) => {
								const count = eligibleCounts[d.id] ?? 0;
								return (
									<option key={d.id} value={d.id}>
										{d.name} ({count > 0 ? count : t.noEligibleShort})
									</option>
								);
							})}
						</FlashcardSelect>
					</label>
				)}
				<label>
					<span>{t.level}</span>
					<FlashcardSelect
						disabled={busy || allEmpty}
						value={level}
						onChange={(e) => {
							onChange({ level: e.target.value as Level });
						}}
						{...(!daily ? firstSelectFocus : undefined)}
					>
						{levels.map((l, i) => (
							<option key={l} value={l}>
								{l} · {t.levelNames[i]}
							</option>
						))}
					</FlashcardSelect>
				</label>
				<label>
					<span>{t.topic}</span>
					<FlashcardSelect
						disabled={busy || allEmpty}
						value={topic}
						onChange={(e) => {
							onChange({ topic: e.target.value as Topic | "" });
						}}
					>
						<option value="">{t.rotate}</option>
						{topics.map((v, i) => (
							<option key={v} value={v}>
								{t.topics[i]}
							</option>
						))}
					</FlashcardSelect>
				</label>
			</div>

			{daily && <output className={styles.visuallyHidden}>{switchedNotice}</output>}

			{!daily && (
				<div className={styles.hintRow}>
					<BookOpenText size={14} aria-hidden="true" />
					<span>{t.hint}</span>
				</div>
			)}
			{fallback && (
				<div className={styles.noticeLine}>
					<Layers size={14} aria-hidden="true" />
					<span>{t.fallback}</span>
				</div>
			)}

			{!daily && currentEmpty ? (
				<div className={styles.emptyCard} tabIndex={-1} {...emptyNonDailyFocus}>
					<p className={styles.previewSummary}>{emptyReason}</p>
				</div>
			) : choices.length > 0 ? (
				<details className={styles.disclosureBox} open={source === "manual" || undefined}>
					<summary className={styles.disclosureSummary}>
						<ChevronRight size={14} className={styles.chevron} aria-hidden="true" />
						<span>
							{daily
								? t.candidates(selected.length)
								: `${t.choose} · ${t.selected} ${selected.length} / ${choices.length}`}
						</span>
					</summary>
					{showShuffle && (
						<div className={styles.candidateHeader}>
							<Button
								size="sm"
								variant="ghost"
								icon={RefreshCw}
								disabled={busy}
								onClick={() => {
									const nextChoices = deckWords(home, deck, true);
									setSwitchedNotice(
										`${t.shuffle} · ${nextChoices.length} ${t.targets}`,
									);
									onChange({ choices: nextChoices, selected: nextChoices });
								}}
							>
								{t.shuffle}
							</Button>
						</div>
					)}
					<fieldset className={styles.field} disabled={busy} aria-labelledby={legendId}>
						<legend id={legendId} className={styles.visuallyHidden}>
							{t.candidateLegend}
						</legend>
						<WordPicker
							key={`${deck}:${choices.length}`}
							words={choices}
							selected={selected}
							onChange={(nextSelected) => {
								setSwitchedNotice("");
								onChange({ selected: nextSelected });
							}}
							t={t}
						/>
					</fieldset>
				</details>
			) : null}

			{!daily && selected.length > 0 && selected.length < 5 && (
				<span className={styles.statusNote}>{t.fewer}</span>
			)}
			{!daily && selected.length > 10 && <span className={styles.statusNote}>{t.many}</span>}

			{daily ? (
				<div className={styles.disclosure}>
					{hasEngineChecker && !engineName && (
						<div className={styles.engineWarning}>
							<TriangleAlert size={13} aria-hidden="true" />
							<span>{t.aiMissing}</span>
							<Button
								variant="ghost"
								size="sm"
								icon={Settings}
								onClick={host.openSettings}
							>
								{t.settings}
							</Button>
						</div>
					)}
					<small>{engineName ? t.sendsWithEngine(engineName) : t.sends}</small>
					<details className={styles.disclosureBox}>
						<summary className={styles.disclosureSummary}>
							<ChevronRight size={14} className={styles.chevron} aria-hidden="true" />
							<span>{t.checkDetails}</span>
						</summary>
						<small className={styles.disclosureBody}>{t.checkInfo}</small>
					</details>
				</div>
			) : (
				<small>{engineName ? t.sendsWithEngine(engineName) : t.privacy}</small>
			)}
		</div>
	);
}
