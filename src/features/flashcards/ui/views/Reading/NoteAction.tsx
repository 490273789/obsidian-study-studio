import { useState, useRef } from "react";
import { FlashcardButton as Button } from "../../../../../core/ui/primitives/Button";
import type { Article } from "../../../domain/reading/article";
import type { ReadingStrings } from "../../../strings/reading";
import type { ReadingHost } from "./ReadingEntry";
import styles from "./Reading.module.scss";

export function NoteAction({
	article,
	host,
	t,
}: {
	article: Article;
	host: ReadingHost;
	t: ReadingStrings;
}) {
	const [saved, setSaved] = useState("");
	const [folders, setFolders] = useState<string[]>([]);
	const [folder, setFolder] = useState(host.prefs.folder ?? "/");
	const [busy, setBusy] = useState(false);
	const lock = useRef(false);
	async function save() {
		if (lock.current) return;
		lock.current = true;
		setBusy(true);
		try {
			if (saved) {
				await host.notes.open(saved);
				return;
			}
			if (!folders.length) {
				const options = host.notes.folders();
				setFolders(options);
				if (!host.prefs.folder || !options.includes(folder)) {
					setFolder("/");
					return;
				}
			}
			const path = await host.notes.save(folder, article);
			setSaved(path);
			void host.remember({ folder }).catch(() => host.notify(t.preferencesFailed));
		} catch {
			host.notify(t.saveFailed);
			setFolders(host.notes.folders());
		} finally {
			lock.current = false;
			setBusy(false);
		}
	}
	return (
		<div className={styles.row}>
			{!saved && folders.length > 0 && (
				<label>
					{t.folder}{" "}
					<select value={folder} onChange={(e) => setFolder(e.target.value)}>
						{folders.map((path) => (
							<option key={path}>{path}</option>
						))}
					</select>
				</label>
			)}
			<Button size="sm" loading={busy} onClick={() => void save()}>
				{saved ? t.saved : t.save}
			</Button>
		</div>
	);
}
