import { AiError, aiFailureCode, validateEngine, type AiService } from "../../../core/ai";
import type { OutboundPort } from "../../../core/net/types";
import {
	detectTranslationDirection,
	normalizeTranslationSettings,
	validateTranslationSettings,
} from "./configuration";
import { TranslationExecution } from "./translationExecution";
import type {
	TranslationHistoryItem,
	TranslationOutput,
	TranslationResultState,
	TranslationSettings,
	TranslationSnapshot,
} from "./types";

const MAX_HISTORY_ITEMS = 5;

interface TranslationDependencies {
	persist(settings: TranslationSettings): Promise<void>;
	readonly net: Pick<OutboundPort, "request" | "readSecret">;
}

/** Shared session authority for every translator view; owns no UI or Obsidian I/O. */
export class TranslationRuntime {
	private settings: TranslationSettings;
	private state: Omit<TranslationSnapshot, "settings" | "clearUndoId" | "stale"> = {
		input: "",
		translatedInput: "",
		translatedDirection: "zh-en",
		results: [],
		status: "idle",
		saving: false,
	};
	private snapshot!: TranslationSnapshot;
	private listeners = new Set<() => void>();
	private cache = new Map<string, TranslationOutput>();
	private history: TranslationHistoryItem[] = [];
	private historySeq = 0;
	private generation = 0;
	private prefillVersion = 0;
	private configurationSave: Promise<void> | null = null;
	private cleared: Pick<
		TranslationSnapshot,
		"input" | "results" | "translatedInput" | "translatedDirection"
	> | null = null;
	private controller: AbortController | null = null;
	private views = 0;
	private disposed = false;
	private unsubscribe: () => void;
	private engineSettings: string;
	private readonly execution: TranslationExecution;

	constructor(
		settings: unknown,
		private ai: AiService,
		private deps: TranslationDependencies,
	) {
		this.settings = normalizeTranslationSettings(settings);
		this.state.translatedDirection = this.settings.direction;
		this.execution = new TranslationExecution({
			ai,
			readSettings: () => this.settings,
			net: deps.net,
		});
		this.engineSettings = JSON.stringify(ai.getSnapshot().settings);
		this.unsubscribe = ai.subscribe(() => {
			const next = JSON.stringify(ai.getSnapshot().settings);
			if (next === this.engineSettings) return;
			this.engineSettings = next;
			this.history = [];
			this.invalidate(true);
			this.publish();
		});
		this.replaceResults();
		this.publish();
	}
	getSnapshot = (): TranslationSnapshot => this.snapshot;
	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};
	attachView(): () => void {
		this.views++;
		let attached = true;
		return () => {
			if (!attached) return;
			attached = false;
			if (--this.views === 0) this.clear();
		};
	}
	setInput(text: string): void {
		if (this.disposed) return;
		this.prefillVersion++;
		// Keep the previous results visible; they become stale instead of disappearing.
		// Any explicit clear undo no longer applies once the user starts a new draft.
		this.cleared = null;
		this.state.input = text;
		this.publish();
	}
	prefill(text: string): void {
		this.clear();
		this.setInput(text);
	}
	async openPrefilled(text: string): Promise<void> {
		if (this.disposed) return;
		const version = ++this.prefillVersion;
		const isCurrent = () => !this.disposed && version === this.prefillVersion;
		const direction = detectTranslationDirection(text);
		while (this.configurationSave && isCurrent()) {
			try {
				await this.configurationSave;
			} catch {
				// A failed save leaves the previous settings available for the selection.
			}
		}
		if (!isCurrent()) return;
		if (this.settings.direction !== direction) {
			try {
				await this.configure({ ...this.settings, direction }, { preserveResults: true });
			} catch {
				if (!isCurrent()) return;
				this.settings = { ...this.settings, direction };
				this.invalidate(true);
			}
		}
		if (isCurrent()) this.prefill(text);
	}
	clear({ undoable = false } = {}): boolean {
		if (undoable && !this.state.input && !this.state.results.some((r) => r.text || r.error))
			return false;
		this.prefillVersion++;
		const cleared = undoable ? this.snapshot : null;
		this.invalidate(true);
		this.state.input = "";
		if (cleared)
			this.cleared = {
				input: cleared.input,
				results: cleared.results,
				translatedInput: cleared.translatedInput,
				translatedDirection: cleared.translatedDirection,
			};
		this.publish();
		return true;
	}
	undoClear(id: number): boolean {
		const cleared = this.cleared;
		if (this.disposed || this.state.saving || !cleared || id !== this.generation) return false;
		this.invalidate(false);
		this.state.input = cleared.input;
		this.state.translatedInput = cleared.translatedInput;
		this.state.translatedDirection = cleared.translatedDirection;
		this.state.results = this.state.results.map((current) => {
			const previous = cleared.results.find((result) => result.id === current.id);
			return previous?.status === "success" || previous?.status === "error"
				? previous
				: current;
		});
		this.state.status = this.state.results.some((r) => r.status === "success")
			? "success"
			: this.state.results.some((r) => r.status === "error")
				? "error"
				: "idle";
		this.publish();
		return true;
	}
	async configure(
		input: TranslationSettings,
		{ preserveResults = false }: { preserveResults?: boolean } = {},
	): Promise<void> {
		if (this.disposed) throw new AiError("disposed");
		if (this.state.saving) throw new AiError("busy");
		validateTranslationSettings(input);
		const next = normalizeTranslationSettings(input);
		this.cleared = null;
		this.state.saving = true;
		const saving = (async () => {
			// Let selection requests observe the pending save before persistence begins.
			await Promise.resolve();
			try {
				try {
					await this.deps.persist(normalizeTranslationSettings(next));
				} catch {
					throw new AiError("save-failed");
				}
				if (this.disposed) return;
				this.settings = next;
				if (preserveResults) {
					this.state.error = undefined;
				} else {
					this.history = [];
					this.invalidate(true);
				}
			} finally {
				this.configurationSave = null;
				this.state.saving = false;
				this.publish();
			}
		})();
		this.configurationSave = saving;
		this.publish();
		return saving;
	}
	async swapDirection(): Promise<void> {
		if (this.state.status === "loading" || this.state.saving) return;
		try {
			await this.configure(
				{
					...this.settings,
					direction: this.settings.direction === "zh-en" ? "en-zh" : "zh-en",
				},
				{ preserveResults: true },
			);
		} catch (error) {
			this.state.error = error instanceof AiError ? error.code : "save-failed";
			this.publish();
		}
	}
	async translate(): Promise<void> {
		if (
			this.disposed ||
			this.state.status === "loading" ||
			this.state.saving ||
			!this.state.input.trim()
		)
			return;
		this.invalidate(false);
		const readyIds = new Set(this.state.results.filter((r) => !r.setupIssue).map((r) => r.id));
		if (!this.settings.enabled || readyIds.size === 0) {
			this.state.status = "error";
			this.state.error = "invalid-config";
			this.publish();
			return;
		}
		const settings = normalizeTranslationSettings(this.settings);
		const text = this.state.input;
		this.state.translatedInput = text;
		this.state.translatedDirection = settings.direction;
		const generation = this.generation;
		const controller = new AbortController();
		this.controller = controller;
		const translations = settings.profiles
			.filter((profile) => profile.enabled && readyIds.has(profile.id))
			.map((profile) => ({
				profile,
				signature: this.execution.getSignature(profile.id, settings.direction),
			}));
		this.state.status = "loading";
		this.state.results = this.state.results.map((result) =>
			readyIds.has(result.id) ? { ...result, status: "loading" } : result,
		);
		this.publish();
		await Promise.all(
			translations.map(async ({ profile, signature }) => {
				const key = JSON.stringify([signature, text]);
				try {
					let output = this.cache.get(key);
					if (output) {
						this.cache.delete(key);
						this.cache.set(key, output);
					} else {
						output = await this.execution.translate(text, {
							profileId: profile.id,
							direction: settings.direction,
							expectedSignature: signature,
							signal: controller.signal,
						});
						if (generation !== this.generation || this.disposed) return;
						this.cache.set(key, output);
						if (this.cache.size > 30)
							this.cache.delete(this.cache.keys().next().value!);
					}
					if (generation !== this.generation || this.disposed) return;
					this.updateResult(profile.id, { ...output, status: "success" });
				} catch (error) {
					if (generation !== this.generation || this.disposed) return;
					this.updateResult(profile.id, {
						status: "error",
						error: aiFailureCode(error),
					});
				}
			}),
		);
		if (generation !== this.generation || this.disposed) return;
		this.controller = null;
		this.state.status = this.deriveStatus();
		if (this.state.status === "success") {
			this.recordHistory(text, settings.direction, this.state.results);
		}
		this.publish();
	}
	async retryResult(id: string): Promise<void> {
		if (this.disposed || this.state.saving || this.state.status === "loading") return;
		const result = this.state.results.find((candidate) => candidate.id === id);
		const profile = this.settings.profiles.find(
			(candidate) => candidate.id === id && candidate.enabled,
		);
		if (!result || result.status !== "error" || result.setupIssue || !profile) return;
		const text = this.state.translatedInput || this.state.input;
		if (!text.trim()) return;
		const direction = this.state.translatedDirection;
		const generation = this.generation;
		const controller = new AbortController();
		this.controller = controller;
		this.state.error = undefined;
		this.state.status = "loading";
		this.state.results = this.state.results.map((current) =>
			current.id === id ? { ...current, status: "loading", error: undefined } : current,
		);
		this.publish();
		try {
			const signature = this.execution.getSignature(profile.id, direction);
			const key = JSON.stringify([signature, text]);
			let output = this.cache.get(key);
			if (output) {
				this.cache.delete(key);
				this.cache.set(key, output);
			} else {
				output = await this.execution.translate(text, {
					profileId: profile.id,
					direction,
					expectedSignature: signature,
					signal: controller.signal,
				});
				if (generation !== this.generation || this.disposed) return;
				this.cache.set(key, output);
				if (this.cache.size > 30) this.cache.delete(this.cache.keys().next().value!);
			}
			if (generation !== this.generation || this.disposed) return;
			this.updateResult(id, { ...output, status: "success", error: undefined });
		} catch (error) {
			if (generation !== this.generation || this.disposed) return;
			this.updateResult(id, { status: "error", error: aiFailureCode(error) });
		} finally {
			if (generation === this.generation && !this.disposed) {
				this.controller = null;
				this.state.status = this.deriveStatus();
				if (this.state.status === "success") {
					this.recordHistory(text, direction, this.state.results);
				}
				this.publish();
			}
		}
	}
	restoreHistory(id: number): boolean {
		if (this.disposed || this.state.saving || this.state.status === "loading") return false;
		const entry = this.history.find((item) => item.id === id);
		if (!entry) return false;
		this.prefillVersion++;
		this.invalidate(false);
		this.settings = { ...this.settings, direction: entry.direction };
		this.state.input = entry.input;
		this.state.translatedInput = entry.input;
		this.state.translatedDirection = entry.direction;
		this.state.results = this.state.results.map((current) => {
			if (current.setupIssue) return current;
			const saved = entry.results.find((result) => result.id === current.id);
			return saved?.status === "success" || saved?.status === "error"
				? { ...current, ...saved }
				: current;
		});
		this.state.status = this.deriveStatus();
		this.publish();
		return true;
	}
	clearHistory(): void {
		if (this.disposed || this.history.length === 0) return;
		this.history = [];
		this.publish();
	}
	dispose(): void {
		this.disposed = true;
		this.unsubscribe();
		this.history = [];
		this.clear();
		this.listeners.clear();
	}
	private recordHistory(
		input: string,
		direction: TranslationSettings["direction"],
		results: readonly TranslationResultState[],
	): void {
		const trimmed = input.trim();
		if (!trimmed) return;
		const frozenResults = Object.freeze(
			results.map((result) =>
				Object.freeze({
					...result,
					usage: result.usage ? Object.freeze({ ...result.usage }) : result.usage,
				}),
			),
		);
		const existingIndex = this.history.findIndex(
			(item) => item.input === input && item.direction === direction,
		);
		const id = existingIndex >= 0 ? this.history[existingIndex]!.id : ++this.historySeq;
		const nextEntry: TranslationHistoryItem = Object.freeze({
			id,
			input,
			direction,
			results: frozenResults,
		});
		const remaining = this.history.filter(
			(item) => !(item.input === input && item.direction === direction),
		);
		this.history = [nextEntry, ...remaining].slice(0, MAX_HISTORY_ITEMS);
	}
	private invalidate(clearCache: boolean): void {
		this.generation++;
		this.cleared = null;
		this.controller?.abort();
		this.controller = null;
		if (clearCache) this.cache.clear();
		this.state.status = "idle";
		this.state.error = undefined;
		this.state.translatedInput = "";
		this.state.translatedDirection = this.settings.direction;
		this.replaceResults();
	}
	private deriveStatus(): TranslationSnapshot["status"] {
		if (this.state.results.some((result) => result.status === "success")) return "success";
		if (this.state.results.some((result) => result.status === "error")) return "error";
		return "idle";
	}
	/** Resolves each profile against the shared engine registry (ADR-0016). */
	private replaceResults(): void {
		const engines = this.ai.getSnapshot().settings.engines;
		this.state.results = this.settings.profiles
			.filter((profile) => profile.enabled)
			.map((profile) => {
				const engine = engines.find((candidate) => candidate.id === profile.engineId);
				let setupIssue: TranslationResultState["setupIssue"];
				// An ASR engine can never translate; a stale reference is an engine setup
				// issue and no other engine is substituted.
				if (!engine || engine.kind === "asr") {
					setupIssue = "engineSetup";
				} else {
					try {
						validateEngine(engine);
					} catch {
						setupIssue = "engineSetup";
					}
				}
				return {
					id: profile.id,
					name: profile.name,
					text: "",
					status: "idle",
					model: engine?.kind === "llm" ? engine.model : "",
					provider: engine?.provider ?? "",
					...(setupIssue ? { setupIssue } : {}),
				};
			});
	}
	private updateResult(id: string, patch: Partial<TranslationResultState>): void {
		this.state.results = this.state.results.map((result) =>
			result.id === id ? { ...result, ...patch } : result,
		);
		this.publish();
	}
	private publish(): void {
		const settings = normalizeTranslationSettings(this.settings);
		settings.profiles.forEach(Object.freeze);
		Object.freeze(settings.profiles);
		Object.freeze(settings);
		const hasResults = this.state.results.some(
			(result) => result.status === "success" || result.status === "error",
		);
		const stale =
			hasResults &&
			(this.state.input !== this.state.translatedInput ||
				settings.direction !== this.state.translatedDirection);
		this.snapshot = Object.freeze({
			...this.state,
			stale,
			settings,
			clearUndoId: this.cleared && !this.state.saving ? this.generation : null,
			history: Object.freeze([...this.history]),
			results: Object.freeze(
				this.state.results.map((result) =>
					Object.freeze({
						...result,
						usage: result.usage ? Object.freeze({ ...result.usage }) : result.usage,
					}),
				),
			),
		});
		for (const listener of this.listeners) {
			try {
				listener();
			} catch {
				/* Observers cannot invalidate state. */
			}
		}
	}
}
