import { FuzzySuggestModal, type App } from "obsidian";

/** Lets the learner pick an existing Markdown note in the vault as the practice log document. */
export class LogPathPickerModal extends FuzzySuggestModal<string> {
	constructor(
		app: App,
		placeholder: string,
		private readonly onChoose: (path: string) => void,
	) {
		super(app);
		this.modalEl.addClass("mod-flashcard");
		this.setPlaceholder(placeholder);
	}

	override getItems(): string[] {
		return this.app.vault
			.getMarkdownFiles()
			.map((file) => file.path)
			.sort((a, b) => a.localeCompare(b));
	}

	override getItemText(item: string): string {
		return item;
	}

	override onChooseItem(item: string): void {
		this.onChoose(item);
	}
}
