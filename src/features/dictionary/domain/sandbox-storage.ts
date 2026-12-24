import type { DataAdapter } from "obsidian";
import { normalizeVaultPath } from "../../../core/shared/path";
import type { DictionarySandboxStorageMutation } from "./sandbox-document/protocol";

const STORAGE_FILE_NAME = "sandbox-storage.json";
const MAX_STORAGE_FILE_BYTES = 262_144;
const MAX_STORAGE_KEYS = 128;
const MAX_STORAGE_KEY_LENGTH = 128;
const MAX_STORAGE_VALUE_LENGTH = 16_384;

export class LocalDictionarySandboxStorage {
	private closed = false;
	private readonly lockName: string;
	private readonly path: string;

	constructor(
		private readonly adapter: Pick<DataAdapter, "stat" | "read" | "write">,
		dictionaryRoot: string,
	) {
		this.lockName = "study-studio.dictionary.sandbox." + dictionaryRoot;
		this.path = normalizeVaultPath(`${dictionaryRoot}/${STORAGE_FILE_NAME}`);
	}

	close(): void {
		this.closed = true;
	}

	async snapshot(): Promise<Readonly<Record<string, string>>> {
		if (this.closed) return {};
		try {
			return await navigator.locks.request(this.lockName, async () =>
				Object.freeze((await this.load()) ?? {}),
			);
		} catch {
			return {};
		}
	}

	async update(mutation: DictionarySandboxStorageMutation): Promise<void> {
		if (this.closed) return;
		// Atomic rename protects a single write. The entire read-modify-write must also
		// be exclusive across vault windows sharing this package.
		await navigator.locks.request(this.lockName, async () => {
			const current = await this.load();
			if (!current) return;
			const next = applyMutation(current, mutation);
			if (next) await this.adapter.write(this.path, JSON.stringify(next));
		});
	}

	private async load(): Promise<Record<string, string> | null> {
		const stat = await this.adapter.stat(this.path);
		if (!stat) return {};
		if (stat.type !== "file" || stat.size > MAX_STORAGE_FILE_BYTES) return null;
		return validStorageValues(JSON.parse(await this.adapter.read(this.path)));
	}
}

function applyMutation(
	current: Readonly<Record<string, string>>,
	mutation: DictionarySandboxStorageMutation,
): Record<string, string> | null {
	const next = { ...current };
	if (mutation.operation === "clear") {
		for (const key of Object.keys(next)) delete next[key];
	} else if (mutation.operation === "remove") {
		if (!validStorageKey(mutation.key)) return null;
		delete next[mutation.key];
	} else {
		if (!validStorageKey(mutation.key) || !validStorageValue(mutation.value)) return null;
		next[mutation.key] = mutation.value;
	}
	return validStorageValues(next);
}

function validStorageValues(value: unknown): Record<string, string> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const entries = Object.entries(value);
	if (
		entries.length > MAX_STORAGE_KEYS ||
		entries.some(([key, item]) => !validStorageKey(key) || !validStorageValue(item))
	) {
		return null;
	}
	const values = Object.fromEntries(entries) as Record<string, string>;
	return new TextEncoder().encode(JSON.stringify(values)).byteLength <= MAX_STORAGE_FILE_BYTES
		? values
		: null;
}

function validStorageKey(value: string): boolean {
	return Boolean(value) && value.length <= MAX_STORAGE_KEY_LENGTH && !value.includes("\0");
}

function validStorageValue(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length <= MAX_STORAGE_VALUE_LENGTH &&
		!value.includes("\0")
	);
}
