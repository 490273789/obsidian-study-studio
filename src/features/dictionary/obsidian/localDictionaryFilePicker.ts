type LocalDictionaryPickerKind = "files" | "folder";

/**
 * Open the browser-backed picker in Obsidian's currently active document.
 *
 * Obsidian can render settings in a secondary window. Using the module's
 * global `document` creates the input in the main window instead, so Electron
 * rejects its synthetic click because the user activation belongs to another
 * document.
 */
export function pickLocalDictionaryFiles(
	kind: LocalDictionaryPickerKind,
	label: string,
	document: Document = activeDocument,
): Promise<File[]> {
	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.multiple = true;
		input.style.display = "none";
		input.setAttribute("aria-label", label);
		if (kind === "folder") input.setAttribute("webkitdirectory", "");
		else input.accept = ".eudic,.mdx,.mdd,.css,.js";
		const finish = (files: File[]): void => {
			input.remove();
			resolve(files);
		};
		input.addEventListener("change", () => finish([...(input.files ?? [])]), {
			once: true,
		});
		input.addEventListener("cancel", () => finish([]), { once: true });
		document.body.append(input);
		input.click();
	});
}

interface DesktopDialog {
	showOpenDialog(options: {
		title: string;
		properties: string[];
		defaultPath?: string;
	}): Promise<{ canceled: boolean; filePaths: string[] }>;
}

/** Unlike webkitdirectory, the native picker can return an empty destination directory. */
export async function pickDictionaryDestination(
	title: string,
	previous: string,
	document: Document = activeDocument,
): Promise<string | null> {
	const load = (document.defaultView as (Window & { require?: (id: string) => unknown }) | null)
		?.require;
	if (!load) throw new Error("Desktop folder picker unavailable");
	const electron = load("electron") as { remote?: { dialog: DesktopDialog } };
	const { dialog } = electron.remote ?? (load("@electron/remote") as { dialog: DesktopDialog });
	const result = await dialog.showOpenDialog({
		title,
		properties: ["openDirectory", "createDirectory"],
		...(previous ? { defaultPath: previous } : {}),
	});
	return result.canceled ? null : (result.filePaths[0] ?? null);
}
