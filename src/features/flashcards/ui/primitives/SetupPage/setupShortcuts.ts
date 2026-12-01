import { acceptsShortcutKey } from "../../shortcutSurface";

/** Setup shortcuts belong only to the focused page in its owning document. */
export function handleSetupKeyDown(
	event: KeyboardEvent,
	root: HTMLElement,
	start: () => void,
	disabled: boolean,
): void {
	if (event.code !== "Space" && event.key !== " ") return;
	if (!acceptsShortcutKey(event, root)) return;
	event.preventDefault();
	if (!event.repeat && !disabled) start();
}
