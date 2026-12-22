import type { AiService } from "../../../../core/ai";
import { ReadingError, type Article, type Target } from "./article";
import { generateReading, type ReadingPhase, type ReadingRequest } from "./reading";
import type { ReadingWord } from "./words";
import { group } from "./group";
import { levels, nextTopic, type Level, type ReadingPreferences, type Topic } from "./preferences";

interface Plan {
	request: ReadingRequest;
	pool: ReadingWord[];
	rewrite?: boolean;
}

interface ReadingSnapshot {
	page?: {
		article: Article;
		rest: ReadingWord[];
		marked: Target[];
		done: boolean;
		sequence: number;
	};
	busy: boolean;
	phase?: ReadingPhase;
	proposal?: Plan;
	retry?: Plan;
	error?: unknown;
	setup: boolean;
}

// One ephemeral session per open reader. Only successful replacements advance coverage.
export class ReadingSession {
	private snapshot: ReadingSnapshot = { busy: false, setup: true };
	private readonly covered = new Set<string>();
	private controller: AbortController | null = null;
	private listeners = new Set<() => void>();
	constructor(
		private ai: Pick<AiService, "generate">,
		private remember: (prefs: ReadingPreferences) => void,
	) {}
	getSnapshot = () => this.snapshot;
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};
	private publish(patch: Partial<ReadingSnapshot>) {
		this.snapshot = {
			page: this.snapshot.page,
			setup: this.snapshot.setup,
			busy: false,
			...patch,
		};
		for (const listener of this.listeners) listener();
	}
	cancel = () => {
		this.controller?.abort();
		this.controller = null;
		this.publish({});
	};
	reset = (setup = this.snapshot.setup) => {
		if (!this.controller) this.publish({ setup });
	};
	available(words: ReadingWord[]) {
		return this.snapshot.page?.rest.length ? this.uncovered(words) : words;
	}
	private uncovered(words: readonly ReadingWord[]) {
		return words.filter((word) => !this.covered.has(word.id));
	}
	generate(words: ReadingWord[], level: Level, topic: Topic, manual: boolean, confirmed = false) {
		const pool = this.available(words);
		if (!pool.length || this.controller) return;
		const batch = group(pool, manual);
		const plan = { pool, request: { ...batch, level, topic } };
		if (
			(!confirmed && batch.words.length < 5) ||
			(manual && batch.words.length < pool.length && batch.exact)
		) {
			this.publish({ proposal: plan });
			return;
		}
		return this.run(plan);
	}
	toggle(target: Target) {
		const { page } = this.snapshot;
		if (!page || !page.article.targets.includes(target)) return;
		const marked = page.marked.includes(target)
			? page.marked.filter((item) => item !== target)
			: [...page.marked, target];
		this.publish({ ...this.snapshot, page: { ...page, marked } });
	}
	finish() {
		const { page } = this.snapshot;
		if (page) this.publish({ ...this.snapshot, page: { ...page, done: true } });
	}
	rewrite(easier: boolean) {
		const page = this.snapshot.page;
		if (!page) return;
		const { article, rest } = page;
		return this.run({
			rewrite: true,
			pool: rest,
			request: {
				words: article.targets.map((t) => t.card),
				exact: true,
				previousTitle: article.title,
				level: easier ? (levels[levels.indexOf(article.level) - 1] ?? "A1") : article.level,
				topic: easier ? article.topic : nextTopic(article.topic),
			},
		});
	}
	async run(plan: Plan) {
		if (this.controller) return;
		const operation = new AbortController();
		this.controller = operation;
		this.publish({ busy: true, phase: "writing" });
		try {
			const article = await generateReading(
				this.ai,
				plan.request,
				operation.signal,
				(phase) => {
					if (this.controller === operation) this.publish({ busy: true, phase });
				},
			);
			if (this.controller !== operation) return;
			if (!plan.rewrite && this.snapshot.page?.rest.length === 0) this.covered.clear();
			for (const target of article.targets) this.covered.add(target.card.id);
			const rest = this.uncovered(plan.pool);
			this.publish({
				setup: false,
				page: {
					article,
					rest,
					marked: [],
					done: false,
					sequence: (this.snapshot.page?.sequence ?? 0) + 1,
				},
			});
			this.remember(
				plan.rewrite
					? { topic: article.topic }
					: { level: article.level, topic: article.topic },
			);
		} catch (error) {
			if (this.controller !== operation) return;
			if (error instanceof ReadingError && error.split && !plan.rewrite) {
				this.publish({
					proposal: {
						...plan,
						request: { ...plan.request, words: error.split, exact: true },
					},
				});
			} else this.publish({ error, retry: plan });
		} finally {
			if (this.controller === operation) this.controller = null;
		}
	}
}
