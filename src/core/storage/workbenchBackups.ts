import type { DataAdapter } from "obsidian";
import { isValidDocument } from "./workbenchDocument";

export type BackupFiles = Pick<
	DataAdapter,
	"exists" | "read" | "write" | "mkdir" | "list" | "remove" | "rename" | "process"
>;
export type BackupKind = "daily" | "manual" | "before";
export interface BackupEntry {
	readonly name: string;
	readonly kind: BackupKind;
	readonly time: number;
}

export interface RestorePreview {
	readonly entry: BackupEntry;
	readonly bytes: number;
	readonly snapshot: string;
	readonly previous: string | null;
}

export class BackupConflictError extends Error {}
export class BackupBusyError extends Error {}

export class WorkbenchBackups {
	private readonly directory: string;
	private readonly path: string;
	constructor(
		private readonly io: BackupFiles,
		directory: string,
		private readonly now = Date.now,
		private readonly checkDocument?: (document: Record<string, unknown>) => void,
		private readonly pendingLogPath?: string,
	) {
		this.directory = directory + "/backups";
		this.path = directory + "/data.json";
	}
	async list(): Promise<BackupEntry[]> {
		if (!(await this.io.exists(this.directory))) return [];
		const entries: BackupEntry[] = [];
		for (const path of (await this.io.list(this.directory)).files) {
			const name = path.slice(this.directory.length + 1);
			const match = /^(daily|manual|before)-(\d{13})\.json$/.exec(name);
			if (match && path === this.directory + "/" + name) {
				entries.push({ name, kind: match[1] as BackupKind, time: Number(match[2]) });
			}
		}
		return entries.sort((a, b) => b.time - a.time);
	}

	async create(kind: Exclude<BackupKind, "before">) {
		if (kind === "daily") {
			if (!(await this.io.exists(this.path))) return;
			const today = new Date(this.now()).toDateString();
			if (
				(await this.list()).some(
					(entry) =>
						entry.kind === "daily" && new Date(entry.time).toDateString() === today,
				)
			)
				return;
		}
		if (this.pendingLogPath && (await this.io.exists(this.pendingLogPath)))
			throw new BackupBusyError();
		const raw = await this.io.read(this.path);
		this.parse(raw);
		await this.write(kind, raw);
		if (kind === "daily") {
			const daily = (await this.list()).filter((entry) => entry.kind === "daily");
			for (const old of daily.slice(7)) await this.io.remove(this.directory + "/" + old.name);
		}
	}

	private parse(raw: string) {
		const data: unknown = JSON.parse(raw);
		if (!isValidDocument(data)) throw new Error("Invalid backup document");
		this.checkDocument?.(data);
		return data;
	}

	private async readPair(name: string) {
		const entry = (await this.list()).find((item) => item.name === name);
		if (!entry) throw new Error("Unknown backup");
		const snapshot = await this.io.read(this.directory + "/" + entry.name);
		const previous = (await this.io.exists(this.path)) ? await this.io.read(this.path) : null;
		return { entry, snapshot, previous };
	}

	async preview(name: string): Promise<RestorePreview> {
		const { entry, snapshot, previous } = await this.readPair(name);
		this.parse(snapshot);
		return { entry, snapshot, previous, bytes: new TextEncoder().encode(snapshot).length };
	}

	/** Called inside the store write queue. Never trust either file across the dialog. */
	async restore<T>(
		preview: RestorePreview,
		prepare: (document: Record<string, unknown>) => T,
		checkReady: () => Promise<void>,
		startupRecovery: boolean,
	) {
		const { snapshot, previous } = await this.readPair(preview.entry.name);
		if (snapshot !== preview.snapshot || previous !== preview.previous)
			throw new BackupConflictError();
		const data = prepare(this.parse(snapshot));
		// A failed startup cannot run the normal journal merge. Preserve the log separately
		// and leave its original in place so the repository can replay it on restart.
		const logPath = this.pendingLogPath;
		let preserved: string | undefined;
		if (logPath && (await this.io.exists(logPath))) {
			if (!startupRecovery) throw new BackupBusyError();
			preserved = await this.io.read(logPath);
			await this.write("before", preserved, "jsonl");
		}
		const verifyReady = async () => {
			if (logPath) {
				const log = (await this.io.exists(logPath))
					? await this.io.read(logPath)
					: undefined;
				if (log !== preserved) throw new BackupConflictError();
			}
			await checkReady();
		};
		if (previous === null) {
			await this.writeVerified(this.path, snapshot, verifyReady);
		} else {
			// Keep damaged input for inspection without advertising it as a restore point.
			let valid = true;
			try {
				this.parse(previous);
			} catch (error) {
				if (error instanceof BackupBusyError) throw error;
				valid = false;
			}
			await this.write("before", previous, valid ? "json" : "invalid");
			await verifyReady();
			await this.io.process(this.path, (current) => {
				if (current !== previous) throw new BackupConflictError();
				return snapshot;
			});
		}
		return data;
	}

	private async write(kind: BackupKind, raw: string, extension = "json") {
		if (!(await this.io.exists(this.directory))) await this.io.mkdir(this.directory);
		let time = this.now();
		const prefix = this.directory + "/" + kind + "-";
		while (await this.io.exists(prefix + time + "." + extension)) time++;
		await this.writeVerified(prefix + time + "." + extension, raw);
	}

	private async writeVerified(path: string, raw: string, checkReady?: () => Promise<void>) {
		let time = this.now();
		while (await this.io.exists(this.directory + "/stage-" + time + ".tmp")) time++;
		const temp = this.directory + "/stage-" + time + ".tmp";
		try {
			await this.io.write(temp, raw);
			if ((await this.io.read(temp)) !== raw) throw new Error("Backup verification failed");
			await checkReady?.();
			if (await this.io.exists(path)) throw new BackupConflictError();
			await this.io.rename(temp, path);
		} catch (error) {
			await this.io.remove(temp).catch(() => undefined);
			throw error;
		}
	}
}
