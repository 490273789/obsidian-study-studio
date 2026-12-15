import type { DataAdapter } from "obsidian";
import type { LocalDictionarySettings } from "../types";
import {
	assertCompiledPackageIdentity,
	describeCompiledPackage,
	parseCompiledPackageManifest,
	MAX_COMPILED_MANIFEST_BYTES,
	MAX_COMPILED_PACKAGE_FILE_BYTES,
	MAX_COMPILED_SCRIPT_BYTES,
	MAX_COMPILED_STYLESHEET_BYTES,
	SAFE_COMPILED_OUTPUT_FILE,
} from "./manifest";
import { inspectPackageFiles } from "./reader";
import { CompiledPackageError } from "./types";

const FOLDER = "Study Studio Dictionaries";
const SANDBOX = "sandbox-storage.json";

/** Never recreate a missing mount point or follow a substituted package directory. */
export async function desktopRoot(parent: string, create = false): Promise<string> {
	const { isAbsolute, join } = await import("node:path");
	const { realpath, mkdir, lstat } = await import("node:fs/promises");
	if (!isAbsolute(parent)) throw new CompiledPackageError("storage-failed");
	const root = join(await realpath(parent), FOLDER);
	if (create) await mkdir(root, { recursive: true });
	if (!(await lstat(root)).isDirectory()) throw new CompiledPackageError("storage-failed");
	return root;
}

type PackageFiles = Pick<DataAdapter, "stat" | "readBinary" | "read" | "write">;

/** The reader only sees virtual paths rooted at the stable dictionary ID. */
export function desktopPackageFiles(parent: string, id: string): PackageFiles {
	async function resolveFile(path: string) {
		if (!/^[a-z\d][a-z\d-]{2,80}$/i.test(id) || !path.startsWith(id + "/"))
			throw new CompiledPackageError("storage-failed");
		const relative = path.slice(id.length + 1);
		if (
			relative !== SANDBOX &&
			(!relative.startsWith("compiled-v2/") ||
				!SAFE_COMPILED_OUTPUT_FILE.test(relative.slice("compiled-v2/".length)))
		)
			throw new CompiledPackageError("storage-failed");
		const { lstat } = await import("node:fs/promises");
		const { join } = await import("node:path");
		const root = await desktopRoot(parent);
		let file = join(root, id);
		for (const segment of relative.split("/")) {
			// oxlint-disable-next-line no-await-in-loop -- validate ancestors before descending.
			if (!(await lstat(file)).isDirectory())
				throw new CompiledPackageError("storage-failed");
			file = join(file, segment);
		}
		const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT" && relative === SANDBOX) return null;
			throw error;
		});
		const limit =
			relative === SANDBOX
				? 262144
				: relative.endsWith("/manifest.json")
					? MAX_COMPILED_MANIFEST_BYTES
					: relative.endsWith("/style.css")
						? MAX_COMPILED_STYLESHEET_BYTES
						: relative.endsWith("/script.js")
							? MAX_COMPILED_SCRIPT_BYTES
							: MAX_COMPILED_PACKAGE_FILE_BYTES;
		if (stat && (!stat.isFile() || stat.size > limit))
			throw new CompiledPackageError("corrupt");
		return { file, stat };
	}
	return {
		async stat(path) {
			const { stat } = await resolveFile(path);
			return stat
				? { type: "file", size: stat.size, ctime: stat.ctimeMs, mtime: stat.mtimeMs }
				: null;
		},
		async readBinary(path) {
			const { readFile } = await import("node:fs/promises");
			const data = await readFile((await resolveFile(path)).file);
			return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
		},
		async read(path) {
			const { readFile } = await import("node:fs/promises");
			return readFile((await resolveFile(path)).file, "utf8");
		},
		async write(path, data) {
			if (path !== id + "/" + SANDBOX) throw new CompiledPackageError("storage-failed");
			const { writeFile, rename, rm } = await import("node:fs/promises");
			const { file } = await resolveFile(path);
			const temp = file + "." + crypto.randomUUID();
			try {
				await writeFile(temp, data, { flag: "wx" });
				await rename(temp, file);
			} finally {
				await rm(temp, { force: true });
			}
		},
	};
}

export async function verifyDesktopPackage(
	item: LocalDictionarySettings,
	storagePath = item.storagePath,
) {
	if (!storagePath || !item.compiled) throw new CompiledPackageError("storage-failed");
	const adapter = desktopPackageFiles(storagePath, item.id);
	const bytes = new Uint8Array(await adapter.readBinary(item.id + "/compiled-v2/manifest.json"));
	const manifest = parseCompiledPackageManifest(bytes);
	assertCompiledPackageIdentity(item.compiled, await describeCompiledPackage(bytes, manifest));
	if ((await inspectPackageFiles({ adapter, dictionaryRoot: item.id }, manifest)) !== "ready")
		throw new CompiledPackageError("corrupt");
	return manifest;
}

/** A user-selected parent can contain unrelated data, even inside a package. */
export async function checkPackageContents(
	directory: string,
	files?: ReadonlySet<string>,
): Promise<void> {
	const { readdir } = await import("node:fs/promises");
	const allowedFolders = new Set(["compiled-v2", "compiled-v2/blocks", "compiled-v2/indexes"]);
	async function inspect(folder: string): Promise<void> {
		const entries = await readdir(directory + "/" + folder, { withFileTypes: true });
		for (const entry of entries) {
			const path = folder + entry.name;
			if (entry.isDirectory() && allowedFolders.has(path)) {
				// oxlint-disable-next-line no-await-in-loop -- only three fixed directories are allowed.
				await inspect(path + "/");
				continue;
			}
			if (
				entry.isFile() &&
				(path === SANDBOX ||
					path === "compiled-v2/manifest.json" ||
					(path.startsWith("compiled-v2/") &&
						(files
							? files.has(path.slice("compiled-v2/".length))
							: SAFE_COMPILED_OUTPUT_FILE.test(path.slice("compiled-v2/".length)))))
			)
				continue;
			throw new CompiledPackageError("storage-failed");
		}
	}
	await inspect("");
}
