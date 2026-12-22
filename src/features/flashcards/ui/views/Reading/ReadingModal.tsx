import { useState, useEffect, useSyncExternalStore, useId, useRef } from "react";
import { BookOpenText, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { aiFailureCode } from "../../../../../core/ai/failures";
import { aiErrorText } from "../../../../../core/i18n/ai";
import { FlashcardButton as Button } from "../../../../../core/ui/primitives/Button";
import { ModalSurface } from "../../../../../core/ui/primitives/Modal";

import type { ReadingWord } from "../../../domain/reading/words";
import type { ReadingSession } from "../../../domain/reading/readingSession";
import { group } from "../../../domain/reading/group";
import { ReadingError } from "../../../domain/reading/article";
import { topics, nextTopic } from "../../../domain/reading/preferences";

import { useFlashcardI18n } from "../../../strings/context";
import { readingStrings, type ReadingStrings } from "../../../strings/reading";
import type { Source, ReadingHost } from "./ReadingEntry";
import { ReadingSetup, type ReadingDraft } from "./ReadingSetup";
import { Passage } from "./Passage";
import { NoteAction } from "./NoteAction";
import styles from "./Reading.module.scss";

function validationMessage(error: ReadingError, t: ReadingStrings): string {
	const reason = error.message.toLowerCase();
	if (reason.includes("90-120") || reason.includes("paragraph")) return t.failedLength;
	if (reason.includes("form") || reason.includes("phrase")) return t.failedForm;
	if (reason.includes("sense") || reason.includes("usage")) return t.failedSense;
	if (reason.includes("translation")) return t.failedTranslation;
	return t.failed;
}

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

	// Re-check default AI engine whenever user returns from Settings tab.
	const hasEngineChecker = typeof host.defaultEngineName === "function";
	const [engineName, setEngineName] = useState<string | null>(
		() => host.defaultEngineName?.() ?? null,
	);
	useEffect(() => {
		if (!hasEngineChecker) return;
		const refresh = () => setEngineName(host.defaultEngineName?.() ?? null);
		refresh();
		window.addEventListener("focus", refresh);
		return () => window.removeEventListener("focus", refresh);
	}, [hasEngineChecker, host]);

	const isValidationError = error instanceof ReadingError;
	const message = isValidationError
		? validationMessage(error, t)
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
	const distinctCount = group(selected, manual).words.length;
	const engineMissing = hasEngineChecker && !engineName;
	const allEmptyDaily = dailySetup && draft.choices.length === 0 && !draft.deck;
	const [practicing, setPracticing] = useState(false);

	useEffect(() => {
		if (body.current) body.current.scrollTop = 0;
	}, [article, setup]);

	useEffect(() => {
		if (!setup || busy || proposal || retry || !selected.length || engineMissing) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
				e.preventDefault();
				void session.generate(
					selected,
					level,
					topic || nextTopic(article?.topic ?? host.prefs.topic),
					manual,
					distinctCount < 5,
				);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [
		setup,
		busy,
		proposal,
		retry,
		selected,
		engineMissing,
		session,
		level,
		topic,
		article?.topic,
		host.prefs.topic,
		manual,
		distinctCount,
	]);

	function update(patch: Partial<ReadingDraft>) {
		setDraft((prev) => ({ ...prev, ...patch }));
		session.reset(true);
	}
	function generate(pool: ReadingWord[], confirmed = false) {
		if (engineMissing) return;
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
	const visiblePhases = phase === "repairing" ? 3 : 2;
	const phaseStep = phase === "checking" ? 1 : phase === "repairing" ? 2 : 0;
	const proposalDistinctCount = proposal ? group(proposal.pool, manual).words.length : 0;

	return (
		<ModalSurface
			labelledBy={id}
			describedBy={dailySetup ? id + "-summary" : undefined}
			isDismissible={!busy}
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
									{selected.length > 0 ? t.subtitleDaily : t.summaryEmpty}
								</span>
							)}
							{article && !setup && (
								<span className="flashcard-modal-subtitle">
									{article.level} · {t.topics[topics.indexOf(article.topic)]} ·{" "}
									{article.wordCount} {t.words} · {article.targets.length}{" "}
									{t.targets}
									{page?.rest.length
										? " · " + t.remainingCount(page.rest.length)
										: ""}
								</span>
							)}
						</div>
						<Button
							icon={X}
							preset="icon"
							className="flashcard-modal-close"
							aria-label={t.close}
							disabled={busy}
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
							<div className={styles.proposalCard}>
								<p className={styles.previewSummary}>
									{proposalDistinctCount < 5 ? t.fewer : t.split}
								</p>
								<div className={styles.previewChips}>
									{proposal.request.words.map((w) => (
										<span key={w.id} className={styles.wordChip}>
											{w.word}
										</span>
									))}
								</div>
							</div>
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
								engineName={engineName}
								hasEngineChecker={hasEngineChecker}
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
											{t.done} · {t.weakCount(marked.length)}
										</strong>
									</output>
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
									<span className={styles.phaseEta}>{t.phaseEta}</span>
									<div className={styles.phaseRail} aria-hidden="true">
										{Array.from({ length: visiblePhases }, (_, i) => (
											<span
												key={i}
												className={
													i <= phaseStep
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
									{setup && !retry && engineMissing && (
										<small className={styles.footerHint}>
											{t.aiMissingShort}
										</small>
									)}
									{setup &&
										!retry &&
										!engineMissing &&
										!selected.length &&
										!allEmptyDaily && (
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
											variant={
												selected.length && !engineMissing
													? "primary"
													: "neutral"
											}
											disabled={!selected.length || engineMissing}
											onClick={() => generate(selected, distinctCount < 5)}
										>
											{t.generate}
										</Button>
									) : (
										<>
											{done && (
												<Button onClick={requestClose}>{t.close}</Button>
											)}
											{marked.length > 0 && (done || !page?.rest.length) && (
												<Button
													variant={done ? "primary" : "secondary"}
													disabled={busy || practicing}
													onClick={() => void practice()}
												>
													{t.practice} ({marked.length})
												</Button>
											)}
											{done &&
												(!page || !page.rest.length) &&
												marked.length === 0 && (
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
												)}
											{page && page.rest.length > 0 && (
												<Button
													variant={
														done && marked.length === 0
															? "primary"
															: "secondary"
													}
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
