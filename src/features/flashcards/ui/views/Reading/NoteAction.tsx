import { useState, useRef } from "react";
import { FlashcardButton as Button } from "../../../../../core/ui/primitives/Button";
import { FlashcardSelect } from "../../../../../core/ui/primitives/Select";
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
	const [needsConfirm, setNeedsConfirm] = useState(false);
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
					setNeedsConfirm(true);
					return;
				}
			}
			const path = await host.notes.save(folder, article);
			setSaved(path);
			setNeedsConfirm(false);
			void host.remember({ folder }).catch(() => host.notify(t.preferencesFailed));
		} catch {
			host.notify(t.saveFailed);
			const refreshed = host.notes.folders();
			setFolders(refreshed);
			if (!saved && (!host.prefs.folder || !refreshed.includes(folder))) {
				setNeedsConfirm(true);
			}
		} finally {
			lock.current = false;
			setBusy(false);
		}
	}
	return (
		<div className={needsConfirm && !saved ? styles.noteAction : styles.noteActionInline}>
			<div className={styles.row}>
				{!saved && folders.length > 0 && (
					<label className={styles.folderField}>
						<span>{t.folder}</span>
						<FlashcardSelect value={folder} onChange={(e) => setFolder(e.target.value)}>
							{folders.map((path) => (
								<option key={path} value={path}>
									{path}
								</option>
							))}
						</FlashcardSelect>
					</label>
				)}
				<Button
					size="sm"
					variant={needsConfirm && !saved ? "secondary" : "neutral"}
					loading={busy}
					onClick={() => void save()}
				>
					{saved ? t.saved : needsConfirm ? t.saveConfirm : t.save}
				</Button>
				{needsConfirm && !saved && (
					<Button
						size="sm"
						variant="ghost"
						disabled={busy}
						onClick={() => {
							setNeedsConfirm(false);
							setFolders([]);
						}}
					>
						{t.cancel}
					</Button>
				)}
			</div>
			{needsConfirm && !saved && (
				<output className={styles.statusNote}>{t.chooseFolder}</output>
			)}
		</div>
	);
}
