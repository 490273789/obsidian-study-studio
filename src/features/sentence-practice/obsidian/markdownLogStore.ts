import { normalizePath, Notice, TFile, TFolder, type App, type EventRef } from "obsidian";
import {
	appendSentencePracticeRecord,
	normalizeLogFilePath,
	parseSentencePracticeLog,
	removeSentencePracticeRecord,
} from "../domain/markdownLog";
import {
	SentencePracticeLogError,
	type SentencePracticeLogReadResult,
	type SentencePracticeLogStore,
	type SentencePracticeRecord,
} from "../domain/types";

/**
 * Obsidian Vault persistence adapter for Sentence Practice log documents.
 *
 * Uses a single-file promise queue (`runExclusive`) to serialize reads and
 * writes so consecutive saves or deletions never race, and relies on
 * `app.vault.process` to preserve surrounding user-authored Markdown notes.
 */
export class ObsidianSentencePracticeLogStore implements SentencePracticeLogStore {
	private mutex: Promise<void> = Promise.resolve();

	constructor(
		private readonly app: App,
		private readonly missingNoteMessage: () => string,
	) {}

	private runExclusive<T>(operation: () => Promise<T>): Promise<T> {
		const next = this.mutex.then(operation, operation);
		this.mutex = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	}

	private resolveValidPath(rawPath: string): string {
		const normalized = normalizeLogFilePath(rawPath, "");
		if (!normalized) {
			throw new SentencePracticeLogError("invalid-path");
		}
		return normalizePath(normalized);
	}

	private async ensureParentFolders(filePath: string): Promise<void> {
		const lastSlash = filePath.lastIndexOf("/");
		if (lastSlash <= 0) return;
		const folderPath = filePath.slice(0, lastSlash);
		const parts = folderPath.split("/");
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			const existing = this.app.vault.getAbstractFileByPath(current);
			if (!existing) {
				try {
					await this.app.vault.createFolder(current);
				} catch {
					// Ignore race if created concurrently; verify below.
					if (!(this.app.vault.getAbstractFileByPath(current) instanceof TFolder)) {
						throw new SentencePracticeLogError("write-failed");
					}
				}
			} else if (!(existing instanceof TFolder)) {
				throw new SentencePracticeLogError("write-failed");
			}
		}
	}

	async load(rawPath: string): Promise<SentencePracticeLogReadResult> {
		return this.runExclusive(async () => {
			const path = this.resolveValidPath(rawPath);
			const abstractFile = this.app.vault.getAbstractFileByPath(path);
			if (!abstractFile) {
				return { exists: false, records: [], malformedCount: 0 };
			}
			if (!(abstractFile instanceof TFile)) {
				throw new SentencePracticeLogError("path-is-folder");
			}
			try {
				const content = await this.app.vault.read(abstractFile);
				const parsed = parseSentencePracticeLog(content);
				return {
					exists: true,
					records: parsed.records,
					malformedCount: parsed.malformedCount,
				};
			} catch (error) {
				if (error instanceof SentencePracticeLogError) throw error;
				throw new SentencePracticeLogError("read-failed");
			}
		});
	}

	async append(rawPath: string, record: SentencePracticeRecord): Promise<void> {
		return this.runExclusive(async () => {
			const path = this.resolveValidPath(rawPath);
			const existing = this.app.vault.getAbstractFileByPath(path);
			if (existing && !(existing instanceof TFile)) {
				throw new SentencePracticeLogError("path-is-folder");
			}
			try {
				if (!existing) {
					await this.ensureParentFolders(path);
					const initial = appendSentencePracticeRecord("", record);
					await this.app.vault.create(path, initial);
					return;
				}
				await this.app.vault.process(existing, (current) =>
					appendSentencePracticeRecord(current, record),
				);
			} catch (error) {
				if (error instanceof SentencePracticeLogError) throw error;
				throw new SentencePracticeLogError("write-failed");
			}
		});
	}

	async remove(rawPath: string, recordId: string): Promise<boolean> {
		return this.runExclusive(async () => {
			const path = this.resolveValidPath(rawPath);
			const existing = this.app.vault.getAbstractFileByPath(path);
			if (!existing) return false;
			if (!(existing instanceof TFile)) {
				throw new SentencePracticeLogError("path-is-folder");
			}
			try {
				let changed = false;
				await this.app.vault.process(existing, (current) => {
					const result = removeSentencePracticeRecord(current, recordId);
					changed = result.changed;
					return result.content;
				});
				return changed;
			} catch (error) {
				if (error instanceof SentencePracticeLogError) throw error;
				throw new SentencePracticeLogError("write-failed");
			}
		});
	}

	async open(rawPath: string): Promise<boolean> {
		let path: string;
		try {
			path = this.resolveValidPath(rawPath);
		} catch {
			new Notice(this.missingNoteMessage());
			return false;
		}
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			new Notice(this.missingNoteMessage());
			return false;
		}
		const leaf = this.app.workspace.getLeaf(false);
		await leaf.openFile(file);
		return true;
	}

	watch(getPath: () => string, onChange: () => void): () => void {
		if (typeof this.app.vault?.on !== "function") {
			return () => undefined;
		}
		const matchesTarget = (path: string, oldPath?: string): boolean => {
			const target = normalizeLogFilePath(getPath(), "");
			if (!target) return false;
			const normalizedTarget = normalizePath(target);
			return path === normalizedTarget || oldPath === normalizedTarget;
		};

		const refs: EventRef[] = [
			this.app.vault.on("modify", (file) => {
				if (matchesTarget(file.path)) onChange();
			}),
			this.app.vault.on("delete", (file) => {
				if (matchesTarget(file.path)) onChange();
			}),
			this.app.vault.on("rename", (file, oldPath) => {
				if (matchesTarget(file.path, oldPath)) onChange();
			}),
		];

		return () => {
			if (typeof this.app.vault?.offref === "function") {
				for (const ref of refs) {
					this.app.vault.offref(ref);
				}
			}
		};
	}
}
