import { isShortcutSurfaceBlocked } from "../../shortcutSurface";

/** Setup shortcuts belong only to the focused page in its owning document. */
export function handleSetupKeyDown(
	event: KeyboardEvent,
	root: HTMLElement,
	start: () => void,
	disabled: boolean,
	onBack?: () => void,
): void {
	if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
	if (isShortcutSurfaceBlocked(root) || !root.contains(root.ownerDocument.activeElement)) return;

	if (
		(event.metaKey || event.ctrlKey) &&
		!event.altKey &&
		!event.shiftKey &&
		(event.key === "Enter" || event.code === "Enter")
	) {
		event.preventDefault();
		if (!event.repeat && !disabled) start();
		return;
	}

	if (
		onBack &&
		!event.metaKey &&
		!event.ctrlKey &&
		!event.altKey &&
		!event.shiftKey &&
		(event.key === "Escape" || event.code === "Escape")
	) {
		event.preventDefault();
		if (!event.repeat) onBack();
	}
}

export function getSetupStartShortcutLabel(): string {
	if (typeof navigator !== "undefined") {
		const platform = navigator.platform || navigator.userAgent || "";
		if (/mac|iphone|ipad|ipod/i.test(platform)) {
			return "⌘↵";
		}
	}
	return "Ctrl+↵";
}
