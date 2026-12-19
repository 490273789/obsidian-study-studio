import { FlashcardSelect } from "../../../../../core/ui/primitives/Select";
import type { DeckHome } from "../../../domain/decks/deckHome";
import { deckWords } from "../../../domain/reading/group";
import { levels, topics, type Level, type Topic } from "../../../domain/reading/preferences";

import type { ReadingWord } from "../../../domain/reading/words";
import type { ReadingStrings } from "../../../strings/reading";
import { WordPicker } from "./WordPicker";
import styles from "./Reading.module.scss";

export interface ReadingDraft {
	deck: string;
	choices: ReadingWord[];
	selected: ReadingWord[];
	level: Level;
	topic: Topic | "";
}
interface Props {
	source: "manual" | "daily" | "study";
	draft: ReadingDraft;
	fallback: boolean;
	home: DeckHome;
	busy: boolean;
	onChange: (patch: Partial<ReadingDraft>) => void;
	t: ReadingStrings;
}
export function ReadingSetup({ source, draft, fallback, home, busy, onChange, t }: Props) {
	const { deck, choices, selected, level, topic } = draft;
	const daily = source === "daily";
	return (
		<div className={styles.stack}>
			<div className={styles.filters}>
				{daily && (
					<label>
						{t.deck}{" "}
						<FlashcardSelect
							disabled={busy}
							value={deck}
							onChange={(e) => {
								const choices = deckWords(home, e.target.value, true);
								onChange({ deck: e.target.value, choices, selected: choices });
							}}
						>
							<option value="">{t.all}</option>
							{home.getSnapshot().decks.map((d) => (
								<option key={d.id} value={d.id}>
									{d.name}
								</option>
							))}
						</FlashcardSelect>
					</label>
				)}
				<label>
					{t.level}{" "}
					<FlashcardSelect
						disabled={busy}
						value={level}
						onChange={(e) => {
							onChange({ level: e.target.value as Level });
						}}
					>
						{levels.map((l) => (
							<option key={l}>{l}</option>
						))}
					</FlashcardSelect>
				</label>
				<label>
					{t.topic}{" "}
					<FlashcardSelect
						disabled={busy}
						value={topic}
						onChange={(e) => {
							onChange({ topic: e.target.value as Topic | "" });
						}}
					>
						<option value="">{t.rotate}</option>
						{topics.map((v, i) => (
							<option key={v} value={v}>
								{t.topics[i]}
							</option>
						))}
					</FlashcardSelect>
				</label>
			</div>
			{!daily && <strong>{t.hint}</strong>}
			{choices.length > 0 && selected.some((w) => !w.meaning.trim()) && (
				<small>{t.common}</small>
			)}
			{fallback && <span>{t.fallback}</span>}
			{!choices.length ? (
				<span>{daily ? t.empty : t.none}</span>
			) : (
				<details open={source === "manual" || undefined}>
					<summary>
						{daily
							? t.candidates(selected.length)
							: `${t.choose} · ${t.selected} ${selected.length} / ${choices.length}`}
					</summary>
					<fieldset className={styles.field} disabled={busy}>
						<WordPicker
							words={choices}
							selected={selected}
							onChange={(selected) => onChange({ selected })}
							t={t}
						/>
					</fieldset>
				</details>
			)}
			{!daily && selected.length > 0 && selected.length < 5 && <span>{t.fewer}</span>}
			{!daily && selected.length > 10 && <span>{t.many}</span>}
			{daily ? (
				<div className={styles.disclosure}>
					<small>{t.sends}</small>
					<details>
						<summary>{t.checkDetails}</summary>
						<small>{t.checkInfo}</small>
					</details>
				</div>
			) : (
				<small>{t.privacy}</small>
			)}
		</div>
	);
}
