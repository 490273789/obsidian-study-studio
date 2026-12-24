import React from "react";
import { LoaderCircle, type LucideIcon } from "lucide-react";

/**
 * Visual variant for the button.
 * Maps directly to CSS classes: `flashcard-btn-{variant}`
 */
export type ButtonVariant = "primary" | "secondary" | "neutral" | "ghost" | "danger";

export type ButtonSize = "sm" | "md" | "lg";

export type ButtonEmphasis = "default" | "solid";

/**
 * Special button presets kept for structural layouts.
 * - `"icon"` — compact square icon-only button
 * - `"show"` — full-width "Show Answer" button
 * - `"prev"` — undo / previous-card button (square)
 */
export type ButtonPreset = "icon" | "show" | "prev";

/** CSS class applied per preset. Presets shape the button; variants color it. */
const PRESET_CLASSES: Record<ButtonPreset, string> = {
	icon: "flashcard-btn-icon",
	show: "flashcard-btn-show",
	prev: "flashcard-btn-prev",
};

/** Default icon size in pixels scaled to button size. */
const SIZE_ICON_DEFAULTS: Record<ButtonSize, number> = {
	sm: 14,
	md: 16,
	lg: 18,
};

export interface FlashcardButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
	/** Visual hierarchy. Defaults to neutral, or ghost for icon/previous controls. */
	variant?: ButtonVariant;
	/** Control size. Defaults to the shared medium size; views may override the height token. */
	size?: ButtonSize;
	/** Surface emphasis. `"solid"` gives destructive confirm actions a high-contrast solid fill. */
	emphasis?: ButtonEmphasis;
	/** Special shape / behavior preset. Class generation combines preset and variant. */
	preset?: ButtonPreset;
	/** Render as a compact square icon-only control (defaults variant to ghost). */
	iconOnly?: boolean;
	/** Span the full container width. */
	fullWidth?: boolean;
	/** Optional Lucide icon element rendered before children. */
	icon?: LucideIcon;
	/** Optional Lucide icon element rendered after children and shortcut. */
	trailingIcon?: LucideIcon;
	/** Icon size in pixels. Defaults to 14/16/18 for sm/md/lg when not set. */
	iconSize?: number;
	/** Extra CSS class names appended after the generated ones. */
	className?: string;
	/** Extra CSS class names applied to the icon element. */
	iconClassName?: string;
	/** Busy state — disables activation, sets `aria-busy`, and shows a spinner. */
	loading?: boolean;
	/** Toggle state — syncs `aria-pressed` and applies active styling. */
	pressed?: boolean;
	/** Active state — appends `active` class (prefer `pressed` for toggle controls). */
	active?: boolean;
	/** Optional keyboard shortcut hint hidden on coarse-pointer touch devices. */
	shortcut?: string;
}

export type ButtonProps = FlashcardButtonProps;

/**
 * Unified Study Studio button primitive.
 *
 * `variant` sets the 5-tier visual hierarchy (`primary`, `secondary`, `neutral`,
 * `ghost`, `danger`), `emphasis="solid"` intensifies destructive confirmations,
 * and geometry props (`iconOnly`, `fullWidth`, `preset`) compose cleanly.
 *
 * Defaults to `type="button"` and marks decorative icons as `aria-hidden="true"`.
 *
 * Usage examples:
 * ```tsx
 * <Button variant="primary" shortcut="↵" aria-keyshortcuts="Enter" onClick={handleStart}>计划学习</Button>
 * <Button iconOnly icon={X} onClick={onClose} aria-label="关闭" title="关闭" />
 * <Button variant="secondary" icon={Target} pressed={isActive} onClick={toggle}>练习</Button>
 * ```
 */
export const Button = React.forwardRef<HTMLButtonElement, FlashcardButtonProps>(function Button(
	{
		variant,
		size = "md",
		emphasis = "default",
		preset,
		iconOnly = false,
		fullWidth = false,
		icon: Icon,
		trailingIcon: TrailingIcon,
		iconSize,
		className: extraClassName = "",
		iconClassName,
		loading = false,
		pressed,
		active = false,
		shortcut,
		disabled,
		style,
		children,
		onClick,
		"aria-busy": ariaBusy,
		"aria-disabled": ariaDisabled,
		"aria-pressed": ariaPressed,
		...rest
	},
	ref,
) {
	const isIconControl = iconOnly || preset === "icon" || preset === "prev";
	const resolvedVariant = variant ?? (isIconControl ? "ghost" : "neutral");
	const isActive = Boolean(active || pressed);
	const isNativeDisabled = Boolean(disabled);
	const isBusyLocked = loading && !isNativeDisabled;

	const classes: string[] = [
		"flashcard-btn",
		`flashcard-btn-${size}`,
		`flashcard-btn-${resolvedVariant}`,
	];

	if (emphasis === "solid") {
		classes.push("flashcard-btn-solid");
	}
	if (preset) {
		classes.push(PRESET_CLASSES[preset]);
	}
	if (iconOnly && preset !== "icon") {
		classes.push("flashcard-btn-icon");
	}
	if (fullWidth) {
		classes.push("flashcard-btn-full");
	}
	if (isActive) {
		classes.push("active");
	}
	if (loading) {
		classes.push("is-loading");
	}
	if (extraClassName) {
		classes.push(extraClassName);
	}

	const resolvedIconSize = iconSize ?? SIZE_ICON_DEFAULTS[size];
	const resolvedStyle =
		iconSize !== undefined
			? ({ ...style, "--fc-button-icon-size": `${iconSize}px` } as React.CSSProperties)
			: style;
	const resolvedAriaPressed = ariaPressed ?? pressed;
	const resolvedAriaBusy = ariaBusy ?? (loading ? true : undefined);
	const resolvedAriaDisabled = ariaDisabled ?? (isBusyLocked ? true : undefined);
	const spinnerClassName = iconClassName
		? `flashcard-btn-spinner ${iconClassName}`
		: "flashcard-btn-spinner";
	const replaceTrailingWithSpinner = loading && !Icon && Boolean(TrailingIcon);
	const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
		if (loading) {
			event.preventDefault();
			return;
		}
		onClick?.(event);
	};

	return (
		// `type="button"` is the safe default; callers may override via `type`.
		<button
			ref={ref}
			type="button"
			className={classes.join(" ")}
			disabled={isNativeDisabled}
			aria-disabled={resolvedAriaDisabled}
			aria-busy={resolvedAriaBusy}
			aria-pressed={resolvedAriaPressed}
			style={resolvedStyle}
			onClick={handleClick}
			{...rest}
		>
			{loading && !replaceTrailingWithSpinner ? (
				<LoaderCircle
					size={resolvedIconSize}
					className={spinnerClassName}
					aria-hidden="true"
				/>
			) : (
				Icon && (
					<Icon size={resolvedIconSize} className={iconClassName} aria-hidden="true" />
				)
			)}
			{children}
			{shortcut && (
				<span className="flashcard-shortcut" aria-hidden="true">
					{shortcut}
				</span>
			)}
			{replaceTrailingWithSpinner ? (
				<LoaderCircle
					size={resolvedIconSize}
					className={spinnerClassName}
					aria-hidden="true"
				/>
			) : (
				TrailingIcon && (
					<TrailingIcon
						size={resolvedIconSize}
						className={iconClassName}
						aria-hidden="true"
					/>
				)
			)}
		</button>
	);
});

export const FlashcardButton = Button;
