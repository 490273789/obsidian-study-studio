import { TFile, type App } from "obsidian";
import { expect, it, vi } from "vite-plus/test";
import { formatCardIdentityMarker } from "../../domain/cards/cardFormat";
import { createCardIdentityContinuity } from "../../domain/identity/cardIdentityContinuity";
import { createObsidianContinuitySourceStore } from "../continuityAdapters";

vi.mock("obsidian", () => ({ TFile: class {} }));

function fixture(count = 3) {
	const files = Array.from({ length: count }, (_, i) =>
		Object.assign(new TFile(), {
			path: i + ".md",
			basename: String(i),
			stat: { size: 500, mtime: 1, ctime: 1 },
		}),
	);
	const target = files[0]!;
	const handlers = new Map<string, (file: TFile) => void>();
	const notify = (event: string, file: TFile) => handlers.get(event)?.(file);
	const text = (id: number) =>
		"#wordTag\n" +
		Array.from(
			{ length: 5 },
			(_, i) =>
				formatCardIdentityMarker(
					"550e8400-e29b-41d4-a716-" + String(id * 5 + i).padStart(12, "0"),
				) + "\nword\n??\n释义\n;;\n",
		).join("");
	const source = text(0);
	const edits = new Map<TFile, string>();
	let duringRead: ((file: TFile) => void) | undefined;
	let reads = 0;
	const vault = {
		getMarkdownFiles: () => files,
		getAbstractFileByPath: () => target,
		on: (event: string, handler: (file: TFile) => void) => {
			handlers.set(event, handler);
			return event;
		},
		offref: (event: string) => handlers.delete(event),
		read: async (file: TFile) => {
			if (file !== target) reads++;
			const value = edits.get(file) ?? text(Number(file.basename));
			duringRead?.(file);
			return value;
		},
	};
	let dispose = () => {};
	const sources = createObsidianContinuitySourceStore({ vault } as unknown as App, (release) => {
		dispose = release;
	});
	const continuity = createCardIdentityContinuity({
		sources,
		state: {
			load: async () => ({
				configuredTags: ["#wordTag"],
				decks: new Map(),
				continuity: { sources: {}, issues: [], journal: null },
			}),
			commit: vi.fn(),
		},
		createIdentity: vi.fn(),
	});
	return {
		files,
		source,
		notify,
		edits,
		handlers,
		dispose,
		reads: () => reads,
		onRead: (callback?: typeof duringRead) => {
			duringRead = callback;
		},
		prepare: () => continuity.sourceEdits.prepare(target.path, source),
	};
}

it("invalidates same-stat edits, renames, creations and removals outside tagged decks", async () => {
	const f = fixture();
	const other = f.files[1]!;
	expect((await f.prepare()).kind).toBe("ready");
	expect((await f.prepare()).kind).toBe("ready");
	expect(f.reads()).toBe(2);
	f.edits.set(other, f.source.replace("#wordTag", "#other"));
	f.notify("modify", other);
	expect((await f.prepare()).kind).toBe("blocked");
	expect(f.reads()).toBe(3);
	f.edits.delete(other);
	other.path = "renamed.md";
	f.notify("rename", other);
	expect((await f.prepare()).kind).toBe("ready");
	f.edits.set(other, f.source);
	other.stat.mtime++;
	expect((await f.prepare()).kind).toBe("blocked");
	f.files.splice(1, 1);
	f.notify("delete", other);
	expect((await f.prepare()).kind).toBe("ready");
	f.files.push(other);
	f.notify("create", other);
	expect((await f.prepare()).kind).toBe("blocked");
	f.dispose();
	expect(f.handlers.size).toBe(0);
});

it("never trusts a stale in-flight read, including during equal-size edits", async () => {
	const f = fixture();
	const other = f.files[1]!;
	f.onRead((file) => {
		if (file !== other) return;
		f.edits.set(file, f.source);
		f.notify("modify", file);
	});
	expect((await f.prepare()).kind).not.toBe("ready");
	f.onRead();
	expect((await f.prepare()).kind).toBe("blocked");
});

it("checks 100,000 identities across 20,000 notes without rereading unchanged notes", async () => {
	const f = fixture(20000);
	const measure = async () => {
		const start = performance.now();
		expect((await f.prepare()).kind).toBe("ready");
		return Math.round((performance.now() - start) * 10) / 10;
	};
	const coldMs = await measure();
	const coldReads = f.reads();
	const warmMs = await measure();
	const warmReads = f.reads() - coldReads;
	f.notify("modify", f.files[99]!);
	const editMs = await measure();
	const editReads = f.reads() - coldReads - warmReads;
	process.stdout.write(
		JSON.stringify({
			notes: 20000,
			cards: 100000,
			coldMs,
			warmMs,
			editMs,
			coldReads,
			warmReads,
			editReads,
		}) + "\n",
	);
	expect({ coldReads, warmReads, editReads }).toEqual({
		coldReads: 19999,
		warmReads: 0,
		editReads: 1,
	});
	f.dispose();
}, 30000);
