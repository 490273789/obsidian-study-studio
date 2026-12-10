import type { DataAdapter } from "obsidian";
import type { CompiledDictionarySettings } from "../types";
import type { CompiledDictionaryMetadata, DictionaryCompileRequest } from "./internal";

declare const compiledPackageQueryPlanBrand: unique symbol;

export type CompiledPackageSourceFormat = "eudic" | "mdict";

export type CompiledPackageProgressPhase =
	| "validate"
	| "parse"
	| "index"
	| "records"
	| "resources"
	| "verify";

export interface CompiledPackageProgress {
	readonly completedBytes: number;
	readonly fileName: string;
	readonly phase: CompiledPackageProgressPhase;
	readonly totalBytes: number;
}

export type CompiledPackageProgressListener = (progress: CompiledPackageProgress) => void;

export type CompiledPackageErrorCode =
	| "cancelled"
	| "collision"
	| "corrupt"
	| "encrypted"
	| "incompatible"
	| "limit-exceeded"
	| "recovery-incomplete"
	| "storage-failed"
	| "unsupported"
	| "unsupported-format";

export class CompiledPackageError extends Error {
	constructor(
		readonly code: CompiledPackageErrorCode,
		message = "Compiled dictionary package operation failed.",
	) {
		super(message);
		this.name = "CompiledPackageError";
	}
}

export interface CompiledPackageQueryPlan {
	readonly [compiledPackageQueryPlanBrand]: true;
}

export type CompiledPackageRemoteResourceKind = "eudic-word-card-en-v2" | null;

export interface CompiledPackageReader {
	readonly queryPlan: CompiledPackageQueryPlan;
	readonly remoteResourceKind: CompiledPackageRemoteResourceKind;
	readonly script: string;
	readonly stylesheet: string;
	close(): void;
	readFile(path: string): Promise<Uint8Array>;
}

export type CompiledPackageStatus = "ready" | "missing" | "incomplete" | "corrupt" | "incompatible";

export interface LocalDictionaryImportPlan {
	readonly files: readonly File[];
	readonly format: CompiledPackageSourceFormat;
	readonly id: string;
}

export interface LocalDictionaryStagedPackage {
	readonly compiled: CompiledDictionarySettings;
	readonly id: string;
}

export interface LocalDictionaryImportTransaction {
	readonly packages: readonly LocalDictionaryStagedPackage[];
	/** May fail (e.g. pending recovery); callers must await and map the failure. */
	commit(): Promise<void>;
	rollback(): Promise<void>;
}

export interface LocalDictionaryRemoval {
	/** Marks the isolated package as deleted. Cleanup after that point is best-effort. */
	commit(): Promise<void>;
	/** Restores the isolated package while removal is still staged. */
	rollback(): Promise<void>;
}

export interface CompiledPackageSink {
	write(path: string, data: Uint8Array): Promise<void>;
}

export interface CompiledPackageCompileOptions {
	readonly onProgress?: CompiledPackageProgressListener;
	readonly signal?: AbortSignal;
}

export interface CompiledPackageCompiler {
	close(): void;
	compile(
		request: DictionaryCompileRequest,
		sink: CompiledPackageSink,
		options?: CompiledPackageCompileOptions,
	): Promise<CompiledDictionaryMetadata>;
}

export interface CompiledPackageStorage {
	cancelActive(): void;
	stageImport(
		imports: readonly LocalDictionaryImportPlan[],
		onProgress?: CompiledPackageProgressListener,
		signal?: AbortSignal,
	): Promise<LocalDictionaryImportTransaction>;
	stageRemoval(dictionaryId: string): Promise<LocalDictionaryRemoval>;
}

export interface CompiledPackageStorageOptions {
	readonly resolveRootPath: () => string | null;
	readonly compiler?: CompiledPackageCompiler;
}

export interface OpenCompiledPackageRequest {
	readonly adapter: DataAdapter;
	readonly cacheBytes: number;
	readonly dictionaryRoot: string;
	readonly expected: Readonly<CompiledDictionarySettings>;
}

export interface InspectCompiledPackageRequest {
	readonly adapter: DataAdapter;
	readonly dictionaryRoot: string;
	readonly expected: Readonly<CompiledDictionarySettings>;
}
