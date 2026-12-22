import { createContext, useContext, useState, useRef, useEffect, type ReactNode } from "react";
import { BookOpenText } from "lucide-react";
import type { AiService } from "../../../../../core/ai";
import { FlashcardButton as Button } from "../../../../../core/ui/primitives/Button";
import type { ReadingNotes } from "../../../obsidian/readingNotes";
import type { DeckHome } from "../../../domain/decks/deckHome";
import type {
	SessionLifecycle,
	StudyResultSnapshot,
} from "../../../domain/sessions/sessionLifecycle";
import type { SessionPersistencePort } from "../../../domain/sessions/sessionPersistence";
import type { ReadingPreferences } from "../../../domain/reading/preferences";
import { readingStrings } from "../../../strings/reading";
import { useFlashcardI18n } from "../../../strings/context";
import { ReadingSession } from "../../../domain/reading/readingSession";
import { studyWords, deckWords } from "../../../domain/reading/group";
import { nextTopic } from "../../../domain/reading/preferences";
import { ReadingModal } from "./ReadingModal";

export interface ReadingServices extends Pick<SessionPersistencePort, "getCard"> {
	ai: Pick<AiService, "generate">;
	notes: ReadingNotes;
	remember: (prefs: ReadingPreferences) => Promise<void>;
	openSettings: () => void;
	defaultEngineName?: () => string | null;
	notify: (message: string) => void;
}
export interface ReadingHost extends ReadingServices {
	prefs: ReadingPreferences;
	home: DeckHome;
	lifecycle: SessionLifecycle;
	onOpenWordList?: (deckId: string) => void;
	onOpenStudy?: (deckId: string) => void;
	onCreateDeck?: () => void;
}
export type Source =
	| { kind: "daily" }
	| { kind: "study"; result: StudyResultSnapshot }
	| { kind: "manual"; deckId: string };
const ReadingContext = createContext<{
	launch: (source: Source, quick: boolean) => void;
	open: boolean;
	prefs: ReadingPreferences;
} | null>(null);

export function useReadingOpen() {
	return useContext(ReadingContext)?.open ?? false;
}

// Keep the reader alive when a deck update replaces the page that launched it.
export function ReadingProvider({
	host,
	children,
}: {
	host: ReadingHost | null;
	children: ReactNode;
}) {
	const [open, setOpen] = useState<{
		source: Source;
		session: ReadingSession;
		initial: ReturnType<typeof studyWords>;
	}>();
	const active = useRef<ReadingSession | null>(null);
	useEffect(
		() => () => {
			active.current?.cancel();
			active.current = null;
		},
		[],
	);
	const { language } = useFlashcardI18n();
	const t = readingStrings(language);
	function launch(source: Source, quick: boolean) {
		if (!host || active.current) return;
		const session = new ReadingSession(
			host.ai,
			(prefs) => void host.remember(prefs).catch(() => host.notify(t.preferencesFailed)),
		);
		const initial =
			source.kind === "study"
				? studyWords(host, source.result)
				: {
						words: deckWords(
							host.home,
							source.kind === "manual" ? source.deckId : "",
							source.kind === "daily",
						),
						fallback: false,
					};
		active.current = session;
		setOpen({ source, session, initial });
		if (
			quick &&
			source.kind === "study" &&
			host.prefs.level &&
			!initial.fallback &&
			initial.words.length >= 5
		)
			void session.generate(
				initial.words,
				host.prefs.level,
				nextTopic(host.prefs.topic),
				false,
			);
	}

	return (
		<ReadingContext.Provider value={host ? { launch, open: !!open, prefs: host.prefs } : null}>
			{children}
			{open && host && (
				<ReadingModal
					host={host}
					{...open}
					onClose={() => {
						if (active.current !== open.session) return;
						open.session.cancel();
						active.current = null;
						setOpen(undefined);
					}}
				/>
			)}
		</ReadingContext.Provider>
	);
}

export function ReadingEntry({ source }: { source: Source }) {
	const reader = useContext(ReadingContext);
	const { language } = useFlashcardI18n();
	const t = readingStrings(language);
	if (!reader) return null;
	return (
		<>
			<Button
				size="sm"
				variant={
					source.kind === "study"
						? "secondary"
						: source.kind === "daily"
							? "ghost"
							: "neutral"
				}
				icon={BookOpenText}
				title={source.kind === "daily" ? t.entryHint : undefined}
				onClick={() => reader.launch(source, true)}
			>
				{t[source.kind]}
			</Button>
			{source.kind === "study" && reader.prefs.level && (
				<Button variant="ghost" size="sm" onClick={() => reader.launch(source, false)}>
					{reader.prefs.level} · {t.setup}
				</Button>
			)}
		</>
	);
}
