import { deckEligibleCounts, deckWordDiagnostics, studyWords } from "../group";
import type { StudyResultSnapshot } from "../../sessions/sessionLifecycle";
import { FSRSScheduler, toFSRSRating } from "../../sessions/scheduler";
import { matchesForm } from "../inflection";
import { flashcardSettingsSlice } from "../../../settings/slice";
import { ReadingSession } from "../readingSession";
import { expect, it, vi } from "vite-plus/test";
import { createEmptyCard, State } from "ts-fsrs";
import { candidates, generateReading } from "../reading";
import type { ReadingWord } from "../words";

const word: ReadingWord = {
	id: "private-id",
	deckId: "private-file",
	word: "take off",
	meaning: "起飞",
};
const sentences = [
	"Our plane took off two hours later than we expected.",
	"We waited for our flight to leave the small airport.",
	"The morning fog had covered every window in the terminal.",
	"Nobody could see the end of the long runway outside.",
	"A young boy asked his mother when they would leave.",
	"She handed him a notebook and a bright green pencil.",
	"He drew the mountains he wanted to see that day.",
	"Then the clouds broke and sunlight filled the waiting room.",
	"We finally heard the news we had been waiting for.",
	"The boy smiled and put his drawing in his bag.",
].map((en, i) => ({
	en,
	zh: [
		"我们的飞机比预计晚了两小时起飞。",
		"我们在小机场等待航班起飞。",
		"晨雾笼罩着航站楼的每扇窗。",
		"没人看得见外面长长的跑道尽头。",
		"小男孩问妈妈什么时候出发。",
		"她给了他一本本子和一支亮绿色铅笔。",
		"他画下了那天想看的群山。",
		"接着云层散开，阳光洒满候机室。",
		"我们终于听到了期盼的消息。",
		"男孩笑着把画收进包里。",
	][i]!,
}));
const example = {
	title: "A Long Wait",
	paragraphs: [sentences.slice(0, 5), sentences.slice(5)],
	uses: [
		{
			index: 0,
			form: "took off",
			meaning: "起飞",
			phrase: "plane took off",
			usage: "飞机起飞",
		},
	],
};
const input = { words: [word], level: "B1", topic: "Travel", exact: true } as const;
const reply = (value: unknown) => ({ text: JSON.stringify(value), configId: "a", model: "b" });

it("prioritizes studied words, keeps distinct senses and removes duplicate or ineligible fronts", () => {
	const card = (id: string, front: string, back: string, state: State = State.Review) => ({
		id,
		front,
		back,
		sourceFile: "a",
		indexInFile: 0,
		fsrsCard: { ...createEmptyCard(new Date(500)), state },
	});
	const cards = [
		card("1", "## charge", "收费"),
		card("2", "charge", "充电", State.Relearning),
		card("3", "**charge**", "收费"),
		card("4", "unseen", "新", State.New),
		card("5", "![[image]]", "图片"),
	];
	expect(candidates([{ id: "a", cards }], true, 1000).map((w) => w.id)).toEqual(["2", "1"]);
});

it("repairs invalid coverage once, maps inflected phrases to their own sentence and sends no private identifiers", async () => {
	const generate = vi
		.fn()
		.mockResolvedValueOnce(reply({ ...example, uses: [] }))
		.mockResolvedValueOnce(reply(example))
		.mockResolvedValueOnce(approved());
	const article = await generateReading({ generate }, input, new AbortController().signal);
	expect(article.wordCount).toBe(100);
	expect(article.targets[0]).toMatchObject({ form: "took off", card: word, sentence: 0 });
	expect(generate).toHaveBeenCalledTimes(3);
	expect(JSON.stringify(generate.mock.calls)).not.toContain("private-");
});

it.each(["plane", "took", "took off course"])(
	"rejects an unrelated or partial form such as %s",
	async (form) => {
		const generate = vi
			.fn()
			.mockResolvedValue(reply({ ...example, uses: [{ ...example.uses[0], form }] }));
		await expect(
			generateReading({ generate }, input, new AbortController().signal),
		).rejects.toThrow();
		expect(generate).toHaveBeenCalledTimes(2);
	},
);
it("does not repair or return a late response after cancellation", async () => {
	const controller = new AbortController();
	const generate = vi.fn(async () => {
		controller.abort();
		return reply(example);
	});
	await expect(generateReading({ generate }, input, controller.signal)).rejects.toThrow();
	expect(generate).toHaveBeenCalledTimes(1);
});

it("publishes only current results, suppresses double submissions and retains prior coverage on failure", async () => {
	let resolve!: (value: ReturnType<typeof reply>) => void;
	const pending = new Promise<ReturnType<typeof reply>>((r) => {
		resolve = r;
	});
	const generate = vi
		.fn()
		.mockReturnValueOnce(pending)
		.mockResolvedValueOnce(reply(example))
		.mockResolvedValueOnce(approved())
		.mockRejectedValueOnce(new Error("offline"));
	const remember = vi.fn();
	const session = new ReadingSession({ generate }, remember);
	const plan = { request: input, pool: [word, { ...word, id: "other" }] };
	const stale = session.run(plan);
	await session.run(plan);
	expect(generate).toHaveBeenCalledOnce();
	session.cancel();
	await session.run(plan);
	const page = session.getSnapshot().page;
	expect(page?.rest.map((w) => w.id)).toEqual(["other"]);
	resolve(reply({ ...example, title: "Late" }));
	await stale;
	await session.run(plan);
	expect(session.getSnapshot().page).toBe(page);
	expect(session.getSnapshot().retry).toBe(plan);
	expect(remember).toHaveBeenCalledExactlyOnceWith({ level: "B1", topic: "Travel" });
});

it("tracks 8 of 20 context matches, keeps the 12 remaining on rewrites and resets the current review", async () => {
	const forms = [
		"took off",
		"plane",
		"hours",
		"expected",
		"waited",
		"flight",
		"small",
		"airport",
	];
	const words = Array.from({ length: 20 }, (_, i) => ({
		...word,
		id: String(i),
		word: i === 0 ? "take off" : (forms[i] ?? "term" + i),
	}));
	const response = {
		...example,
		uses: forms.map((form, index) => ({
			index,
			form,
			phrase: form,
			meaning: "释义",
			usage: "用法",
		})),
	};
	const generate = vi
		.fn()
		.mockResolvedValueOnce(reply(response))
		.mockResolvedValueOnce(approved(8))
		.mockResolvedValueOnce(reply(response))
		.mockResolvedValueOnce(approved(8));
	const session = new ReadingSession({ generate }, vi.fn());
	await session.generate(words, "B1", "Travel", false);
	const page = session.getSnapshot().page!;
	expect(page.rest).toEqual(words.slice(8));
	session.toggle(page.article.targets[1]!);
	session.finish();
	expect(session.getSnapshot().page?.marked).toHaveLength(1);
	await session.rewrite(true);
	expect(session.getSnapshot().page).toMatchObject({
		rest: words.slice(8),
		article: { level: "A2" },
		done: false,
		marked: [],
	});
	expect(generate).toHaveBeenCalledTimes(4);
	session.reset(true);
	generate.mockRejectedValueOnce(new Error("offline"));
	await session.generate(words, "B2", "Science", false);
	expect(session.getSnapshot().retry?.request.words).toEqual(words.slice(8));
	expect(session.getSnapshot().page?.rest).toEqual(words.slice(8));
});

it("keeps duplicate spellings with distinct meanings for later and asks before a short group", async () => {
	const generate = vi.fn();
	const session = new ReadingSession({ generate }, vi.fn());
	await session.generate([word, { ...word, id: "other", meaning: "脱掉" }], "B1", "Travel", true);
	expect(session.getSnapshot().proposal?.request.words).toEqual([word]);
	expect(generate).not.toHaveBeenCalled();
});

it("requests confirmation when a manual selection needs splitting and never forgets deferred words", async () => {
	const generate = vi
		.fn()
		.mockResolvedValueOnce(reply({ split: [0] }))
		.mockResolvedValueOnce(reply(example))
		.mockResolvedValueOnce(approved());
	const session = new ReadingSession({ generate }, vi.fn());
	const others = ["hotel", "charge", "pay", "race"].map((id) => ({ ...word, id, word: id }));
	await session.generate([word, ...others], "B1", "Travel", true);
	expect(session.getSnapshot().page).toBeUndefined();
	await session.run(session.getSnapshot().proposal!);
	expect(session.getSnapshot().page?.rest).toEqual(others);
});

it("rejects a passage containing the same sentence repeatedly", async () => {
	const generate = vi
		.fn()
		.mockResolvedValue(
			reply({ ...example, paragraphs: [sentences.slice(0, 5), Array(5).fill(sentences[1])] }),
		);
	await expect(
		generateReading({ generate }, input, new AbortController().signal),
	).rejects.toThrow();
});

it("normalizes only reading preferences, never article content, target words or an invalid level", () => {
	const raw = {
		readingPreferences: {
			level: "Z1",
			topic: "Travel",
			folder: "Favorites",
			text: "private",
			marked: [word],
			article: example,
		},
	};
	const settings = flashcardSettingsSlice.normalize(raw);
	expect(settings.readingPreferences).toEqual({ topic: "Travel", folder: "Favorites" });
});

const approved = (count = 1) =>
	reply({ senses: Array(count).fill(true), translations: Array(sentences.length).fill(true) });
it("checks contextual meaning with the generating engine, repairs once and verifies the replacement", async () => {
	const wrong = { ...example, uses: [{ ...example.uses[0], meaning: "脱掉" }] };
	const generate = vi
		.fn()
		.mockResolvedValueOnce(reply(wrong))
		.mockResolvedValueOnce(reply({ senses: [false], translations: Array(10).fill(true) }))
		.mockResolvedValueOnce(reply(example))
		.mockResolvedValueOnce(approved());
	const result = await generateReading({ generate }, input, new AbortController().signal);
	expect(result.targets[0]?.meaning).toBe("起飞");
	expect(generate).toHaveBeenCalledTimes(4);
	expect(generate.mock.calls[1]?.[0].configId).toBe("a");
	const reviewData = generate.mock.calls[1]?.[0].messages[1].text;
	expect(reviewData).toContain("起飞");
	expect(reviewData).toContain("脱掉");
	expect(reviewData).not.toContain("private-");
});
it.each([
	{ translations: [false, ...Array(9).fill(true)], senses: [true] },
	{ translations: [true], senses: [true] },
	{ translations: Array(10).fill(true), senses: [false] },
])("does not publish after a second failed or incomplete semantic review", async (verdict) => {
	const generate = vi
		.fn()
		.mockResolvedValueOnce(reply(example))
		.mockResolvedValueOnce(reply(verdict))
		.mockResolvedValueOnce(reply(example))
		.mockResolvedValueOnce(reply(verdict));
	const session = new ReadingSession({ generate }, vi.fn());
	await session.generate([word], "B1", "Travel", true, true);
	expect(session.getSnapshot().page).toBeUndefined();
	expect(session.getSnapshot().retry).toBeDefined();
	expect(generate).toHaveBeenCalledTimes(4);
});
it("rejects repeated placeholder translations before semantic review", async () => {
	const repeated = sentences.map((s) => ({ ...s, zh: "示例译文。" }));
	const generate = vi
		.fn()
		.mockResolvedValue(
			reply({ ...example, paragraphs: [repeated.slice(0, 5), repeated.slice(5)] }),
		);
	await expect(
		generateReading({ generate }, input, new AbortController().signal),
	).rejects.toThrow(/translations/);
	expect(generate).toHaveBeenCalledTimes(2);
});

it("ranks current Again and Hard before due cards even when no lapse was recorded", () => {
	const scheduler = new FSRSScheduler(flashcardSettingsSlice.defaults());
	const card = (id: string, rating: 1 | 2 | 3) => ({
		id,
		front: id,
		back: "例",
		sourceFile: "a",
		indexInFile: 0,
		fsrsCard: scheduler.rateCard(createEmptyCard(), toFSRSRating(rating)).card,
	});
	const due = card("due", 3);
	due.fsrsCard.due = new Date(0);
	const cards = [due, card("hard", 2), card("again", 1), card("good", 3)];
	expect(candidates([{ id: "a", cards }], true, Date.now()).map((c) => c.id)).toEqual([
		"hard",
		"again",
		"due",
		"good",
	]);
});

it.each([
	["go", "goed"],
	["teach", "teached"],
	["plan", "planed"],
	["fall", "falled"],
	["shake", "shaked"],
	["eat", "eated"],
	["fit", "fited"],
	["hope", "hopping"],
])("rejects %s → %s", (base, form) => expect(matchesForm(base, form)).toBe(false));
it.each([
	["go", "went"],
	["take off", "took off"],
	["hide", "hid"],
	["shake", "shook"],
	["plan", "planned"],
	["plan", "planning"],
	["teach", "teaches"],
	["buy", "buys"],
	["race", "raced"],
	["try", "tries"],
	["go", "going"],
	["stop", "stopped"],
	["pay", "paid"],
])("allows %s → %s", (base, form) => expect(matchesForm(base, form)).toBe(true));

it("prefers a moved weak card over an easy card still in the original deck", () => {
	const moved = {
		id: "weak",
		front: "debt",
		back: "债务",
		indexInFile: 0,
		sourceFile: "new.md",
		fsrsCard: createEmptyCard(),
	};
	const result = {
		originDeck: { id: "old.md" },
		studiedCardIds: ["easy", "weak"],
		lapseCards: [{ identity: "weak" }],
	} as unknown as StudyResultSnapshot;
	const source = {
		getCard: (_deck: string, id: string) =>
			id === moved.id ? moved : { ...moved, id, front: "cash", sourceFile: "old.md" },
	};
	expect(studyWords(source, result)).toMatchObject({
		fallback: false,
		words: [{ id: "weak", deckId: "new.md" }],
	});
});

it("allows a fresh selection once the previous pool has been covered", async () => {
	const generate = vi
		.fn()
		.mockResolvedValueOnce(reply(example))
		.mockResolvedValueOnce(approved())
		.mockResolvedValueOnce(reply(example))
		.mockResolvedValueOnce(approved());
	const session = new ReadingSession({ generate }, vi.fn());
	await session.generate([word], "B1", "Travel", true, true);
	session.reset(true);
	await session.generate([word], "B2", "Science", true, true);
	expect(session.getSnapshot().page).toMatchObject({ sequence: 2, article: { level: "B2" } });
});

it("reports reading diagnostics for empty, unstudied, filtered and eligible decks", () => {
	const mkCard = (id: string, front: string, state: State) => ({
		id,
		front,
		back: "含义",
		sourceFile: "a.md",
		indexInFile: 0,
		fsrsCard: { ...createEmptyCard(new Date(500)), state },
	});
	const decks = [
		{ id: "new", cards: [mkCard("1", "apple", State.New)] },
		{
			id: "filtered",
			cards: [mkCard("2", "![[img]]", State.Review)],
		},
		{
			id: "ready",
			cards: [mkCard("3", "take off", State.Review), mkCard("4", "banana", State.New)],
		},
	];
	const home = {
		getSnapshot: () => ({ decks: decks.map((d) => ({ id: d.id })) }),
		getDeck: (id: string) => decks.find((d) => d.id === id) ?? null,
	} as unknown as Parameters<typeof deckWordDiagnostics>[0];

	expect(deckWordDiagnostics(home, "new", true)).toMatchObject({
		deckCount: 1,
		totalCards: 1,
		newCards: 1,
		eligibleWords: 0,
	});
	expect(deckWordDiagnostics(home, "filtered", true)).toMatchObject({
		deckCount: 1,
		totalCards: 1,
		newCards: 0,
		filteredCards: 1,
		eligibleWords: 0,
	});
	expect(deckEligibleCounts(home, true)).toEqual({ new: 0, filtered: 0, ready: 1 });
});

it("emits writing, checking and repairing phases during generation", async () => {
	const phases: string[] = [];
	const generate = vi
		.fn()
		.mockResolvedValueOnce(reply({ ...example, uses: [] }))
		.mockResolvedValueOnce(reply(example))
		.mockResolvedValueOnce(approved());
	await generateReading({ generate }, input, new AbortController().signal, (phase) =>
		phases.push(phase),
	);
	expect(phases).toEqual(["writing", "repairing", "checking"]);
});
