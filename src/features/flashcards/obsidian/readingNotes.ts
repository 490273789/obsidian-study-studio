import type { App } from "obsidian";
import type { Article } from "../domain/reading/article";

function escape(text: string) {
	return text.replace(/[\\[\]<>*_#|`!$~&%]/g, "\\$&");
}

function markdown({ title, sentences, targets }: Article) {
	const text = sentences
		.map(({ en, paragraph }) => (paragraph ? "\n\n" : " ") + escape(en))
		.join("");
	const translations = sentences
		.map(({ en, zh }) => "> " + escape(en) + "  \n> " + escape(zh))
		.join("\n>\n");
	const usage = targets
		.map(
			({ card, meaning, phrase, usage: note }) =>
				"- **" +
				escape(card.word) +
				"** · " +
				escape(meaning) +
				"  \n  " +
				escape(phrase) +
				" — " +
				escape(note),
		)
		.join("\n");
	return (
		"# " +
		escape(title) +
		text +
		"\n\n> [!quote]- 中英对照\n" +
		translations +
		"\n\n## 词汇用法\n\n" +
		usage +
		"\n"
	);
}

export function createReadingNotes(app: App) {
	const folders = () => [
		"/",
		...app.vault
			.getAllFolders(false)
			.map((f) => f.path)
			.sort(),
	];
	return {
		folders,
		async save(folder: string, article: Article) {
			if (!folders().includes(folder)) throw new Error("missing-folder");
			const title =
				article.title
					.replace(/[^a-zA-Z0-9 '’-]+/g, " ")
					.trim()
					.slice(0, 80)
					.trim() || "Reading";
			const base = (folder === "/" ? "" : folder + "/") + title;
			let path = base + ".md";
			for (let suffix = 2; app.vault.getAbstractFileByPath(path); suffix++)
				path = base + " " + suffix + ".md";
			return (await app.vault.create(path, markdown(article))).path;
		},
		async open(path: string) {
			const file = app.vault.getFileByPath(path);
			if (!file) throw new Error("missing-note");
			await app.workspace.getLeaf("tab").openFile(file);
		},
	};
}
export type ReadingNotes = ReturnType<typeof createReadingNotes>;
