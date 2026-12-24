export interface PluginModalChromeOptions {
	readonly classes?: readonly string[];
	/** Keeps the modal surface opaque even when the plugin glass surface is enabled. */
	readonly opaque?: boolean;
}

/**
 * Applies the shared Study Studio theme root class (`.mod-flashcard`) and optional
 * modifiers to an imperative Obsidian `Modal` / `FuzzySuggestModal` container.
 */
export function attachPluginModalChrome(
	modalEl: Pick<HTMLElement, "classList"> & { addClass?: (...classes: string[]) => void },
	options: PluginModalChromeOptions = {},
): void {
	const classes = ["mod-flashcard"];
	if (options.opaque) classes.push("mod-flashcard--opaque");
	if (options.classes) {
		for (const cls of options.classes) {
			if (cls) classes.push(cls);
		}
	}
	if (typeof modalEl.addClass === "function") {
		modalEl.addClass(...classes);
	} else {
		modalEl.classList?.add(...classes);
	}
}
