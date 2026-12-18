import { useState } from "react";
import { FlashcardButton as Button } from "../../../../../core/ui/primitives/Button";

import type { ReadingWord } from "../../../domain/reading/words";
import type { ReadingStrings } from "../../../strings/reading";
import styles from "./Reading.module.scss";

export function WordPicker({
	words,
	selected,
	onChange,
	t,
}: {
	words: ReadingWord[];
	selected: ReadingWord[];
	onChange: (value: ReadingWord[]) => void;
	t: ReadingStrings;
}) {
	const [query, setQuery] = useState("");
	const [limit, setLimit] = useState(40);
	const filtered = words.filter((w) =>
		(w.word + " " + w.meaning).toLowerCase().includes(query.trim().toLowerCase()),
	);
	return (
		<div className={styles.stack}>
			<div className={styles.row}>
				<input
					type="search"
					aria-label={t.search}
					placeholder={t.search}
					value={query}
					onChange={(event) => {
						setQuery(event.target.value);
						setLimit(40);
					}}
				/>
				<Button size="sm" onClick={() => onChange([])}>
					{t.clear}
				</Button>
			</div>
			<div className={styles.list}>
				{filtered.slice(0, limit).map((w) => {
					const active = selected.find((s) => s.id === w.id);
					return (
						<div className={styles.item} key={w.id}>
							<label>
								<input
									type="checkbox"
									checked={!!active}
									onChange={() =>
										onChange(
											active
												? selected.filter((s) => s !== active)
												: [...selected, w],
										)
									}
								/>
								{w.word}
							</label>
							{active ? (
								<input
									aria-label={t.sense + " · " + w.word}
									maxLength={100}
									value={active.meaning}
									placeholder={t.common}
									onChange={(e) =>
										onChange(
											selected.map((s) =>
												s === active
													? {
															...s,
															sourceMeaning:
																s.sourceMeaning ?? s.meaning,
															meaning: e.target.value,
														}
													: s,
											),
										)
									}
								/>
							) : (
								<span>{w.meaning || t.common}</span>
							)}
						</div>
					);
				})}
				{limit < filtered.length && (
					<Button size="sm" onClick={() => setLimit(limit + 40)}>
						{t.more}
					</Button>
				)}
			</div>
		</div>
	);
}
