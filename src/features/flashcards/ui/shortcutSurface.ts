const CONTROLS = [
	"input",
	"textarea",
	"select",
	"button",
	"a[href]",
	"summary",
	"audio[controls]",
	"video[controls]",
	'[tabindex]:not([tabindex="-1"])',
	'[role="button"]',
	'[role="link"]',
	'[role="textbox"]',
	'[role="combobox"]',
	'[role="listbox"]',
	'[role="slider"]',
	'[role="spinbutton"]',
	'[role="checkbox"]',
	'[role="radio"]',
	'[role="switch"]',
	'[role="menu"]',
	'[role="menuitem"]',
].join(", ");
const EDITABLE_CONTROLS = [
	"input",
	"textarea",
	"select",
	'[role="textbox"]',
	'[role="combobox"]',
	'[role="listbox"]',
].join(", ");
const HIDDEN = '[hidden], [inert], [aria-hidden="true"]';
const MODALS = 'dialog[open], [aria-modal="true"]:not([aria-hidden="true"]), .modal-container';

export function isEditableElement(target: Element | null, root: HTMLElement): boolean {
	for (let el = target; el && el !== root; el = el.parentElement) {
		if ((el as HTMLElement).isContentEditable || el.matches(EDITABLE_CONTROLS)) return true;
	}
	return false;
}

export function isEditableEvent(event: Event, root: HTMLElement): boolean {
	for (const target of event.composedPath()) {
		if (target === root) break;
		if ((target as Node).nodeType === 1 && isEditableElement(target as Element, root))
			return true;
	}
	return false;
}

export function isControlElement(target: Element | null, root: HTMLElement): boolean {
	for (let el = target; el && el !== root; el = el.parentElement) {
		if ((el as HTMLElement).isContentEditable || el.matches(CONTROLS)) return true;
	}
	return false;
}

export function isControlEvent(event: Event, root: HTMLElement): boolean {
	// Use the owning document's elements, including composed paths from embedded content.
	for (const target of event.composedPath()) {
		if (target === root) break;
		if ((target as Node).nodeType === 1 && isControlElement(target as Element, root))
			return true;
	}
	return false;
}

export function isShortcutSurfaceBlocked(root: HTMLElement): boolean {
	return (
		!root.isConnected || !!root.closest(HIDDEN) || !!root.ownerDocument.querySelector(MODALS)
	);
}

export function acceptsShortcutKey(event: KeyboardEvent, root: HTMLElement): boolean {
	const allowedByFocus =
		event.code === "Escape" ? !isEditableEvent(event, root) : !isControlEvent(event, root);
	return (
		!event.defaultPrevented &&
		!event.isComposing &&
		event.keyCode !== 229 &&
		!event.ctrlKey &&
		!event.altKey &&
		!event.metaKey &&
		!event.shiftKey &&
		!isShortcutSurfaceBlocked(root) &&
		root.contains(root.ownerDocument.activeElement) &&
		allowedByFocus
	);
}
