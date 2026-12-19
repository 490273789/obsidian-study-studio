import { useState, useEffect, useSyncExternalStore, useId, useRef } from "react";
import { BookOpenText, X } from "lucide-react";
import { aiFailureCode } from "../../../../../core/ai/failures";
import { aiErrorText } from "../../../../../core/i18n/ai";
import { FlashcardButton as Button } from "../../../../../core/ui/primitives/Button";
import { ModalSurface } from "../../../../../core/ui/primitives/Modal";

import type { ReadingWord } from "../../../domain/reading/words";
import type { ReadingSession } from "../../../domain/reading/readingSession";
import { ReadingError } from "../../../domain/reading/article";
import { group } from "../../../domain/reading/group";
import { topics, nextTopic } from "../../../domain/reading/preferences";

import { useFlashcardI18n } from "../../../strings/context";
import { readingStrings } from "../../../strings/reading";
import type { Source, ReadingHost } from "./ReadingEntry";
import { ReadingSetup, type ReadingDraft } from "./ReadingSetup";
import { Passage } from "./Passage";
import { NoteAction } from "./NoteAction";
import styles from "./Reading.module.scss";

interface Props {
	session: ReadingSession;
	initial: { words: ReadingWord[]; fallback: boolean };
	host: ReadingHost;
	source: Source;
	onClose: () => void;
}
export function ReadingModal({ host, source, onClose, session, initial }: Props) {
	const { language } = useFlashcardI18n();
	const t = readingStrings(language);
	const id = useId();
	const [reference] = useState(() =>
		source.kind === "study" ? source.result.reference : host.lifecycle.getSnapshot().reference,
	);
	const [draft, setDraft] = useState<ReadingDraft>({
		deck: "",
		choices: initial.words,
		selected: source.kind === "manual" ? [] : initial.words,
		level: host.prefs.level ?? "B1",
		topic: "",
	});
	const { level, topic } = draft;
	const { page, setup, busy, error, proposal, retry } = useSyncExternalStore(
		session.subscribe,
		session.getSnapshot,
	);
	const message =
		error instanceof ReadingError
			? t.failed
			: retry
				? aiErrorText(language, aiFailureCode(error))
				: "";
	const marked = page?.marked ?? [];
	const done = page?.done;
	const dailySetup = setup && source.kind === "daily";
	const manual = source.kind === "manual";
	const article = page?.article;
	const body = useRef<HTMLDivElement>(null);
	const selected = session.available(draft.selected);
	const [practicing, setPracticing] = useState(false);
	useEffect(() => {
		if (body.current) body.current.scrollTop = 0;
	}, [article, setup]);
	function update(patch: Partial<ReadingDraft>) {
		setDraft({ ...draft, ...patch });
		session.reset(true);
	}
	function generate(pool: ReadingWord[], confirmed = false) {
		void session.generate(
			pool,
			level,
			topic || nextTopic(article?.topic ?? host.prefs.topic),
			manual,
			confirmed,
		);
	}
	async function practice() {
		setPracticing(true);
		try {
			const outcome = await host.lifecycle.act(reference, {
				kind: "practice-cards",
				words: marked.map((t) => t.card),
			});
			if (outcome.kind !== "applied") {
				host.notify(t.unavailable);
				return;
			}
			if (outcome.omittedCardCount)
				host.notify(t.changed + " (" + outcome.omittedCardCount + ")");
			onClose();
		} finally {
			setPracticing(false);
		}
	}
	return (
		<ModalSurface
			labelledBy={id}
			describedBy={dailySetup ? id + "-summary" : undefined}
			className={styles.modal}
			onRequestClose={onClose}
		>
			{({ requestClose, initialFocusProps }) => (
				<>
					<div className="flashcard-modal-header">
						<div className="flashcard-modal-heading">
							{!dailySetup && (
								<div className="flashcard-modal-kicker fc-kicker">
									<BookOpenText size={15} />
									{t.title}
								</div>
							)}
							<span className={styles.title} id={id}>
								{setup ? t[source.kind] : article?.title}
							</span>
							{dailySetup && (
								<span className="flashcard-modal-subtitle" id={id + "-summary"}>
									{t.dailySummary(
										selected.length,
										group(selected, false).words.length,
									)}
								</span>
							)}
							{article && !setup && (
								<span className="flashcard-modal-subtitle">
									{article.level} · {t.topics[topics.indexOf(article.topic)]} ·{" "}
									{article.wordCount} {t.words} · {article.targets.length}{" "}
									{t.targets}{" "}
									{page?.rest.length
										? " · " + page.rest.length + " " + t.remaining
										: ""}
								</span>
							)}
						</div>
						<Button
							icon={X}
							preset="icon"
							aria-label={t.close}
							onClick={requestClose}
							{...initialFocusProps}
						/>
					</div>
					<div ref={body} className="flashcard-modal-body">
						{setup && (
							<ReadingSetup
								draft={{
									...draft,
									choices: session.available(draft.choices),
									selected,
								}}
								source={source.kind}
								home={host.home}
								fallback={initial.fallback}
								busy={busy}
								onChange={update}
								t={t}
							/>
						)}
						{article && page && (
							<div key={page.sequence} hidden={setup} className={styles.stack}>
								<Passage
									article={article}
									t={t}
									marked={marked}
									toggle={(target) => session.toggle(target)}
								/>
								<div className={styles.row}>
									<NoteAction t={t} host={host} article={article} />
									<Button
										size="sm"
										disabled={busy}
										onClick={() => void session.rewrite(false)}
									>
										{t.rewrite}
									</Button>
									{article.level !== "A1" && (
										<Button
											size="sm"
											disabled={busy}
											onClick={() => void session.rewrite(true)}
										>
											{t.simplify}
										</Button>
									)}
									<Button
										size="sm"
										disabled={busy}
										onClick={() => {
											update({
												topic: "",
												selected: page.rest.length
													? page.rest
													: draft.selected,
											});
										}}
									>
										{page.rest.length ? t.setup : t.restart}
									</Button>
								</div>
								<small>{t.temporary}</small>
								{done && (
									<strong>
										{t.done} · {marked.length} {t.weak}
									</strong>
								)}
								{marked.length > 0 && (
									<Button
										disabled={busy || practicing}
										onClick={() => void practice()}
									>
										{t.practice} ({marked.length})
									</Button>
								)}
							</div>
						)}
					</div>
					<div className={"flashcard-modal-footer " + styles.footer}>
						{busy ? (
							<>
								<output>{t.loading}</output>
								<Button onClick={session.cancel}>{t.cancel}</Button>
							</>
						) : proposal ? (
							<>
								<span>
									{proposal.pool.length < 5 ? t.fewer : t.split}{" "}
									{proposal.request.words.map((w) => w.word).join(", ")}
								</span>
								<Button onClick={() => update({ selected: proposal.pool })}>
									{t.reset}
								</Button>
								<Button
									variant="primary"
									onClick={() => void session.run(proposal)}
								>
									{t.use}
								</Button>
							</>
						) : (
							<>
								{message && (
									<>
										<span role="alert">{message}</span>
										<Button onClick={host.openSettings}>{t.settings}</Button>
									</>
								)}
								{setup && article && (
									<Button
										onClick={() => {
											session.reset(false);
										}}
									>
										{t.back}
									</Button>
								)}
								{retry ? (
									<>
										<Button
											onClick={() =>
												retry.rewrite
													? session.reset()
													: update({ selected: retry.pool })
											}
										>
											{retry.rewrite ? t.back : t.reset}
										</Button>
										<Button
											variant="primary"
											onClick={() => void session.run(retry)}
										>
											{t.retry}
										</Button>
									</>
								) : setup ? (
									<Button
										variant="primary"
										disabled={!selected.length}
										onClick={() => generate(selected, selected.length < 5)}
									>
										{selected.length > 0 && selected.length < 5
											? t.use
											: t.generate}
									</Button>
								) : (
									<>
										{done && <Button onClick={requestClose}>{t.close}</Button>}
										{page && page.rest.length > 0 && (
											<Button
												variant={done ? "primary" : "secondary"}
												onClick={() => {
													setDraft({ ...draft, topic: "" });
													void session.generate(
														page.rest,
														level,
														nextTopic(page.article.topic),
														manual,
													);
												}}
											>
												{t.next}
											</Button>
										)}
										{!done && (
											<Button
												variant="primary"
												onClick={() => session.finish()}
											>
												{t.finish}
											</Button>
										)}
									</>
								)}
							</>
						)}
					</div>
				</>
			)}
		</ModalSurface>
	);
}
