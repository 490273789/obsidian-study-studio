import { Modal, Notice, Setting, type App } from "obsidian";
import { createSharedTranslator, type Translator } from "../i18n";
import type { Language } from "../shared/types";
import {
	BackupBusyError,
	BackupConflictError,
	type BackupEntry,
	type RestorePreview,
} from "../storage/workbenchBackups";
import { attachPluginModalChrome } from "./pluginModal";

interface BackupActions {
	list(): Promise<BackupEntry[]>;
	create?: () => Promise<void>;
	preview(name: string): Promise<RestorePreview>;
	restore(preview: RestorePreview): Promise<void>;
}

/** Selecting an entry only displays a preview. Writing always takes a separate confirmation. */
export class BackupModal extends Modal {
	private readonly t: Translator;
	private busy = false;
	private closed = false;

	constructor(
		app: App,
		language: Language,
		private readonly actions: BackupActions,
	) {
		super(app);
		this.t = createSharedTranslator(language);
	}

	onOpen(): void {
		attachPluginModalChrome(this.modalEl, { opaque: true });
		this.setTitle(this.t("backup.title"));
		void this.run(() => this.renderList());
	}

	onClose(): void {
		this.closed = true;
		this.contentEl.empty();
	}

	private async run(operation: () => Promise<void>): Promise<void> {
		if (this.busy || this.closed) return;
		this.busy = true;
		try {
			await operation();
		} catch (error) {
			const message =
				error instanceof BackupConflictError
					? "backup.conflict"
					: error instanceof BackupBusyError
						? "backup.busy"
						: "backup.failed";
			new Notice(this.t(message));
			if (error instanceof BackupConflictError)
				await this.renderList().catch(() => this.close());
		} finally {
			this.busy = false;
		}
	}

	private label(entry: BackupEntry): string {
		return this.t("backup." + entry.kind) + " · " + new Date(entry.time).toLocaleString();
	}

	private async renderList(): Promise<void> {
		const entries = await this.actions.list();
		if (this.closed) return;
		const { contentEl, t } = this;
		contentEl.empty();
		contentEl.createEl("p", { text: t("backup.scope") });
		const create = this.actions.create;
		if (create) {
			new Setting(contentEl)
				.setName(t("backup.create"))
				.setDesc(t("backup.retention"))
				.addButton((button) =>
					button
						.setButtonText(t("backup.now"))
						.setCta()
						.onClick(() =>
							this.run(async () => {
								await create();
								new Notice(t("backup.created"));
								await this.renderList();
							}),
						),
				);
		} else {
			contentEl.createEl("p", { text: t("backup.recovery") });
		}
		if (!entries.length) contentEl.createEl("p", { text: t("backup.empty") });
		for (const entry of entries) {
			new Setting(contentEl)
				.setName(this.label(entry))
				.setDesc(entry.name)
				.addButton((button) =>
					button.setButtonText(t("backup.preview")).onClick(() =>
						this.run(async () => {
							const preview = await this.actions.preview(entry.name);
							if (!this.closed) this.renderPreview(preview);
						}),
					),
				);
		}
	}

	private renderPreview(preview: RestorePreview): void {
		const { contentEl, t } = this;
		contentEl.empty();
		contentEl.createEl("h3", { text: this.label(preview.entry) });
		contentEl.createEl("p", {
			text: preview.entry.name + " · " + preview.bytes.toLocaleString() + " B",
		});
		contentEl.createEl("p", { text: t("backup.confirm") });
		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText(t("common.cancel"))
					.onClick(() => this.run(() => this.renderList())),
			)
			.addButton((button) =>
				button
					.setButtonText(t("backup.restore"))
					.setWarning()
					.onClick(() =>
						this.run(async () => {
							button.setDisabled(true);
							try {
								await this.actions.restore(preview);
								new Notice(
									t(this.actions.create ? "backup.restored" : "backup.restart"),
									9000,
								);
								this.close();
							} finally {
								button.setDisabled(false);
							}
						}),
					),
			);
	}
}
