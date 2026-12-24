import { describe, expect, it } from "vite-plus/test";
import { WorkbenchStore } from "../workbenchStore";
import { WorkbenchBackups, type BackupFiles } from "../workbenchBackups";

const dataPath = "plugin/data.json";
const original = JSON.stringify({
	schemaVersion: 2,
	settings: { language: "en" },
	learning: { cards: { known: true } },
});
const replacement = JSON.stringify({
	schemaVersion: 2,
	settings: { language: "zh" },
	other: { keep: true },
});

function fixture() {
	const files = new Map([[dataPath, original]]);
	let now = 1_800_000_000_000;
	const io: BackupFiles = {
		exists: async (path) => files.has(path),
		mkdir: async (path) => {
			files.set(path, "");
		},
		list: async (path) => ({
			files: [...files.keys()].filter((key) => key.startsWith(path + "/")),
			folders: [],
		}),
		read: async (path) => {
			const value = files.get(path);
			if (value === undefined) throw new Error("missing");
			return value;
		},
		write: async (path, text) => {
			files.set(path, text);
		},
		rename: async (from, to) => {
			files.set(to, files.get(from)!);
			files.delete(from);
		},
		remove: async (path) => {
			files.delete(path);
		},
		process: async (path, update) => {
			const text = update(files.get(path)!);
			files.set(path, text);
			return text;
		},
	};
	const archive = new WorkbenchBackups(io, "plugin", () => now);
	const store = new WorkbenchStore({
		loadData: async () => JSON.parse(files.get(dataPath)!),
		saveData: async (data: unknown) => {
			files.set(dataPath, JSON.stringify(data));
		},
	});
	return {
		archive,
		store,
		files,
		io,
		nextDay: () => {
			now += 86400000;
		},
	};
}

describe("local data backups", () => {
	it("rotates only daily snapshots, preserving manual copies and unrelated files", async () => {
		const { archive, store, files, nextDay } = fixture();
		await store.load();
		await store.createBackup(archive, "manual");
		files.set("plugin/backups/notes.json", "unrelated");
		for (let day = 0; day < 9; day++) {
			await store.createBackup(archive, "daily");
			await store.createBackup(archive, "daily");
			nextDay();
		}
		const entries = await archive.list();
		expect(entries.filter((item) => item.kind === "daily")).toHaveLength(7);
		expect(entries.filter((item) => item.kind === "manual")).toHaveLength(1);
		expect(files.get("plugin/backups/notes.json")).toBe("unrelated");
		expect(files.get(dataPath)).toBe(original);
		expect(store.getRevision()).toBe(0);
	});
});

async function setupRestore() {
	const f = fixture();
	await f.store.load();
	await f.store.createBackup(f.archive, "manual");
	f.files.set(dataPath, replacement);
	await f.store.reloadExternalSettings();
	const entry = (await f.archive.list())[0]!;
	return { ...f, entry };
}

describe("restore with a verified rollback copy", () => {
	it("publishes a single external transition and permits undo", async () => {
		const { archive, store, files, entry } = await setupRestore();
		const changes: string[] = [];
		store.subscribe((change) => changes.push(change.kind));
		const preview = await archive.preview(entry.name);
		await store.restoreBackup(archive, preview);
		expect(files.get(dataPath)).toBe(original);
		expect(store.getSettings().language).toBe("en");
		expect(store.getPartition("other")).toBeUndefined();
		expect(changes).toEqual(["external"]);
		const undo = (await archive.list()).find((item) => item.kind === "before")!;
		expect(files.get("plugin/backups/" + undo.name)).toBe(replacement);
		await store.restoreBackup(archive, await archive.preview(undo.name));
		expect(files.get(dataPath)).toBe(replacement);
	});

	it.each(["sync", "copy", "snapshot", "write"] as const)(
		"does not replace data after %s failure",
		async (problem) => {
			const { archive, store, files, entry, io } = await setupRestore();
			const preview = await archive.preview(entry.name);
			const remote = '{"settings":{"language":"zh"},"remote":true}';
			if (problem === "copy")
				io.write = async (path) => {
					files.set(path, "partial");
				};
			if (problem === "sync") {
				const process = io.process;
				io.process = async (path, update) => {
					files.set(path, remote);
					return process(path, update);
				};
			}
			if (problem === "write")
				io.process = async () => {
					throw new Error("disk full");
				};
			if (problem === "snapshot") files.set("plugin/backups/" + entry.name, replacement);
			await expect(store.restoreBackup(archive, preview)).rejects.toThrow();
			expect(files.get(dataPath)).toBe(problem === "sync" ? remote : replacement);
			expect([...files.keys()].some((path) => path.endsWith(".tmp"))).toBe(false);
			expect(store.getRevision()).toBe(1);
			expect(store.getSettings().language).toBe("zh");
		},
	);

	it("recovers an unreadable startup file and keeps its exact bytes for inspection", async () => {
		const { archive, files, store, entry } = await setupRestore();
		files.set(dataPath, "{truncated");
		await expect(store.reloadExternalSettings()).rejects.toThrow();
		await store.restoreBackup(archive, await archive.preview(entry.name));
		expect(files.get(dataPath)).toBe(original);
		expect(
			[...files].some(
				([name, text]) =>
					name.startsWith("plugin/backups/before-") && text === "{truncated",
			),
		).toBe(true);
		expect((await archive.list()).some((item) => item.kind === "before")).toBe(false);
		await store.savePartition("more", true);
	});

	it("recovers a missing data file and refuses a competing creation during staging", async () => {
		const { archive, files, entry, io, store } = await setupRestore();
		files.delete(dataPath);
		const preview = await archive.preview(entry.name);
		const write = io.write;
		io.write = async (path, data) => {
			await write(path, data);
			files.set(dataPath, replacement);
		};
		await expect(store.restoreBackup(archive, preview)).rejects.toThrow();
		expect(files.get(dataPath)).toBe(replacement);
		expect([...files.keys()].some((path) => path.endsWith(".tmp"))).toBe(false);
		files.delete(dataPath);
		io.write = write;
		await store.restoreBackup(archive, preview);
		expect(files.get(dataPath)).toBe(original);
	});

	it("rejects path traversal and invalid data", async () => {
		const { archive, files, entry } = await setupRestore();
		await expect(archive.preview("../data.json")).rejects.toThrow();
		files.set("plugin/backups/" + entry.name, '{"schemaVersion":99,"settings":{}}');
		await expect(archive.preview(entry.name)).rejects.toThrow();
	});
});

it("does not replace data if a session starts while writing the rollback copy", async () => {
	const { archive, store, files, entry, io } = await setupRestore();
	let busy = false;
	const dispose = store.registerBackupGuard(() => !busy);
	const write = io.write;
	io.write = async (path, text) => {
		await write(path, text);
		busy = true;
	};
	await expect(store.restoreBackup(archive, await archive.preview(entry.name))).rejects.toThrow();
	expect(files.get(dataPath)).toBe(replacement);
	await expect(store.createBackup(archive, "manual")).rejects.toThrow();
	dispose();
	await store.createBackup(archive, "manual");
});

it("archives a stranded journal during startup recovery only and keeps it available for replay", async () => {
	const { files, io, store, entry } = await setupRestore();
	const journal = "plugin/session-journal.jsonl";
	const log = '{"seq":1,"writer":"phone"}\n';
	files.set(journal, log);
	const archive = new WorkbenchBackups(io, "plugin", Date.now, undefined, journal);
	await expect(store.createBackup(archive, "manual")).rejects.toThrow();
	await expect(store.restoreBackup(archive, await archive.preview(entry.name))).rejects.toThrow();
	expect(files.get(dataPath)).toBe(replacement);
	files.set(dataPath, "{bad");
	const cold = new WorkbenchStore({
		loadData: async () => JSON.parse(files.get(dataPath)!),
		saveData: async () => {},
	});
	await expect(cold.load()).rejects.toThrow();
	const preview = await archive.preview(entry.name);
	const write = io.write;
	io.write = async () => {
		throw new Error("no space");
	};
	await expect(cold.restoreBackup(archive, preview)).rejects.toThrow();
	expect(files.get(dataPath)).toBe("{bad");
	io.write = write;
	await cold.restoreBackup(archive, preview);
	expect(files.get(dataPath)).toBe(original);
	expect(files.get(journal)).toBe(log);
	expect(
		[...files].some(
			([path, text]) =>
				path.startsWith("plugin/backups/") && path.endsWith(".jsonl") && text === log,
		),
	).toBe(true);
});
