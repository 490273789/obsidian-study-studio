import { App, Modal, Setting, Notice } from "obsidian";
import { attachPluginModalChrome } from "../../../core/host/pluginModal";
import { pickDictionaryDestination } from "./localDictionaryFilePicker";
import type { DictionaryStrings } from "../strings/dictionary";

/** Confirmation modal for deleting the device-wide installation of a local dictionary. */
class LocalDictionaryDeleteModal extends Modal {
	private settled = false;

	constructor(
		app: App,
		private readonly dictionaryName: string,
		private readonly strings: DictionaryStrings,
		private readonly resolve: (confirmed: boolean) => void,
		private readonly forget: boolean,
	) {
		super(app);
	}

	override onOpen(): void {
		attachPluginModalChrome(this.modalEl, { classes: ["mod-warning"] });
		this.setTitle(this.forget ? this.strings.forget : this.strings.localDelete);
		this.contentEl.createEl("p", {
			text: this.forget
				? this.strings.forgetConfirm(this.dictionaryName)
				: this.strings.localDeleteConfirm(this.dictionaryName),
		});
		new Setting(this.contentEl)
			.addButton((button) =>
				button
					.setButtonText(this.strings.localDeleteCancel)
					.onClick(() => this.finish(false)),
			)
			.addButton((button) =>
				button
					.setDestructive()
					.setButtonText(
						this.forget ? this.strings.forget : this.strings.localDeleteAction,
					)
					.onClick(() => this.finish(true)),
			);
	}

	override onClose(): void {
		this.contentEl.empty();
		if (!this.settled) this.resolve(false);
	}

	private finish(confirmed: boolean): void {
		if (this.settled) return;
		this.settled = true;
		this.resolve(confirmed);
		this.close();
	}
}

/** Resolves `true` when the user confirms deleting the named local dictionary. */
export function confirmLocalDictionaryDeletion(
	app: App,
	strings: DictionaryStrings,
	dictionaryName: string,
	forget = false,
): Promise<boolean> {
	return new Promise((resolve) => {
		new LocalDictionaryDeleteModal(app, dictionaryName, strings, resolve, forget).open();
	});
}

/** Prompts for a display name without changing the dictionary package or files. */
class LocalDictionaryNameModal extends Modal {
	private settled = false;

	constructor(
		app: App,
		private readonly currentName: string,
		private readonly strings: DictionaryStrings,
		private readonly resolve: (name: string | null) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		attachPluginModalChrome(this.modalEl);
		this.setTitle(this.strings.localRename);
		let name = this.currentName;
		let updateSaveButton = (_value: string): void => undefined;
		new Setting(this.contentEl).setName(this.strings.localRenameName).addText((text) => {
			text.setValue(name).onChange((value) => {
				name = value;
				updateSaveButton(value);
			});
			text.inputEl.maxLength = 120;
			text.inputEl.addEventListener("keydown", (event) => {
				if (
					event.key !== "Enter" ||
					event.isComposing ||
					event.keyCode === 229 ||
					!name.trim()
				)
					return;
				event.preventDefault();
				this.finish(name.trim());
			});
			text.inputEl.focus();
			text.inputEl.select();
		});
		new Setting(this.contentEl)
			.addButton((button) =>
				button.setButtonText(this.strings.cancel).onClick(() => this.finish(null)),
			)
			.addButton((button) => {
				updateSaveButton = (value) => button.setDisabled(!value.trim());
				button
					.setCta()
					.setButtonText(this.strings.localRenameSave)
					.onClick(() => {
						if (name.trim()) this.finish(name.trim());
					});
				updateSaveButton(name);
			});
	}

	override onClose(): void {
		this.contentEl.empty();
		if (!this.settled) this.resolve(null);
	}

	private finish(name: string | null): void {
		if (this.settled) return;
		this.settled = true;
		this.resolve(name);
		this.close();
	}
}

export function promptLocalDictionaryName(
	app: App,
	strings: DictionaryStrings,
	currentName: string,
): Promise<string | null> {
	return new Promise((resolve) => {
		new LocalDictionaryNameModal(app, currentName, strings, resolve).open();
	});
}

class ImportLocationModal extends Modal {
	constructor(
		app: App,
		private readonly t: DictionaryStrings,
		private readonly names: readonly string[],
		private path: string,
		private readonly resolve: (path: string | null) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		attachPluginModalChrome(this.modalEl);
		const { t } = this;
		this.setTitle(t.import);
		this.contentEl.createEl("p", { text: this.names.join("、") });
		const destination = new Setting(this.contentEl)
			.setName(t.storageLocation)
			.setDesc(this.path || t.pickLocation);
		this.contentEl.createEl("p", { text: t.storageHint, cls: "setting-item-description" });
		let update: () => void = () => undefined;
		destination.addButton((button) =>
			button.setButtonText(t.pickLocation).onClick(async () => {
				try {
					const selected = await pickDictionaryDestination(
						t.pickLocation,
						this.path,
						this.contentEl.ownerDocument,
					);
					if (!selected) return;
					this.path = selected;
					destination.setDesc(selected);
					update();
				} catch {
					new Notice(t.pickFailed);
				}
			}),
		);
		new Setting(this.contentEl)
			.addButton((button) => button.setButtonText(t.cancel).onClick(() => this.close()))
			.addButton((button) => {
				update = () => button.setDisabled(!this.path);
				button
					.setCta()
					.setButtonText(t.startImport)
					.onClick(() => {
						if (!this.path) return;
						this.resolve(this.path);
						this.close();
					});
				update();
			});
	}
	override onClose(): void {
		this.contentEl.empty();
		this.resolve(null);
	}
}

export function promptDictionaryDestination(
	app: App,
	t: DictionaryStrings,
	names: readonly string[],
	previous: string,
): Promise<string | null> {
	return new Promise((resolve) =>
		new ImportLocationModal(app, t, names, previous, resolve).open(),
	);
}
