import { describe, expect, it } from "vite-plus/test";
import { equalLearningDocument, equalLearningValue } from "../learningDocumentHelpers";
import type { LearningStateDocument } from "../persistenceTypes";

function emptyLearning(journalSeq?: number): LearningStateDocument {
	return {
		cards: {},
		decks: {},
		studyHistory: [],
		spellingProgress: {},
		continuity: { sources: {}, issues: [], journal: null },
		...(journalSeq && journalSeq > 0 ? { journalSeq } : {}),
	};
}

describe("equalLearningValue", () => {
	it("compares primitive and null values", () => {
		expect(equalLearningValue(1, 1)).toBe(true);
		expect(equalLearningValue(1, 2)).toBe(false);
		expect(equalLearningValue("a", "a")).toBe(true);
		expect(equalLearningValue("a", "b")).toBe(false);
		expect(equalLearningValue(null, null)).toBe(true);
		expect(equalLearningValue(null, {})).toBe(false);
		expect(equalLearningValue(undefined, null)).toBe(false);
	});

	it("compares structured objects regardless of key insertion order", () => {
		const a = { first: 1, second: { nested: true, count: 5 } };
		const b = { second: { count: 5, nested: true }, first: 1 };
		expect(equalLearningValue(a, b)).toBe(true);

		const c = { first: 1, second: { count: 6, nested: true } };
		expect(equalLearningValue(a, c)).toBe(false);

		const d = { first: 1 };
		expect(equalLearningValue(a, d)).toBe(false);
	});

	it("compares arrays by order and element equality", () => {
		expect(equalLearningValue([1, 2, 3], [1, 2, 3])).toBe(true);
		expect(equalLearningValue([1, 2, 3], [1, 3, 2])).toBe(false);
		expect(equalLearningValue([1, 2], [1, 2, 3])).toBe(false);
		expect(equalLearningValue([{ a: 1 }], [{ a: 1 }])).toBe(true);
		expect(equalLearningValue([], {})).toBe(false);
	});
});

describe("equalLearningDocument", () => {
	it("returns true for same reference and undefined comparisons", () => {
		const doc = emptyLearning();
		expect(equalLearningDocument(doc, doc)).toBe(true);
		expect(equalLearningDocument(undefined, undefined)).toBe(true);
		expect(equalLearningDocument(doc, undefined)).toBe(false);
		expect(equalLearningDocument(undefined, doc)).toBe(false);
	});

	it("returns true for equivalent deep structures", () => {
		const a = emptyLearning();
		const b = emptyLearning();
		expect(equalLearningDocument(a, b)).toBe(true);
	});

	it("short-circuits early when scalar or metadata fields differ", () => {
		const base = emptyLearning();
		const diffJournalSeq = { ...base, journalSeq: 42 };
		expect(equalLearningDocument(base, diffJournalSeq)).toBe(false);

		const diffContinuity = {
			...base,
			continuity: {
				sources: { "a.md": { type: "current" as const } },
				issues: [],
				journal: null,
			},
		};
		expect(equalLearningDocument(base, diffContinuity)).toBe(false);

		const diffDecks = {
			...base,
			decks: { d1: { studyCount: 3, lastStudied: null } },
		};
		expect(equalLearningDocument(base, diffDecks)).toBe(false);
	});

	it("detects differences inside card states", () => {
		const base = emptyLearning();
		const a = {
			...base,
			cards: {
				c1: {
					fsrsCard: { reps: 1, stability: 2 } as any,
				},
			},
		};
		const b = {
			...base,
			cards: {
				c1: {
					fsrsCard: { reps: 1, stability: 3 } as any,
				},
			},
		};
		const c = {
			...base,
			cards: {
				c1: {
					fsrsCard: { reps: 1, stability: 2 } as any,
				},
			},
		};
		expect(equalLearningDocument(a, b)).toBe(false);
		expect(equalLearningDocument(a, c)).toBe(true);
	});
});
