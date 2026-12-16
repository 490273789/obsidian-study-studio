import React, { useEffect, useRef } from "react";
import type { LucideIcon } from "lucide-react";
import { Play } from "lucide-react";
import { cls } from "../../../../../core/shared/classNames";
import { FlashcardHeader } from "../../../../../core/ui/primitives/Header/FlashcardHeader";
import { FlashcardButton } from "../../../../../core/ui/primitives/Button/Button";
import { useFlashcardI18n } from "../../../strings/context";
import { formatDeckCount } from "../../views/Home/deckCountFormat";
import { getSetupStartShortcutLabel, handleSetupKeyDown } from "./setupShortcuts";
import styles from "./SetupPage.module.scss";

export { styles as setupStyles };

interface SetupPageProps {
	icon: LucideIcon;
	title: string;
	headerRight?: React.ReactNode;
	deck: { name: string; tag?: string };
	count: number;
	countLabel: string;
	countUnit: string;
	meta: React.ReactNode;
	summary?: React.ReactNode;
	startLabel: string;
	startIcon?: LucideIcon;
	hideShortcut?: boolean;
	disabled: boolean;
	onStart: () => void;
	onBack: () => void;
	children?: React.ReactNode;
	afterAction?: React.ReactNode;
}

export function SetupPage({
	icon,
	title,
	headerRight,
	deck,
	count,
	countLabel,
	countUnit,
	meta,
	summary,
	startLabel,
	startIcon,
	hideShortcut = false,
	disabled,
	onStart,
	onBack,
	children,
	afterAction,
}: SetupPageProps): React.JSX.Element {
	const { language } = useFlashcardI18n();
	const rootRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const root = rootRef.current;
		if (
			root &&
			!root.contains(root.ownerDocument.activeElement) &&
			!root.ownerDocument.querySelector(
				'dialog[open], [aria-modal="true"]:not([aria-hidden="true"]), .modal-container',
			)
		) {
			root.focus({ preventScroll: true });
		}
	}, []);

	const formattedCount = formatDeckCount(language, count);
	const shortcutLabel = !disabled && !hideShortcut ? getSetupStartShortcutLabel() : undefined;

	return (
		// oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- This focused page owns its setup keyboard shortcuts.
		<div
			ref={rootRef}
			className={cls("fc-page", "fc-page--fill", styles.page)}
			tabIndex={-1}
			onKeyDown={(event) => {
				if (event.defaultPrevented) return;
				handleSetupKeyDown(
					event.nativeEvent,
					event.currentTarget,
					onStart,
					disabled,
					onBack,
				);
			}}
		>
			<FlashcardHeader
				className={styles.header}
				icon={icon}
				title={title}
				right={headerRight}
				onBack={onBack}
			/>
			<div className={cls("fc-page__body", styles.body)}>
				<div className={styles.column}>
					<div className={styles.heroCard}>
						<section
							className={cls(styles.hero, Boolean(summary) && styles.heroWithSummary)}
							aria-label={deck.name}
						>
							<div
								className={styles.cardStack}
								data-empty={count <= 0 ? "true" : undefined}
								aria-live="polite"
								aria-label={`${countLabel}: ${formattedCount} ${countUnit}`}
								title={`${countLabel}: ${formattedCount} ${countUnit}`}
							>
								<div className={styles.cardTotal}>
									<b>{formattedCount}</b>
									<span>{countUnit}</span>
								</div>
							</div>
							<div className={styles.heroMain}>
								<h1 className={styles.deckName}>{deck.name}</h1>
								<div className={styles.heroMeta}>{meta}</div>
							</div>
							<div className={styles.heroAction}>
								<FlashcardButton
									size="lg"
									variant="primary"
									icon={startIcon ?? Play}
									shortcut={shortcutLabel}
									aria-keyshortcuts={
										shortcutLabel ? "Meta+Enter Control+Enter" : undefined
									}
									className={styles.startButton}
									disabled={disabled}
									onClick={onStart}
								>
									{startLabel}
								</FlashcardButton>
							</div>
						</section>
						{summary && <div className={styles.heroSummary}>{summary}</div>}
					</div>

					{children}
					{afterAction}
				</div>
			</div>
		</div>
	);
}
