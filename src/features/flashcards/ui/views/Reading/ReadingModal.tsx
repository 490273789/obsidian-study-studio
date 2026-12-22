import { useState, useEffect, useSyncExternalStore, useId, useRef } from "react";
import { BookOpenText, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { aiFailureCode } from "../../../../../core/ai/failures";
import { aiErrorText } from "../../../../../core/i18n/ai";
import { FlashcardButton as Button } from "../../../../../core/ui/primitives/Button";
import { ModalSurface } from "../../../../../core/ui/primitives/Modal";

import type { ReadingWord } from "../../../domain/reading/words";
import type { ReadingSession } from "../../../domain/reading/readingSession";
import type { ReadingPhase } from "../../../domain/reading/reading";
import { ReadingError } from "../../../domain/reading/article";
import { topics, nextTopic } from "../../../domain/reading/preferences";

import { useFlashcardI18n } from "../../../strings/context";
import { readingStrings } from "../../../strings/reading";
import type { Source, ReadingHost } from "./ReadingEntry";
import { ReadingSetup, type ReadingDraft } from "./ReadingSetup";
import { Passage } from "./Passage";
import { NoteAction } from "./NoteAction";
import styles from "./Reading.module.scss";

const PHASES: readonly ReadingPhase[] = ["writing", "checking", "repairing"];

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
	const { page, setup, busy, phase, error, proposal, retry } = useSyncExternalStore(
		session.subscribe,
		session.getSnapshot,
	);
	const isValidationError = error instanceof ReadingError;
	const message = isValidationError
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
		setDraft((prev) => ({ ...prev, ...patch }));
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

	const phaseLabel =
		phase === "checking"
			? t.phaseChecking
			: phase === "repairing"
				? t.phaseRepairing
				: t.phaseWriting;
	const phaseIndex = phase ? PHASES.indexOf(phase) : 0;

	return (
		<ModalSurface
			labelledBy={id}
			describedBy={dailySetup ? id + "-summary" : undefined}
			className={`${styles.modal} ${setup ? styles.modalSetup : styles.modalReading}`}
			onRequestClose={onClose}
		>
			{({ requestClose, initialFocusProps }) => (
				<>
					<div
						className={`flashcard-modal-header ${dailySetup ? styles.heroHeader : ""}`}
					>
						<div className="flashcard-modal-heading">
							<h2 className={"flashcard-modal-title " + styles.title} id={id}>
								<span className={styles.titleIcon} aria-hidden="true">
									<BookOpenText size={16} />
								</span>
								<span>{setup ? t[source.kind] : article?.title}</span>
							</h2>
							{dailySetup && (
								<span className="flashcard-modal-subtitle" id={id + "-summary"}>
									{selected.length > 0 ? t.entryHint : t.summaryEmpty}
								</span>
							)}
							{article && !setup && (
								<span className="flashcard-modal-subtitle">
									{article.level} · {t.topics[topics.indexOf(article.topic)]} ·{" "}
									{article.wordCount} {t.words} · {article.targets.length}{" "}
									{t.targets}
									{page?.rest.length
										? " · " + page.rest.length + " " + t.remaining
										: ""}
								</span>
							)}
						</div>
						<Button
							icon={X}
							preset="icon"
							className="flashcard-modal-close"
							aria-label={t.close}
							onClick={requestClose}
							{...(!setup && !article ? initialFocusProps : undefined)}
						/>
					</div>
					<div ref={body} className="flashcard-modal-body">
						{message && (
							<div className={styles.errorBanner} role="alert">
								<TriangleAlert size={15} aria-hidden="true" />
								<span>{message}</span>
							</div>
						)}
						{proposal && (
							<output className={styles.proposalCard}>
								<p className={styles.previewSummary}>
									{proposal.pool.length < 5 ? t.fewer : t.split}
								</p>
								<div className={styles.previewChips}>
									{proposal.request.words.map((w) => (
										<span key={w.id} className={styles.wordChip}>
											{w.word}
										</span>
									))}
								</div>
							</output>
						)}
						{setup && (
							<ReadingSetup
								draft={{
									...draft,
									choices: session.available(draft.choices),
									selected,
								}}
								source={source.kind}
								home={host.home}
								host={host}
								fallback={initial.fallback}
								busy={busy}
								initialFocusProps={setup ? initialFocusProps : undefined}
								onClose={requestClose}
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
									<output>
										<strong>
											{t.done} · {marked.length} {t.weak}
										</strong>
									</output>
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
							<div className={styles.busyFooter}>
								<div className={styles.phaseStatus}>
									<LoaderCircle
										size={15}
										className="spinning"
										aria-hidden="true"
									/>
									<output>{phaseLabel}</output>
									<div className={styles.phaseRail} aria-hidden="true">
										{PHASES.map((step, i) => (
											<span
												key={step}
												className={
													i <= phaseIndex
														? styles.phaseDotActive
														: styles.phaseDot
												}
											/>
										))}
									</div>
								</div>
								<Button onClick={session.cancel}>{t.cancel}</Button>
							</div>
						) : proposal ? (
							<>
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
								<div className={styles.footerLeading}>
									{setup && !article && (
										<Button variant="ghost" onClick={requestClose}>
											{t.close}
										</Button>
									)}
									{setup && !selected.length && !retry && (
										<small className={styles.footerHint}>
											{t.disabledHint}
										</small>
									)}
								</div>
								<div className={styles.footerActions}>
									{message && !isValidationError && (
										<Button onClick={host.openSettings}>{t.settings}</Button>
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
											variant={selected.length ? "primary" : "neutral"}
											disabled={!selected.length}
											onClick={() => generate(selected, selected.length < 5)}
										>
											{selected.length > 0 && selected.length < 5
												? t.use
												: t.generate}
										</Button>
									) : (
										<>
											{done && (
												<Button onClick={requestClose}>{t.close}</Button>
											)}
											{done &&
												(!page || !page.rest.length) &&
												(marked.length > 0 ? (
													<Button
														variant="primary"
														disabled={busy || practicing}
														onClick={() => void practice()}
													>
														{t.practice} ({marked.length})
													</Button>
												) : (
													<Button
														variant="primary"
														onClick={() => {
															update({
																topic: "",
																selected: draft.selected,
															});
														}}
													>
														{t.restart}
													</Button>
												))}
											{page && page.rest.length > 0 && (
												<Button
													variant={done ? "primary" : "secondary"}
													onClick={() => {
														setDraft((prev) => ({
															...prev,
															topic: "",
														}));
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
								</div>
							</>
						)}
					</div>
				</>
			)}
		</ModalSurface>
	);
}
