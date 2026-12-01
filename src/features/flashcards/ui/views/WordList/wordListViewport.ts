import type { WordListItem } from "../../../domain/wordList/wordListPresentationModel";
import {
	browserWordListViewportDom,
	type WordListViewportDomAdapter,
	type WordListViewportDomMount,
} from "./wordListViewportDom";

const DEFAULT_ROW_HEIGHT = 118;
const DEFAULT_ROW_GAP = 12;
const OVERSCAN_ROWS = 8;

export interface WordListViewportRow {
	readonly item: Readonly<WordListItem>;
	readonly index: number;
	readonly top: number;
	readonly height: number;
}

interface WordListViewportSnapshot {
	readonly rows: readonly WordListViewportRow[];
	readonly totalHeight: number;
}

/** One view's measurements, geometry and resource lifetime behind one snapshot. */
export class WordListViewport {
	private items: readonly WordListItem[] = [];
	private readonly itemSnapshots = new WeakMap<WordListItem, Readonly<WordListItem>>();
	private readonly heights = new Map<string, number>();
	private readonly elements = new Map<string, HTMLElement>();
	private readonly elementIds = new WeakMap<HTMLElement, string>();
	private readonly rowRefs = new Map<string, (element: HTMLDivElement | null) => void>();
	private readonly dirtyRows = new Set<string>();
	private readonly listeners = new Set<() => void>();
	private scroll: HTMLElement | null = null;
	private list: HTMLElement | null = null;
	private activeLease: object | null = null;
	private dom: WordListViewportDomMount | null = null;
	private cancelFrame: (() => void) | null = null;
	private frameToken: object | null = null;
	private width = 0;
	private height = DEFAULT_ROW_HEIGHT * 10;
	private scrollTop = 0;
	private gap = DEFAULT_ROW_GAP;
	private indices = new Map<string, number>();
	// Fenwick tree of differences from the estimated height. A measurement changes
	// the offsets of later rows without rebuilding their presentation objects.
	private heightDeltas = new Float64Array(1);
	private snapshot: WordListViewportSnapshot = Object.freeze({
		rows: Object.freeze([]),
		totalHeight: 0,
	});

	constructor(
		items: readonly WordListItem[],
		private readonly adapter: WordListViewportDomAdapter = browserWordListViewportDom,
	) {
		this.setItems(items);
	}

	getSnapshot = (): WordListViewportSnapshot => this.snapshot;
	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	readonly refs = {
		scroll: (element: HTMLDivElement | null): void => {
			if (element === this.scroll) return;
			this.disconnect();
			this.scroll = element;
			this.connect();
		},
		list: (element: HTMLDivElement | null): void => {
			if (element === this.list) return;
			this.disconnect();
			this.list = element;
			this.connect();
		},
		row: (id: string): ((element: HTMLDivElement | null) => void) => {
			const existing = this.rowRefs.get(id);
			if (existing) return existing;
			const ref = (element: HTMLDivElement | null): void => {
				if (element) this.rowRefs.set(id, ref);
				else {
					if (this.rowRefs.get(id) !== ref) return;
					this.rowRefs.delete(id);
				}
				this.attachRow(id, element);
			};
			this.rowRefs.set(id, ref);
			return ref;
		},
	};

	/** Reversible setup/cleanup, including React's development setup replay. */
	mount(): () => void {
		this.disconnect();
		const lease = {};
		this.activeLease = lease;
		this.connect();
		return () => {
			if (this.activeLease !== lease) return;
			this.activeLease = null;
			this.disconnect();
		};
	}

	setItems(items: readonly WordListItem[]): void {
		if (items === this.items) return;
		const indices = new Map<string, number>();
		this.heightDeltas = new Float64Array(items.length + 1);
		items.forEach((item, index) => {
			indices.set(item.id, index);
			const previousIndex = this.indices.get(item.id);
			if (previousIndex === undefined || this.items[previousIndex] !== item) {
				this.heights.delete(item.id);
				if (this.elements.has(item.id)) this.dirtyRows.add(item.id);
			}
			if (!this.itemSnapshots.has(item)) {
				this.itemSnapshots.set(item, Object.freeze({ ...item }));
			}
			const measured = this.heights.get(item.id);
			if (measured !== undefined) this.addHeightDelta(index, measured - DEFAULT_ROW_HEIGHT);
		});
		for (const id of this.indices.keys()) {
			if (indices.has(id)) continue;
			this.heights.delete(id);
			this.attachRow(id, null);
			this.rowRefs.delete(id);
		}
		this.indices = indices;
		this.items = items;
		this.publish();
		this.schedule();
	}

	private attachRow(id: string, element: HTMLElement | null): void {
		const previous = this.elements.get(id);
		if (previous === element) return;
		if (previous) {
			this.dom?.unobserveRow(previous);
			this.elementIds.delete(previous);
			this.elements.delete(id);
		}
		this.dirtyRows.delete(id);
		if (!element) return;
		this.elements.set(id, element);
		this.elementIds.set(element, id);
		this.dom?.observeRow(element);
		this.dirtyRows.add(id);
		this.schedule();
	}

	private connect(): void {
		if (!this.activeLease || !this.scroll || !this.list || this.dom) return;
		const dom = this.adapter.mount(this.scroll, this.list, {
			viewport: () => {
				if (this.dom === dom) this.schedule();
			},
			row: (element) => {
				if (this.dom !== dom) return;
				const id = this.elementIds.get(element);
				if (id === undefined) return;
				this.dirtyRows.add(id);
				this.schedule();
			},
		});
		this.dom = dom;
		for (const [id, element] of this.elements) {
			dom.observeRow(element);
			this.dirtyRows.add(id);
		}
		this.schedule();
	}

	private disconnect(): void {
		this.frameToken = null;
		this.cancelFrame?.();
		this.cancelFrame = null;
		const dom = this.dom;
		this.dom = null;
		dom?.dispose();
		this.dirtyRows.clear();
	}

	private schedule(): void {
		const dom = this.dom;
		if (!dom || this.frameToken) return;
		const token = {};
		this.frameToken = token;
		this.cancelFrame = dom.requestFrame(() => {
			if (this.dom !== dom || this.frameToken !== token) return;
			this.frameToken = null;
			this.cancelFrame = null;
			this.flush(dom);
		});
	}

	private flush(dom: WordListViewportDomMount): void {
		const viewport = dom.readViewport();
		if (viewport.width !== this.width) {
			this.width = viewport.width;
			this.heights.clear();
			this.heightDeltas.fill(0);
			for (const id of this.elements.keys()) this.dirtyRows.add(id);
		}
		if (
			Number.isFinite(viewport.gap) &&
			viewport.gap >= 0 &&
			Math.abs(this.gap - viewport.gap) > 0.5
		) {
			this.gap = viewport.gap;
		}
		this.height = viewport.height;
		this.scrollTop = viewport.scrollTop;
		// Read at flush time: no queued height from an old width or detached node survives.
		for (const id of this.dirtyRows) {
			const element = this.elements.get(id);
			const index = this.indices.get(id);
			if (!element || index === undefined) continue;
			const measured = dom.readHeight(element);
			if (!Number.isFinite(measured) || measured <= 0) continue;
			const previous = this.heights.get(id);
			if (previous !== undefined && Math.abs(previous - measured) <= 1) continue;
			this.heights.set(id, measured);
			this.addHeightDelta(index, measured - (previous ?? DEFAULT_ROW_HEIGHT));
		}
		this.dirtyRows.clear();
		this.publish();
	}

	private addHeightDelta(index: number, delta: number): void {
		for (let i = index + 1; i < this.heightDeltas.length; i += i & -i) {
			this.heightDeltas[i] = this.heightDeltas[i]! + delta;
		}
	}

	private rowTop(index: number): number {
		let top = index * (DEFAULT_ROW_HEIGHT + this.gap);
		for (let i = index; i > 0; i -= i & -i) top += this.heightDeltas[i]!;
		return top;
	}

	private publish(): void {
		const overscan = (DEFAULT_ROW_HEIGHT + this.gap) * OVERSCAN_ROWS;
		const minTop = this.scrollTop - overscan;
		const maxTop = this.scrollTop + this.height + overscan;
		let low = 0;
		let high = this.items.length;
		while (low < high) {
			const middle = Math.floor((low + high) / 2);
			if (this.rowTop(middle + 1) - this.gap >= minTop) high = middle;
			else low = middle + 1;
		}

		const rows: WordListViewportRow[] = [];
		let top = this.rowTop(low);
		const previousStart = this.snapshot.rows[0]?.index ?? 0;
		for (let index = low; index < this.items.length && top <= maxTop; index++) {
			const source = this.items[index]!;
			const item = this.itemSnapshots.get(source)!;
			const height = this.heights.get(source.id) ?? DEFAULT_ROW_HEIGHT;
			const previous = this.snapshot.rows[index - previousStart];
			rows.push(
				previous?.item === item && previous.top === top && previous.height === height
					? previous
					: Object.freeze({ item, index, top, height }),
			);
			top += height + this.gap;
		}
		const totalHeight = Math.max(0, this.rowTop(this.items.length) - this.gap);
		if (
			totalHeight === this.snapshot.totalHeight &&
			rows.length === this.snapshot.rows.length &&
			rows.every((row, i) => row === this.snapshot.rows[i])
		)
			return;
		this.snapshot = Object.freeze({ rows: Object.freeze(rows), totalHeight });
		for (const listener of this.listeners) listener();
	}
}
