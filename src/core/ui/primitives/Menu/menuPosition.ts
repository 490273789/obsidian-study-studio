export interface FloatingMenuRect {
	top: number;
	bottom: number;
	left: number;
	right: number;
	width: number;
	height: number;
}

export interface FloatingMenuSize {
	width: number;
	height: number;
}

export interface FloatingMenuPositionInput {
	anchor: FloatingMenuRect;
	menu: FloatingMenuSize;
	viewport: FloatingMenuSize;
	align: "start" | "end";
	gap?: number;
	dir?: "ltr" | "rtl";
}

export interface FloatingMenuPosition {
	top: number;
	left: number;
	side: "top" | "bottom";
	maxHeight: number;
}

const MIN_VIEWPORT_MENU_HEIGHT = 120;

/** Computes collision-aware fixed coordinates and maxHeight for a portaled menu. */
export function computeFloatingMenuPosition({
	anchor,
	menu,
	viewport,
	align,
	gap = 6,
	dir = "ltr",
}: FloatingMenuPositionInput): FloatingMenuPosition {
	const spaceBelow = Math.max(0, viewport.height - anchor.bottom - gap * 2);
	const spaceAbove = Math.max(0, anchor.top - gap * 2);

	let side: "top" | "bottom";
	let top: number;
	let maxHeight: number;

	if (menu.height <= spaceBelow) {
		side = "bottom";
		top = anchor.bottom + gap;
		maxHeight = Math.max(MIN_VIEWPORT_MENU_HEIGHT, viewport.height - top - gap);
	} else if (menu.height <= spaceAbove) {
		side = "top";
		top = anchor.top - gap - menu.height;
		maxHeight = Math.max(MIN_VIEWPORT_MENU_HEIGHT, anchor.top - gap * 2);
	} else if (spaceBelow >= spaceAbove) {
		side = "bottom";
		top = anchor.bottom + gap;
		maxHeight = Math.max(MIN_VIEWPORT_MENU_HEIGHT, viewport.height - top - gap);
	} else {
		side = "top";
		maxHeight = Math.max(MIN_VIEWPORT_MENU_HEIGHT, anchor.top - gap * 2);
		top = Math.max(gap, anchor.top - gap - Math.min(menu.height, maxHeight));
	}

	const alignRight = (align === "end") !== (dir === "rtl");
	const rawLeft = alignRight ? anchor.right - menu.width : anchor.left;
	const maxLeft = Math.max(gap, viewport.width - menu.width - gap);
	const left = Math.max(gap, Math.min(rawLeft, maxLeft));

	return { top, left, side, maxHeight };
}

/** Finds the next enabled item index matching a single printable character. */
export function findTypeaheadMatchIndex(
	labels: readonly string[],
	currentIndex: number,
	key: string,
): number {
	if (key.length !== 1 || key.trim().length !== 1 || labels.length === 0) return -1;
	const needle = key.toLowerCase();
	const start = currentIndex >= 0 ? currentIndex + 1 : 0;
	for (let offset = 0; offset < labels.length; offset += 1) {
		const index = (start + offset) % labels.length;
		const normalized = labels[index]?.trim().toLowerCase();
		if (normalized?.startsWith(needle)) return index;
	}
	return -1;
}
