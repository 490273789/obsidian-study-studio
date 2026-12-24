import type { StudyHistoryEntry } from "../../../../core/shared/types";
export interface PendingStudyHistoryEntry {
	readonly deckId: string;
	readonly deckName: string;
	readonly mode: StudyHistoryEntry["mode"];
	readonly cardCount: number;
	readonly duration: number;
	readonly occurredAt: number;
}

export const MAX_STUDY_HISTORY_DAYS = 20;

const LOCAL_DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidLocalDateKey(value: string): boolean {
	const match = LOCAL_DATE_KEY_RE.exec(value);
	if (!match) return false;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
	const candidate = new Date(Date.UTC(year, month - 1, day));
	return (
		candidate.getUTCFullYear() === year &&
		candidate.getUTCMonth() === month - 1 &&
		candidate.getUTCDate() === day
	);
}

function normalizeNonNegative(value: number): number {
	return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Format a Date into local calendar key "YYYY-MM-DD".
 */
export function formatLocalDateKey(date: Date): string {
	return [
		date.getFullYear(),
		String(date.getMonth() + 1).padStart(2, "0"),
		String(date.getDate()).padStart(2, "0"),
	].join("-");
}

/**
 * Prune history to at most `maxDays` distinct calendar days (keeping the latest days).
 * Returns a new array without mutating the input.
 */
export function pruneStudyHistory(
	history: readonly StudyHistoryEntry[],
	maxDays = MAX_STUDY_HISTORY_DAYS,
): StudyHistoryEntry[] {
	const days = [...new Set(history.map((entry) => entry.date))].sort().reverse();
	if (days.length <= maxDays) {
		return [...history];
	}
	const keep = new Set(days.slice(0, maxDays));
	return history.filter((entry) => keep.has(entry.date));
}

type AppendableStudyHistoryEntry =
	| PendingStudyHistoryEntry
	| StudyHistoryEntry
	| {
			deckId: string;
			deckName: string;
			mode: StudyHistoryEntry["mode"];
			cardCount: number;
			duration: number;
			date?: string;
			timestamp?: number;
	  };

/**
 * Appends new history entries (auto-stamping date and timestamp if missing)
 * and prunes the result to `maxDays`.
 */
export function appendStudyHistory(
	history: readonly StudyHistoryEntry[],
	newEntries: readonly AppendableStudyHistoryEntry[],
	now: Date = new Date(),
	maxDays = MAX_STUDY_HISTORY_DAYS,
): StudyHistoryEntry[] {
	if (newEntries.length === 0) {
		return [...history];
	}
	const dateStr = formatLocalDateKey(now);
	const nowMs = now.getTime();

	const nextHistory = [...history];
	for (const entry of newEntries) {
		const entryRecord = entry as {
			date?: string;
			timestamp?: number;
			occurredAt?: number;
		};
		const occurredAt = Number.isFinite(entryRecord.occurredAt)
			? entryRecord.occurredAt
			: undefined;
		nextHistory.push({
			deckId: entry.deckId,
			deckName: entry.deckName,
			mode: entry.mode,
			cardCount: entry.cardCount,
			duration: entry.duration,
			date:
				entryRecord.date ??
				(occurredAt === undefined ? dateStr : formatLocalDateKey(new Date(occurredAt))),
			timestamp: entryRecord.timestamp ?? occurredAt ?? nowMs,
		});
	}
	return pruneStudyHistory(nextHistory, maxDays);
}

type StudyHistoryRelativeDay = "today" | "yesterday" | null;

interface StudyHistoryDaySummary {
	readonly date: string;
	readonly month: string;
	readonly day: string;
	readonly relativeDay: StudyHistoryRelativeDay;
	readonly entries: ReadonlyArray<StudyHistoryEntry>;
	readonly totalDuration: number;
	readonly totalCards: number;
}

interface StudyHistorySummary {
	readonly dayGroups: ReadonlyArray<StudyHistoryDaySummary>;
	readonly totals: {
		readonly duration: number;
		readonly cards: number;
	};
}

/**
 * Aggregates study history into reverse-chronological day summaries with
 * within-day entries ordered chronologically and structured relative-day tags.
 */
export function summarizeStudyHistory(
	history: ReadonlyArray<StudyHistoryEntry>,
	now: Date = new Date(),
): StudyHistorySummary {
	const todayStr = formatLocalDateKey(now);
	const yesterdayStr = formatLocalDateKey(
		new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1),
	);
	const map = new Map<string, StudyHistoryEntry[]>();
	let totalDurationAll = 0;
	let totalCardsAll = 0;

	for (const entry of history) {
		if (!isValidLocalDateKey(entry.date)) continue;
		const entries = map.get(entry.date) ?? [];
		entries.push(entry);
		map.set(entry.date, entries);
		totalDurationAll += normalizeNonNegative(entry.duration);
		totalCardsAll += normalizeNonNegative(entry.cardCount);
	}

	const dayGroups: StudyHistoryDaySummary[] = Array.from(map.entries())
		.sort(([a], [b]) => b.localeCompare(a))
		.map(([date, entries]) => {
			const sortedEntries = [...entries].sort((a, b) => {
				const left = Number.isFinite(a.timestamp) ? a.timestamp : Number.POSITIVE_INFINITY;
				const right = Number.isFinite(b.timestamp) ? b.timestamp : Number.POSITIVE_INFINITY;
				return left - right;
			});
			const parts = date.split("-");
			const totalDuration = entries.reduce(
				(sum, entry) => sum + normalizeNonNegative(entry.duration),
				0,
			);
			const totalCards = entries.reduce(
				(sum, entry) => sum + normalizeNonNegative(entry.cardCount),
				0,
			);
			const relativeDay: StudyHistoryRelativeDay =
				date === todayStr ? "today" : date === yesterdayStr ? "yesterday" : null;

			return {
				date,
				month: parts[1] ?? "",
				day: parts[2] ?? "",
				relativeDay,
				entries: sortedEntries,
				totalDuration,
				totalCards,
			};
		});

	return {
		dayGroups,
		totals: {
			duration: totalDurationAll,
			cards: totalCardsAll,
		},
	};
}

export interface StudyHistoryModeSummary {
	readonly mode: StudyHistoryEntry["mode"];
	readonly sessions: number;
	readonly cards: number;
	readonly duration: number;
}

const MODE_ORDER: readonly StudyHistoryEntry["mode"][] = [
	"study",
	"practice",
	"spelling",
	"challenge",
	"word-list",
];

/**
 * Aggregates study history entries by mode in display order, ignoring invalid dates
 * and clamping non-finite or negative counts/durations to zero.
 */
export function summarizeStudyModes(
	history: ReadonlyArray<StudyHistoryEntry>,
): ReadonlyArray<StudyHistoryModeSummary> {
	const map = new Map<
		StudyHistoryEntry["mode"],
		{ sessions: number; cards: number; duration: number }
	>();
	for (const entry of history) {
		if (!isValidLocalDateKey(entry.date)) continue;
		const bucket = map.get(entry.mode) ?? { sessions: 0, cards: 0, duration: 0 };
		bucket.sessions += 1;
		bucket.cards += normalizeNonNegative(entry.cardCount);
		bucket.duration += normalizeNonNegative(entry.duration);
		map.set(entry.mode, bucket);
	}
	return MODE_ORDER.filter((mode) => map.has(mode)).map((mode) => ({
		mode,
		...map.get(mode)!,
	}));
}
