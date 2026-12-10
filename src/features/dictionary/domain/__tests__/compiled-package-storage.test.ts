import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	COMPILED_DICTIONARY_DIRECTORY,
	COMPILED_DICTIONARY_FORMAT_VERSION,
	DICTIONARY_ENGINE_VERSION,
	digestSha256Hex,
	sourceFingerprint,
	type CompiledDictionaryMetadata,
	type DictionaryCompileRequest,
} from "../compiled-package/internal";
import { createCompiledPackageStorage } from "../compiled-package/storage";
import {
	CompiledPackageError,
	type CompiledPackageCompiler,
	type CompiledPackageSink,
	type LocalDictionaryImportPlan,
} from "../compiled-package/types";

vi.mock("../dictionary.worker?worker&inline", () => ({ default: class {} }));

const faultHooks = vi.hoisted(() => ({
	failRemovalCleanupAfterPartial: false,
	failRollbackDirPrefix: null as string | null,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
	const fs = await importOriginal<typeof import("node:fs/promises")>();
	return {
		...fs,
		rm: async (...args: Parameters<typeof fs.rm>) => {
			const target = args[0];
			if (typeof target === "string") {
				if (
					faultHooks.failRemovalCleanupAfterPartial &&
					/\/\.remove[d]?-[^/]+$/.test(target)
				) {
					await fs.rm(join(target, "first.dat"), { force: true });
					throw new Error("Removal stopped after deleting one file");
				}
				if (
					faultHooks.failRollbackDirPrefix &&
					target.endsWith(`/${faultHooks.failRollbackDirPrefix}`)
				) {
					throw new Error("denied");
				}
			}
			return fs.rm(...args);
		},
	};
});

const tempDirs: string[] = [];
afterEach(async () => {
	faultHooks.failRemovalCleanupAfterPartial = false;
	faultHooks.failRollbackDirPrefix = null;
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempRoot() {
	const base = await mkdtemp(join(tmpdir(), "compiled-package-storage-"));
	tempDirs.push(base);
	return join(base, "dictionaries");
}

function sourcePlan(id: string, bytes = 2048): LocalDictionaryImportPlan {
	return {
		id,
		format: "mdict",
		files: [new File([new Uint8Array(bytes).fill(65)], `${id}.mdx`)],
	};
}

function createValidCompiler(
	overrides: Partial<{
		extraWrite: (sink: CompiledPackageSink) => Promise<void>;
		corruptManifest: boolean;
		corruptBlockOnDisk: boolean;
		mutateMetadata: (metadata: CompiledDictionaryMetadata) => CompiledDictionaryMetadata;
		onCompile: (
			request: DictionaryCompileRequest,
			sink: CompiledPackageSink,
		) => Promise<void> | void;
	}> = {},
): CompiledPackageCompiler {
	return {
		close: vi.fn(),
		compile: async (request, sink, options) => {
			await overrides.onCompile?.(request, sink);
			const blockBytes = new TextEncoder().encode("record-block-data");
			const blockDigest = overrides.corruptBlockOnDisk
				? "0".repeat(64)
				: await digestSha256Hex(blockBytes);
			await sink.write("blocks/chunk-0.bin", blockBytes);
			await overrides.extraWrite?.(sink);

			const manifestObj = {
				engineVersion: DICTIONARY_ENGINE_VERSION,
				entryCount: 1,
				files: {
					"blocks/chunk-0.bin": {
						sha256: blockDigest,
						size: blockBytes.byteLength,
					},
				},
				formatVersion: COMPILED_DICTIONARY_FORMAT_VERSION,
				indexes: [],
				recordFrames: [],
				resources: [],
				sources: request.sources,
			};
			const manifestBytes = new TextEncoder().encode(JSON.stringify(manifestObj));
			await sink.write("manifest.json", manifestBytes);
			options?.onProgress?.({
				completedBytes: blockBytes.byteLength,
				fileName: "manifest.json",
				phase: "verify",
				totalBytes: blockBytes.byteLength + manifestBytes.byteLength,
			});

			const metadata: CompiledDictionaryMetadata = {
				engineVersion: DICTIONARY_ENGINE_VERSION,
				entryCount: overrides.corruptManifest ? 999 : 1,
				fileCount: 2,
				formatVersion: COMPILED_DICTIONARY_FORMAT_VERSION,
				manifestPath: `${COMPILED_DICTIONARY_DIRECTORY}/manifest.json`,
				manifestSha256: await digestSha256Hex(manifestBytes),
				sourceFingerprint: await sourceFingerprint(request.sources),
				totalBytes: blockBytes.byteLength + manifestBytes.byteLength,
			};
			return overrides.mutateMetadata ? overrides.mutateMetadata(metadata) : metadata;
		},
	};
}

describe("compiled package storage", () => {
	it("rejects desktop-only operations with unsupported when no root path is available", async () => {
		const storage = createCompiledPackageStorage({
			resolveRootPath: () => null,
			compiler: createValidCompiler(),
		});
		await expect(storage.stageImport([sourcePlan("first")])).rejects.toMatchObject({
			code: "unsupported",
		});
		await expect(storage.stageRemoval("first")).rejects.toMatchObject({
			code: "unsupported",
		});
	});

	it("stages, hashes sources, verifies manifest and files, publishes atomically, and keeps committed packages", async () => {
		const root = await makeTempRoot();
		const progress = vi.fn();
		const storage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: createValidCompiler(),
		});

		const tx = await storage.stageImport([sourcePlan("alpha")], progress);
		expect(tx.packages).toHaveLength(1);
		expect(tx.packages[0]?.id).toBe("alpha");
		expect(tx.packages[0]?.compiled.entryCount).toBe(1);
		expect(progress).toHaveBeenCalled();

		const publishedDir = join(root, "alpha", COMPILED_DICTIONARY_DIRECTORY);
		expect(await readdir(publishedDir)).toEqual(
			expect.arrayContaining(["blocks", "manifest.json"]),
		);
		expect(await readFile(join(publishedDir, "blocks", "chunk-0.bin"), "utf8")).toBe(
			"record-block-data",
		);

		await tx.commit();
		await tx.rollback();
		expect(await readdir(root)).toEqual(["alpha"]);
	});

	it("rejects unsafe or duplicate compiler output paths and cleans up staging", async () => {
		const root = await makeTempRoot();
		const unsafeStorage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: createValidCompiler({
				extraWrite: async (sink) => {
					await sink.write("../escape.bin", new Uint8Array([1]));
				},
			}),
		});
		await expect(unsafeStorage.stageImport([sourcePlan("unsafe")])).rejects.toMatchObject({
			code: "storage-failed",
		});
		expect(await readdir(root)).toEqual([]);

		const dupStorage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: createValidCompiler({
				extraWrite: async (sink) => {
					await sink.write("blocks/chunk-0.bin", new Uint8Array([1]));
				},
			}),
		});
		await expect(dupStorage.stageImport([sourcePlan("dup")])).rejects.toMatchObject({
			code: "storage-failed",
		});
		expect(await readdir(root)).toEqual([]);
	});

	it("rejects corrupt readback checksums, mismatched metadata, and oversized output", async () => {
		const root = await makeTempRoot();

		const badHashStorage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: createValidCompiler({ corruptBlockOnDisk: true }),
		});
		await expect(badHashStorage.stageImport([sourcePlan("badhash")])).rejects.toMatchObject({
			code: "corrupt",
		});
		expect(await readdir(root)).toEqual([]);

		const mismatchStorage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: createValidCompiler({ corruptManifest: true }),
		});
		await expect(mismatchStorage.stageImport([sourcePlan("mismatch")])).rejects.toMatchObject({
			code: "corrupt",
		});
		expect(await readdir(root)).toEqual([]);

		const limitStorage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: createValidCompiler(),
		});
		// 10-byte source -> maximumBytes = 13, exceeded by real manifest + block
		await expect(limitStorage.stageImport([sourcePlan("tiny", 10)])).rejects.toMatchObject({
			code: "limit-exceeded",
		});
		expect(await readdir(root)).toEqual([]);
	});

	it("rejects invalid plans before touching disk", async () => {
		const root = await makeTempRoot();
		const compiler = createValidCompiler();
		const storage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler,
		});
		await expect(
			storage.stageImport([
				{ id: "bad-source", format: "mdict", files: [new File(["css"], "style.css")] },
			]),
		).rejects.toMatchObject({ code: "storage-failed" });
		await expect(
			storage.stageImport([
				{
					id: "empty-eudic",
					format: "eudic",
					files: [new File([], "empty.eudic")],
				},
			]),
		).rejects.toMatchObject({ code: "storage-failed" });
	});

	it("removes all owned directories on batch failure while preserving existing dictionaries", async () => {
		const root = await makeTempRoot();
		await mkdir(join(root, "existing"), { recursive: true });
		await writeFile(join(root, "existing", "keep"), "original");

		let count = 0;
		const baseCompiler = createValidCompiler();
		const storage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: {
				close: vi.fn(),
				compile: async (request, sink, options) => {
					count += 1;
					if (count === 2) throw new CompiledPackageError("corrupt");
					return baseCompiler.compile(request, sink, options);
				},
			},
		});

		await expect(
			storage.stageImport([sourcePlan("first"), sourcePlan("second")]),
		).rejects.toMatchObject({ code: "corrupt" });
		expect(await readdir(root)).toEqual(["existing"]);
		expect(await readFile(join(root, "existing", "keep"), "utf8")).toBe("original");
	});

	it("never claims or removes a colliding directory", async () => {
		const root = await makeTempRoot();
		await mkdir(join(root, "first"), { recursive: true });
		const compiler = createValidCompiler();
		const compileSpy = vi.spyOn(compiler, "compile");
		const storage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler,
		});

		await expect(
			storage.stageImport([sourcePlan("first"), sourcePlan("second")]),
		).rejects.toMatchObject({ code: "collision" });
		expect(await readdir(root)).toEqual(["first"]);
		expect(compileSpy).not.toHaveBeenCalled();
	});

	it("rolls back cancellation arriving during the final package and preserves recovery-incomplete", async () => {
		const root = await makeTempRoot();
		const controller = new AbortController();
		const storage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: createValidCompiler({
				onCompile: () => {
					controller.abort();
				},
			}),
		});

		await expect(
			storage.stageImport([sourcePlan("first")], undefined, controller.signal),
		).rejects.toMatchObject({ code: "cancelled" });
		expect(await readdir(root)).toEqual([]);

		const controller2 = new AbortController();
		const failingStorage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: {
				close: vi.fn(),
				compile: async () => {
					controller2.abort();
					throw new CompiledPackageError("recovery-incomplete");
				},
			},
		});
		await expect(
			failingStorage.stageImport([sourcePlan("first")], undefined, controller2.signal),
		).rejects.toMatchObject({ code: "recovery-incomplete" });
		expect(await readdir(root)).toEqual([]);
	});

	it("makes rollback idempotent and waits for every cleanup when one directory removal fails", async () => {
		const root = await makeTempRoot();
		const storage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: createValidCompiler(),
		});

		const discarded = await storage.stageImport([sourcePlan("second")]);
		await discarded.rollback();
		await discarded.rollback();
		await discarded.commit();
		expect(await readdir(root)).toEqual([]);

		const staged = await storage.stageImport([sourcePlan("failed"), sourcePlan("other")]);
		expect(await readdir(root)).toEqual(expect.arrayContaining(["failed", "other"]));
		faultHooks.failRollbackDirPrefix = "failed";

		const firstRollback = staged.rollback();
		expect(staged.rollback()).toBe(firstRollback);
		await expect(firstRollback).rejects.toMatchObject({ code: "recovery-incomplete" });
		expect(await readdir(root)).toEqual(["failed"]);
	});

	it("restores staged removal on rollback and never republishes after partial retired cleanup", async () => {
		const root = await makeTempRoot();
		const storage = createCompiledPackageStorage({
			resolveRootPath: () => root,
			compiler: createValidCompiler(),
		});

		const directory = join(root, "first");
		await mkdir(directory, { recursive: true });
		await writeFile(join(directory, "first.dat"), "definition");
		await writeFile(join(directory, "second.dat"), "resource");

		const restored = await storage.stageRemoval("first");
		await restored.rollback();
		await restored.commit();
		expect(await readdir(root)).toEqual(["first"]);
		expect(await readdir(directory)).toEqual(["first.dat", "second.dat"]);

		const missing = await storage.stageRemoval("does-not-exist");
		await expect(missing.commit()).resolves.toBeUndefined();
		await expect(missing.rollback()).resolves.toBeUndefined();

		const removal = await storage.stageRemoval("first");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		try {
			faultHooks.failRemovalCleanupAfterPartial = true;
			await expect(removal.commit()).resolves.toBeUndefined();
			await removal.rollback();
			const [retired] = await readdir(root);
			expect(retired).toMatch(/^\.removed-first-/);
			expect(await readdir(join(root, retired!))).toEqual(["second.dat"]);
			expect(warn).toHaveBeenCalledOnce();

			const uncommitted = join(root, ".remove-uncommitted-1234abcd");
			await mkdir(uncommitted);
			faultHooks.failRemovalCleanupAfterPartial = false;
			await storage.stageRemoval("another");
			expect(await readdir(root)).toEqual([".remove-uncommitted-1234abcd"]);
		} finally {
			warn.mockRestore();
		}
	});
});
