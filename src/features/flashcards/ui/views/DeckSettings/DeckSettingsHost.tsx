import React, { useCallback, useEffect, useSyncExternalStore } from "react";
import type { DeckHome } from "../../../domain/decks/deckHome";
import { DeckSettingsModal } from "./DeckSettingsModal";

export interface DeckSettingsHostProps {
	deckHome: DeckHome;
	ownerId: string;
	onOpenSourceFile: (filePath: string) => void;
	onRequestMigration: (deckId: string) => Promise<boolean>;
	onDismissed: () => void;
}

/**
 * Single modal host for deck settings across all flashcard routes.
 * Subscribes to `deckHome` only while this view owns an open deck-settings flow;
 * unmounting once the draft clears lets `DeckHome` defer home snapshot rebuilds
 * while an active study, practice, spelling, or challenge session runs.
 */
export const DeckSettingsHost = React.memo(function DeckSettingsHost({
	deckHome,
	ownerId,
	onOpenSourceFile,
	onRequestMigration,
	onDismissed,
}: DeckSettingsHostProps) {
	const subscribe = useCallback(
		(listener: () => void) => deckHome.subscribe(listener),
		[deckHome],
	);
	const readSnapshot = useCallback(() => deckHome.getSnapshot(), [deckHome]);
	const snapshot = useSyncExternalStore(subscribe, readSnapshot, readSnapshot);

	const draft = snapshot.settingsDraft?.ownerId === ownerId ? snapshot.settingsDraft : null;

	useEffect(() => {
		if (draft === null) {
			onDismissed();
		}
	}, [draft, onDismissed]);

	if (!draft) return null;

	const isSaving =
		snapshot.mutation.kind === "saving-settings" && snapshot.mutation.deckId === draft.deckId;
	const isMigratingIdentity =
		snapshot.mutation.kind === "preparing-migration" ||
		snapshot.mutation.kind === "awaiting-confirmation" ||
		snapshot.mutation.kind === "migrating";

	return (
		<DeckSettingsModal
			draft={draft}
			isSaving={isSaving}
			isMigratingIdentity={isMigratingIdentity}
			onChange={(change) => {
				void deckHome.act({ kind: "change-settings", ownerId, change });
			}}
			onSave={async () => {
				await deckHome.act({ kind: "save-settings", ownerId });
			}}
			onOpenSourceFile={() => onOpenSourceFile(draft.filePath)}
			onMigrateIdentity={() => onRequestMigration(draft.deckId)}
			onClose={() => {
				void deckHome.act({ kind: "cancel-settings", ownerId });
			}}
		/>
	);
});
