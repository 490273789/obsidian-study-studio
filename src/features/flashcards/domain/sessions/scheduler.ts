import { fsrs, generatorParameters, Rating, Card, State, type Grade } from "ts-fsrs";
import { StudyRating, StudySettings } from "../../../../core/shared/types";

const DAY_MS = 24 * 60 * 60 * 1000;
const EFFORTLESS_DAYS = 36;
const WEAK_REVIEW_MAX_DAYS = 2;

/** Reading infers weakness from short FSRS intervals or learning/relearning states. */
export function isWeakSchedule(card: Card): boolean {
	return (
		card.state === State.Learning ||
		card.state === State.Relearning ||
		(card.state === State.Review &&
			card.scheduled_days > 0 &&
			card.scheduled_days <= WEAK_REVIEW_MAX_DAYS)
	);
}

/**
 * Study Scheduler backed by ts-fsrs (FSRS6) for ratings 1-4, while keeping
 * Again repeated inside the current session and rating 5 as a 36-day skip.
 */
export class FSRSScheduler {
	private f: ReturnType<typeof fsrs>;

	constructor(settings: Pick<StudySettings, "fsrsParameters">) {
		const params = generatorParameters({
			request_retention: settings.fsrsParameters.requestRetention,
			maximum_interval: settings.fsrsParameters.maximumInterval,
			enable_short_term: false,
		});
		this.f = fsrs(params);
	}

	/**
	 * Preview next interval in days for each rating button on the current card.
	 */
	previewIntervals(card: Card, now = new Date()): Readonly<Record<StudyRating, number>> {
		const normalized = this.normalizeSchedulableCard(card);
		const hard = this.f.next(normalized, now, Rating.Hard).card.scheduled_days;
		const good = this.f.next(normalized, now, Rating.Good).card.scheduled_days;
		const easy = this.f.next(normalized, now, Rating.Easy).card.scheduled_days;
		return {
			1: 0,
			2: hard,
			3: good,
			4: easy,
			5: EFFORTLESS_DAYS,
		};
	}

	/**
	 * Rate a card (1-4) and return the updated card state.
	 */
	rateCard(card: Card, rating: Rating): { card: Card; repeatInSession: boolean } {
		const now = new Date();
		const normalized = this.normalizeSchedulableCard(card);
		const studyRating = fromFSRSRating(rating);
		if (!studyRating) {
			return { card, repeatInSession: false };
		}
		const scheduled = this.f.next(normalized, now, toFSRSRating(studyRating)).card;
		if (studyRating === 1) {
			return {
				card: {
					...scheduled,
					due: now,
					scheduled_days: 0,
					state: normalized.state === State.New ? State.Learning : State.Relearning,
					last_review: now,
					learning_steps: 0,
				},
				repeatInSession: true,
			};
		}
		return {
			card: scheduled,
			repeatInSession: false,
		};
	}

	/**
	 * Rating 5 ("轻松") - schedules card 36 days later while keeping existing memory state.
	 */
	rateAsGarbage(card: Card): Card {
		const now = new Date();
		return this.scheduleFixedDays(this.normalizeSchedulableCard(card), EFFORTLESS_DAYS, now);
	}

	private scheduleFixedDays(card: Card, days: number, now: Date): Card {
		const dueDate = new Date(now.getTime() + days * DAY_MS);
		return {
			...card,
			due: dueDate,
			stability: card.stability || days,
			difficulty: card.difficulty === 0 ? this.initialMasteredDifficulty() : card.difficulty,
			scheduled_days: days,
			reps: card.reps + 1,
			lapses: card.lapses,
			state: State.Review,
			last_review: now,
			learning_steps: 0,
		};
	}

	private normalizeSchedulableCard(card: Card): Card {
		// Older custom mastered ratings set stability but left new-card difficulty at zero.
		return card.difficulty === 0 && card.stability > 0
			? { ...card, difficulty: this.initialMasteredDifficulty() }
			: card;
	}

	private initialMasteredDifficulty(): number {
		// Easy is the closest FSRS grade for initializing valid difficulty bounds.
		return this.f.model.step({ memoryState: null, rating: Rating.Easy, elapsedDays: 0 })
			.difficulty;
	}
}

function fromFSRSRating(rating: Rating): 1 | 2 | 3 | 4 | null {
	switch (rating) {
		case Rating.Again:
			return 1;
		case Rating.Hard:
			return 2;
		case Rating.Good:
			return 3;
		case Rating.Easy:
			return 4;
		default:
			return null;
	}
}

/**
 * Convert rating number to FSRS Rating enum
 */
export function toFSRSRating(rating: 1 | 2 | 3 | 4): Grade {
	switch (rating) {
		case 1:
			return Rating.Again;
		case 2:
			return Rating.Hard;
		case 3:
			return Rating.Good;
		case 4:
			return Rating.Easy;
	}
}
