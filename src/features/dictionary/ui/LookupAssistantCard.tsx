import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Bookmark, RotateCcw, Sparkles } from "lucide-react";
import { cls } from "../../../core/shared/classNames";
import type { Language } from "../../../core/shared/types";
import type { SelectionSlotProps } from "../../../core/selectionHelper/domain/types";
import { matchesOpenMainShortcut } from "../../../core/selectionHelper/settings/openMainShortcut";
import type { LookupAssistantSession } from "../domain/lookupAssistantSession";
import { dictionaryStrings } from "../strings/dictionary";
import { selectionHelperStrings } from "../../../core/selectionHelper/strings/selectionPopup";
import {
	DictionarySectionContent,
	getTabSections,
	getVisibleSections,
} from "./resultPresentation/DictionarySectionContent";
import styles from "./LookupAssistantCard.module.scss";
import resultContentStyles from "./SelectionDictionaryResultContent.module.scss";

export interface LookupAssistantCardConfig {
	readonly word: string;
	readonly selectedDictionaries?: readonly string[];
	readonly dictionaryOrder?: readonly string[];
}

export interface LookupAssistantCardProps extends SelectionSlotProps {
	createSession: (config: LookupAssistantCardConfig) => LookupAssistantSession;
	openFavorite?: (word: string) => Promise<void>;
	openInMainTab?: (word: string) => Promise<void>;
	getLanguage?: () => Language;
	getTheme?: () => "dark" | "light";
}

class SelectionContentBoundary extends React.Component<
	{ children: React.ReactNode; fallback: React.ReactNode },
	{ failed: boolean }
> {
	state = { failed: false };

	static getDerivedStateFromError(): { failed: boolean } {
		return { failed: true };
	}

	render(): React.ReactNode {
		return this.state.failed ? this.props.fallback : this.props.children;
	}
}

export function allowsMainTabShortcut(
	event: KeyboardEvent,
	card: HTMLElement | null,
	shortcut: string,
): boolean {
	return (
		!!card &&
		card.contains(event.target as Node) &&
		!event.defaultPrevented &&
		!event.isComposing &&
		matchesOpenMainShortcut(event, shortcut)
	);
}

export function LookupAssistantCardView(props: LookupAssistantCardProps) {
	const {
		createSession,
		word,
		selectedDictionaries,
		dictionaryOrder,
		onClose,
		onHeaderPointerDown,
		openMainShortcut = "",
		openInMainTab,
		openFavorite,
	} = props;
	const cardRef = useRef<HTMLDialogElement | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);

	const language = props.getLanguage?.() ?? "zh";
	const theme = props.getTheme?.() ?? "dark";
	const dictStrings = dictionaryStrings(language);
	const strings = selectionHelperStrings(language);

	const selectedKey = (selectedDictionaries ?? []).join("\0");
	const orderKey = (dictionaryOrder ?? []).join("\0");
	const session = useMemo(
		() =>
			createSession({
				word,
				selectedDictionaries: selectedKey ? selectedKey.split("\0") : [],
				dictionaryOrder: orderKey ? orderKey.split("\0") : [],
			}),
		[createSession, word, selectedKey, orderKey],
	);

	useEffect(() => session.mount(), [session]);

	const snapshot = useSyncExternalStore(
		useCallback((listener: () => void) => session.subscribe(listener), [session]),
		useCallback(() => session.getSnapshot(), [session]),
	);

	const { displayedWord, hasSources, query, activeSource } = snapshot;

	useEffect(() => {
		inputRef.current?.focus();
		inputRef.current?.select();
	}, []);

	useEffect(() => {
		if (inputRef.current) inputRef.current.value = displayedWord;
	}, [displayedWord]);

	useEffect(() => {
		const ownerWindow = cardRef.current?.ownerDocument.defaultView;
		if (!ownerWindow) return;
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !event.isComposing) {
				event.preventDefault();
				event.stopPropagation();
				onClose();
			} else if (allowsMainTabShortcut(event, cardRef.current, openMainShortcut)) {
				event.preventDefault();
				event.stopPropagation();
				if (openInMainTab) {
					void openInMainTab(displayedWord);
					onClose();
				}
			}
		};
		ownerWindow.addEventListener("keydown", handleKeyDown, true);
		return () => ownerWindow.removeEventListener("keydown", handleKeyDown, true);
	}, [displayedWord, onClose, openInMainTab, openMainShortcut]);

	const executeLookup = (rawQuery: string) => {
		session.lookup(rawQuery);
	};

	const submitDraft: React.KeyboardEventHandler<HTMLInputElement> = (event) => {
		if (
			event.key !== "Enter" ||
			event.nativeEvent?.isComposing ||
			event.ctrlKey ||
			event.altKey ||
			event.metaKey ||
			event.shiftKey
		)
			return;
		event.preventDefault();
		event.stopPropagation();
		const normalized = session.lookup(event.currentTarget.value);
		if (normalized) event.currentTarget.value = normalized;
	};

	const retry = () => {
		session.retryActiveSource();
	};

	const failure = (
		<div className={cls(styles.status, styles.statusError)} role="alert">
			<p>{strings.renderFailed}</p>
			<button type="button" className={styles.aiGenerateBtn} onClick={retry}>
				<RotateCcw size={14} aria-hidden="true" />
				{strings.retry}
			</button>
		</div>
	);

	const pronunciations = activeSource?.result?.pronunciations ?? [];
	const result = activeSource?.result;
	const detailTabs = result ? getTabSections(result.sections) : [];
	const visibleSections = result
		? getVisibleSections(result.sections, activeSource?.activeSectionIndex ?? null)
		: [];
	const hasDocument = visibleSections.some(({ section }) => section.content.kind === "document");

	return (
		<dialog
			ref={cardRef}
			open
			className={styles.card}
			aria-label={displayedWord || strings.lookupInputLabel}
			tabIndex={-1}
		>
			<header className={styles.header}>
				<div className={styles.dragHandle} onPointerDown={onHeaderPointerDown}>
					<div className={styles.titleRow}>
						<input
							ref={inputRef}
							type="text"
							className={styles.word}
							defaultValue={displayedWord}
							onKeyDown={submitDraft}
							aria-label={strings.lookupInputLabel}
							autoComplete="off"
							spellCheck={false}
						/>
						<div className={styles.headerActions}>
							{openFavorite && (
								<button
									type="button"
									className={styles.favoriteButton}
									onClick={() => void openFavorite(displayedWord)}
									aria-label={strings.favorite}
									title={strings.favorite}
									disabled={!displayedWord}
								>
									<Bookmark size={14} aria-hidden="true" />
									<span>{strings.favorite}</span>
								</button>
							)}
							<button
								type="button"
								className={styles.closeButton}
								onClick={onClose}
								aria-label={strings.close}
							>
								{strings.close} <kbd>Esc</kbd>
							</button>
						</div>
					</div>
					{pronunciations.length > 0 && (
						<div className={styles.phonetics}>
							{pronunciations.map((p, idx) => (
								<span
									key={`${idx}-${p.label}-${p.phonetic}`}
									className={styles.phoneticPill}
								>
									{p.label ? (
										<span className={styles.phoneticLabel}>{p.label}</span>
									) : null}
									{p.phonetic ? (
										<span className={styles.phoneticText}>/{p.phonetic}/</span>
									) : null}
								</span>
							))}
						</div>
					)}
				</div>
				{query && query.sources.length > 1 && (
					<div className={styles.tabs} role="tablist" aria-label={strings.lookup}>
						{query.sources.map((source) => (
							<button
								key={source.id}
								type="button"
								role="tab"
								aria-selected={source.id === activeSource?.id}
								className={cls(
									styles.tab,
									source.id === activeSource?.id && styles.tabActive,
								)}
								onClick={() => session.selectSource(source.id)}
							>
								{source.label}
							</button>
						))}
					</div>
				)}
			</header>
			<main
				key={`${displayedWord}-${activeSource?.id}`}
				className={cls(styles.body, activeSource?.result && styles.resultBody)}
			>
				{!hasSources || (query !== null && query.sources.length === 0) ? (
					<output className={styles.status}>{strings.noDictionariesAvailable}</output>
				) : !query ? (
					<output className={styles.status}>
						{displayedWord ? strings.loading : strings.lookupInputLabel}
					</output>
				) : activeSource?.kind === "ai" && activeSource.status === "idle" ? (
					<div className={styles.aiAction}>
						<button
							type="button"
							className={styles.aiGenerateBtn}
							onClick={() => session.generateAi()}
						>
							<Sparkles size={14} aria-hidden="true" />
							<span>{strings.aiGenerate}</span>
						</button>
						{query.aiEngineName && (
							<span className={styles.aiEngineHint}>{query.aiEngineName}</span>
						)}
					</div>
				) : activeSource?.status === "loading" ||
				  (activeSource?.status === "idle" && query.status === "loading") ? (
					<output className={styles.status}>
						{activeSource?.kind === "ai" ? strings.aiGenerating : strings.loading}
					</output>
				) : activeSource?.status === "empty" ? (
					<output className={styles.status}>{strings.emptyDefinition}</output>
				) : activeSource?.status === "error" ? (
					<div className={cls(styles.status, styles.statusError)} role="alert">
						<p>{activeSource.error || strings.emptyDefinition}</p>
						<button type="button" className={styles.aiGenerateBtn} onClick={retry}>
							<RotateCcw size={14} aria-hidden="true" />
							<span>{strings.retry}</span>
						</button>
					</div>
				) : result ? (
					<SelectionContentBoundary fallback={failure}>
						<div
							className={cls(
								resultContentStyles.result,
								hasDocument && resultContentStyles.rich,
							)}
						>
							{detailTabs.length > 0 && (
								<div
									className={resultContentStyles.detailTabs}
									role="tablist"
									aria-label={dictStrings.details}
								>
									{detailTabs.map(({ index, section }) => {
										const active =
											index === (activeSource?.activeSectionIndex ?? null);
										return (
											<button
												key={`${index}-${section.title}`}
												type="button"
												role="tab"
												aria-selected={active}
												className={cls(
													resultContentStyles.tab,
													active && resultContentStyles.tabActive,
												)}
												onClick={() =>
													session.selectSection(activeSource.id, index)
												}
											>
												{section.title}
											</button>
										);
									})}
								</div>
							)}
							{visibleSections.map(({ index, section }) => (
								<section
									key={`${index}-${section.title}`}
									className={cls(
										resultContentStyles.section,
										section.content.kind === "document" &&
											resultContentStyles.documentSection,
									)}
								>
									<DictionarySectionContent
										content={section.content}
										word={displayedWord}
										theme={theme}
										title={`${activeSource?.label ?? ""} · ${section.title}`}
										onLookup={executeLookup}
										onClose={onClose}
										mainTabShortcut={openMainShortcut}
										onOpenMainTab={() => {
											if (openInMainTab) {
												void openInMainTab(displayedWord);
												onClose();
											}
										}}
										fitContent
										strings={dictStrings}
									/>
								</section>
							))}
						</div>
					</SelectionContentBoundary>
				) : (
					<output className={styles.status}>
						{query.status === "loading" ? strings.loading : strings.emptyDefinition}
					</output>
				)}
			</main>
			<footer className={styles.footer}>
				<button
					type="button"
					className={styles.openButton}
					onClick={() => {
						if (openInMainTab) {
							void openInMainTab(displayedWord);
							onClose();
						}
					}}
					title={strings.openInMainTabHint(openMainShortcut)}
					disabled={!displayedWord}
				>
					{strings.openInMainTab} <kbd>{openMainShortcut}</kbd>
				</button>
			</footer>
		</dialog>
	);
}

export const LookupAssistantCard = React.memo(LookupAssistantCardView);
