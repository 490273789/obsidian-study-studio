import { useState } from "react";
import { FlashcardButton as Button } from "../../../../../core/ui/primitives/Button";
import { FlashcardCheckbox } from "../../../../../core/ui/primitives/Checkbox";
import { FlashcardInput } from "../../../../../core/ui/primitives/Input";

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
	const trimmed = query.trim().toLowerCase();
	const filtered = words.filter((w) =>
		(w.word + " " + w.meaning).toLowerCase().includes(trimmed),
	);
	const remaining = filtered.length - limit;
	const hasBlankMeaning = selected.some((w) => !w.meaning.trim());

	return (
		<div className={styles.stack}>
			<div className={styles.pickerToolbar}>
				<FlashcardInput
					type="search"
					inputSize="sm"
					fullWidth
					aria-label={t.search}
					placeholder={t.search}
					value={query}
					onChange={(event) => {
						setQuery(event.target.value);
						setLimit(40);
					}}
				/>
				<Button
					size="sm"
					variant="ghost"
					disabled={filtered.length === 0}
					onClick={() => {
						const existing = new Set(selected.map((s) => s.id));
						const merged = [...selected];
						for (const w of filtered) {
							if (!existing.has(w.id)) merged.push(w);
						}
						onChange(merged);
					}}
				>
					{t.selectAll}
				</Button>
				<Button
					size="sm"
					variant="ghost"
					disabled={selected.length === 0}
					onClick={() => onChange([])}
				>
					{t.clear}
				</Button>
			</div>
			{hasBlankMeaning && <small>{t.commonNote}</small>}
			<div className={styles.list}>
				{filtered.length > 0 && (
					<div className={styles.listHeader} aria-hidden="true">
						<span>{t.wordColumn}</span>
						<span>{t.senseColumn}</span>
					</div>
				)}
				{filtered.length === 0 ? (
					<div className={styles.emptySearch}>
						<output>{t.noMatches(query.trim())}</output>
						<Button size="sm" variant="ghost" onClick={() => setQuery("")}>
							{t.clearSearch}
						</Button>
					</div>
				) : (
					filtered.slice(0, limit).map((w) => {
						const active = selected.find((s) => s.id === w.id);
						return (
							<div className={styles.item} key={w.id}>
								<FlashcardCheckbox
									wrapperClassName={styles.itemWord}
									checked={!!active}
									label={w.word}
									onChange={() =>
										onChange(
											active
												? selected.filter((s) => s !== active)
												: [...selected, w],
										)
									}
								/>
								{active ? (
									<div className={styles.senseField}>
										<span className={styles.senseMobileLabel}>
											{t.senseShort}
										</span>
										<FlashcardInput
											inputSize="sm"
											fullWidth
											aria-label={t.sense + " · " + w.word}
											title={t.senseColumn}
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
																		s.sourceMeaning ??
																		s.meaning,
																	meaning: e.target.value,
																}
															: s,
													),
												)
											}
										/>
									</div>
								) : (
									<span className={styles.itemMeaning}>
										{w.meaning || t.common}
									</span>
								)}
							</div>
						);
					})
				)}
				{remaining > 0 && (
					<Button size="sm" variant="ghost" onClick={() => setLimit(limit + 40)}>
						{t.moreCount(remaining)}
					</Button>
				)}
			</div>
		</div>
	);
}
