import React from "react";
import { ArrowLeft, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { FlashcardButton } from "../Button";
import { useI18n } from "../../context/I18nContext";

export interface FlashcardHeaderProps {
	/** Icon displayed next to the title (optional). */
	icon?: LucideIcon;
	/** Main header title. */
	title: React.ReactNode;
	/** Compact badge displayed after the title (optional). */
	badge?: React.ReactNode;
	/** Content rendered to the left of the title (optional). */
	left?: React.ReactNode;
	/** Content rendered to the right of the title (optional). */
	right?: React.ReactNode;
	/** When provided, renders a back button on the left that calls this handler. */
	onBack?: () => void;
	/** Navigation icon style when `onBack` is provided. Defaults to "close" on desktop. */
	backVariant?: "close" | "back";
	/** Accessible label for the back/close button. */
	backTitle?: string;
	/** Extra CSS class names appended to the header. */
	className?: string;
	/** Optional click handler for interactive headers. */
	onClick?: (event: React.MouseEvent<HTMLElement>) => void;
	/** Optional keyboard handler for interactive headers. */
	onKeyDown?: (event: React.KeyboardEvent<HTMLElement>) => void;
	/** Optional accessibility role (e.g. "button" for collapsible headers). */
	role?: React.AriaRole;
	/** Optional tabIndex. */
	tabIndex?: number;
	/** Optional aria-expanded state. */
	ariaExpanded?: boolean;
	/** Optional aria-controls id. */
	ariaControls?: string;
}

/**
 * Shared compact page header.
 *
 * Desktop keeps the title at the leading edge and actions at the trailing edge.
 * Mobile navigation keeps the title centered and swaps the close icon for a back arrow.
 *
 * @example
 * ```tsx
 * <FlashcardHeader icon={Brain} title="Study" onBack={onBack} />
 * ```
 */
export const FlashcardHeader: React.FC<FlashcardHeaderProps> = ({
	icon: Icon,
	title,
	badge,
	left,
	right,
	onBack,
	backVariant = "close",
	backTitle,
	className = "",
	onClick,
	onKeyDown,
	role,
	tabIndex,
	ariaExpanded,
	ariaControls,
}) => {
	const { t } = useI18n();
	const navigationLabel = backTitle ?? t("common.back");
	const useBackArrowOnDesktop = backVariant === "back";
	const desktopBackButton = (
		<FlashcardButton
			preset="icon"
			icon={useBackArrowOnDesktop ? ArrowLeft : X}
			iconSize={useBackArrowOnDesktop ? 20 : 18}
			onClick={onBack}
			title={navigationLabel}
			aria-label={navigationLabel}
		/>
	);
	const mobileBackButton = (
		<FlashcardButton
			preset="icon"
			icon={ArrowLeft}
			iconSize={20}
			onClick={onBack}
			title={navigationLabel}
			aria-label={navigationLabel}
		/>
	);
	const classes = [
		"flashcard-common-header",
		"flashcard-navigation-header",
		onBack ? "has-back" : "",
		onBack && useBackArrowOnDesktop ? "is-back-nav" : "",
		left ? "has-left" : "",
		className,
	]
		.filter(Boolean)
		.join(" ");

	return (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-static-element-interactions -- Interactive headers pass explicit click/keyboard handlers or aria roles when collapsible.
		<header
			className={classes}
			onClick={onClick}
			onKeyDown={onKeyDown}
			role={role}
			tabIndex={tabIndex}
			aria-expanded={ariaExpanded}
			aria-controls={ariaControls}
		>
			{(left || onBack) && (
				<div className="flashcard-header-left">
					{onBack && (
						<span className="flashcard-header-back-mobile">{mobileBackButton}</span>
					)}
					{left}
				</div>
			)}
			<div className="flashcard-header-center">
				{Icon && <Icon size={18} aria-hidden="true" />}
				<h1 className="flashcard-header-title-content">{title}</h1>
				{badge && <span className="flashcard-header-badge">{badge}</span>}
			</div>
			<div className="flashcard-header-right">
				{right}
				{onBack && !useBackArrowOnDesktop && (
					<span className="flashcard-header-back-desktop">{desktopBackButton}</span>
				)}
			</div>
		</header>
	);
};
