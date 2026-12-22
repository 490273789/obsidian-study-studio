import { useState, useId, useEffect, Fragment } from "react";
import { Check, X } from "lucide-react";
import { FlashcardButton as Button } from "../../../../../core/ui/primitives/Button";
import type { Article, Target } from "../../../domain/reading/article";
import type { ReadingStrings } from "../../../strings/reading";
import styles from "./Reading.module.scss";

function pieces(
	text: string,
	targets: Target[],
	inspect: (target: Target) => void,
	active: Target | undefined,
	buttonId: string,
	usageId: string,
) {
	let cursor = 0;
	const output = [];
	// Associated labels let a sentence wrap across lines while word buttons stay independent.
	function fragment(part: string, start: number) {
		return part ? (
			<label key={"text" + start} htmlFor={buttonId}>
				{part}
			</label>
		) : null;
	}
	for (const target of targets.sort((a, b) => a.start - b.start)) {
		const isExpanded = active === target;
		output.push(
			fragment(text.slice(cursor, target.start), cursor),
			<button
				type="button"
				key={target.start}
				aria-expanded={isExpanded}
				aria-controls={isExpanded ? usageId : undefined}
				className={styles.target}
				onClick={() => inspect(target)}
			>
				{target.form}
			</button>,
		);
		cursor = target.start + target.form.length;
	}
	return [...output, fragment(text.slice(cursor), cursor)];
}

export function Passage({
	article,
	t,
	marked,
	toggle,
}: {
	article: Article;
	t: ReadingStrings;
	marked: Target[];
	toggle: (target: Target) => void;
}) {
	const prefix = useId();
	const usageId = `${prefix}-usage`;
	const [shown, setShown] = useState<number[]>([]);
	const [highlight, setHighlight] = useState(true);
	const [active, setActive] = useState<Target>();
	const all = shown.length === article.sentences.length;

	// Close the open usage card before Escape bubbles to dismiss the whole modal.
	useEffect(() => {
		if (!active) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				setActive(undefined);
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [active]);

	// Support T (translations) and H (highlights) shortcuts without stealing input keys.
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			const tag = (e.target as HTMLElement | null)?.tagName;
			if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
			const key = e.key.toLowerCase();
			if (key === "t") {
				setShown((prev) =>
					prev.length === article.sentences.length
						? []
						: article.sentences.map((_, i) => i),
				);
			} else if (key === "h") {
				setHighlight((prev) => !prev);
				setActive(undefined);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [article.sentences]);

	return (
		<>
			<div className={styles.row}>
				<Button
					size="sm"
					pressed={all}
					onClick={() => setShown(all ? [] : article.sentences.map((_, i) => i))}
				>
					{all ? t.hide : t.show}
				</Button>
				<Button
					size="sm"
					pressed={highlight}
					onClick={() => {
						setHighlight(!highlight);
						setActive(undefined);
					}}
				>
					{highlight ? t.unmark : t.mark}
				</Button>
			</div>
			<div className={styles.text}>
				{article.sentences.map(({ en, zh, paragraph }, i) => {
					const buttonId = prefix + "-" + i;
					const visible = shown.includes(i);
					const reveal = () => {
						if (window.getSelection()?.toString().trim()) return;
						setShown(visible ? shown.filter((n) => n !== i) : [...shown, i]);
					};
					return (
						<Fragment key={i}>
							{paragraph && i > 0 ? (
								<span className={styles.break} />
							) : i > 0 ? (
								" "
							) : null}
							<span className={styles.sentence} lang="en">
								<button
									id={buttonId}
									className={styles.sentenceKey}
									type="button"
									aria-label={en}
									aria-expanded={visible}
									onClick={reveal}
								/>
								{pieces(
									en,
									highlight
										? article.targets.filter((target) => target.sentence === i)
										: [],
									(target) => setActive(target === active ? undefined : target),
									active,
									buttonId,
									usageId,
								)}
							</span>
							{visible && (
								<span lang="zh" className={styles.translation}>
									{zh}
								</span>
							)}
							{active?.sentence === i && (
								<div id={usageId} className={styles.usage}>
									<div className={styles.usageHeader}>
										<div className={styles.row}>
											<strong>{active.card.word}</strong>
											<span>{active.meaning}</span>
											<Button
												size="sm"
												icon={marked.includes(active) ? Check : undefined}
												pressed={marked.includes(active)}
												onClick={() => toggle(active)}
											>
												{marked.includes(active) ? t.weakMarked : t.weak}
											</Button>
										</div>
										<Button
											icon={X}
											preset="icon"
											size="sm"
											aria-label={t.close}
											onClick={() => setActive(undefined)}
										/>
									</div>
									<div>
										{active.phrase} · {active.usage}
									</div>
									{(active.card.sourceMeaning ?? active.card.meaning) && (
										<details className={styles.usageOriginal}>
											<summary>{t.original}</summary>
											{active.card.sourceMeaning ?? active.card.meaning}
										</details>
									)}
								</div>
							)}
						</Fragment>
					);
				})}
			</div>
			<small>{t.tip}</small>
		</>
	);
}
