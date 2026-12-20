import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { ChevronDown, Ellipsis, LoaderCircle } from "lucide-react";
import { FlashcardButton, type ButtonSize, type ButtonVariant } from "../Button";
import { computeFloatingMenuPosition, findTypeaheadMatchIndex } from "./menuPosition";

export interface MenuItem {
	key: string;
	label: React.ReactNode;
	icon?: LucideIcon;
	onSelect: () => void;
	disabled?: boolean;
	loading?: boolean;
	danger?: boolean;
	separatorBefore?: boolean;
	meta?: React.ReactNode;
	shortcut?: string;
	title?: string;
	iconClassName?: string;
}

export type FlashcardMenuItem = MenuItem;

export interface MenuProps {
	items: MenuItem[];
	triggerTitle: string;
	triggerCloseTitle?: string;
	ariaLabel: string;
	triggerIcon?: LucideIcon;
	triggerLabel?: React.ReactNode;
	triggerSize?: ButtonSize;
	triggerVariant?: ButtonVariant;
	triggerClassName?: string;
	menuClassName?: string;
	align?: "start" | "end";
	open?: boolean;
	disabled?: boolean;
	presentation?: "dropdown" | "floating" | "inline";
	onOpenChange?: (open: boolean) => void;
	stopPropagation?: boolean;
}

export type FlashcardMenuProps = MenuProps;

/** Accessible action menu with outside-click, Escape, type-ahead, and arrow-key behavior. */
export const Menu: React.FC<MenuProps> = ({
	items,
	triggerTitle,
	triggerCloseTitle,
	ariaLabel,
	triggerIcon = Ellipsis,
	triggerLabel,
	triggerSize = "md",
	triggerVariant,
	triggerClassName = "",
	menuClassName = "",
	align = "end",
	open,
	disabled = false,
	presentation = "dropdown",
	onOpenChange,
	stopPropagation = true,
}) => {
	const [localOpen, setLocalOpen] = useState(false);
	const isOpen = !disabled && (open ?? localOpen);
	const floating = presentation === "floating";
	const inline = presentation === "inline" && isOpen;
	const openStateIsLocal = open === undefined;
	const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
	const menuId = useId();
	const rootRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	const openFocusMode = useRef<"none" | "first" | "last">("none");

	useLayoutEffect(() => {
		if (floating && isOpen) setPortalHost(rootRef.current?.ownerDocument.body ?? null);
	}, [floating, isOpen]);

	const setOpen = useCallback(
		(nextOpen: boolean) => {
			if (openStateIsLocal) setLocalOpen(nextOpen);
			onOpenChange?.(nextOpen);
		},
		[onOpenChange, openStateIsLocal],
	);

	const getEnabledControls = useCallback(
		() =>
			Array.from(
				menuRef.current?.querySelectorAll<HTMLButtonElement>(
					".flashcard-menu-item:not(:disabled)",
				) ?? [],
			),
		[],
	);

	const focusItem = useCallback(
		(index: number) => {
			const controls = getEnabledControls();
			const target =
				controls.length > 0
					? controls[(index + controls.length) % controls.length]
					: menuRef.current;
			target?.focus({ preventScroll: true });
		},
		[getEnabledControls],
	);

	const positionMenu = useCallback(() => {
		const trigger = triggerRef.current;
		const menu = menuRef.current;
		const view = trigger?.ownerDocument.defaultView;
		if (!floating || !isOpen || !trigger || !menu || !view) return;
		const anchor = trigger.getBoundingClientRect();
		const menuRect = menu.getBoundingClientRect();
		const dir = view.getComputedStyle(trigger).direction === "rtl" ? "rtl" : "ltr";
		const pos = computeFloatingMenuPosition({
			anchor,
			menu: { width: menuRect.width, height: menuRect.height },
			viewport: { width: view.innerWidth, height: view.innerHeight },
			align,
			dir,
		});
		menu.style.top = `${pos.top}px`;
		menu.style.left = `${pos.left}px`;
		menu.style.maxHeight = `${pos.maxHeight}px`;
		menu.dataset.side = pos.side;
		menu.dataset.positioned = "true";
	}, [align, floating, isOpen]);

	useLayoutEffect(() => {
		if (!isOpen) return;
		positionMenu();
		const mode = openFocusMode.current;
		openFocusMode.current = "none";
		if (mode === "first") {
			focusItem(0);
		} else if (mode === "last") {
			focusItem(-1);
		} else if (!inline) {
			menuRef.current?.focus({ preventScroll: true });
		}
	}, [focusItem, inline, isOpen, items.length, portalHost, positionMenu]);

	useEffect(() => {
		if (!isOpen) return;
		const ownerDocument = rootRef.current?.ownerDocument;
		if (!ownerDocument) return;

		const handlePointerDown = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
				setOpen(false);
			}
		};
		const closeAndFocus = () => {
			setOpen(false);
			triggerRef.current?.focus({ preventScroll: true });
		};
		const handleEscape = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			closeAndFocus();
		};
		const handleScroll = (event: Event) => {
			if (!menuRef.current?.contains(event.target as Node | null)) {
				setOpen(false);
			}
		};
		const handleResize = () => {
			const anchor = triggerRef.current?.getBoundingClientRect();
			if (!anchor || (anchor.width === 0 && anchor.height === 0)) {
				setOpen(false);
				return;
			}
			positionMenu();
		};
		const view = ownerDocument.defaultView;

		ownerDocument.addEventListener("pointerdown", handlePointerDown, true);
		ownerDocument.addEventListener("keydown", handleEscape, true);
		if (floating) {
			ownerDocument.addEventListener("scroll", handleScroll, true);
			view?.addEventListener("resize", handleResize);
		}
		return () => {
			ownerDocument.removeEventListener("pointerdown", handlePointerDown, true);
			ownerDocument.removeEventListener("keydown", handleEscape, true);
			if (floating) {
				ownerDocument.removeEventListener("scroll", handleScroll, true);
				view?.removeEventListener("resize", handleResize);
			}
		};
	}, [floating, isOpen, positionMenu, setOpen]);

	const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
		const controls = getEnabledControls();
		const currentIndex = controls.indexOf(event.target as HTMLButtonElement);
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			setOpen(false);
			triggerRef.current?.focus({ preventScroll: true });
		} else if (event.key === "Tab") {
			setOpen(false);
			triggerRef.current?.focus({ preventScroll: true });
		} else if (event.key === "ArrowDown" || (inline && event.key === "ArrowRight")) {
			event.preventDefault();
			focusItem(currentIndex + 1);
		} else if (event.key === "ArrowUp" || (inline && event.key === "ArrowLeft")) {
			event.preventDefault();
			focusItem(currentIndex < 0 ? -1 : currentIndex - 1);
		} else if (event.key === "Home") {
			event.preventDefault();
			focusItem(0);
		} else if (event.key === "End") {
			event.preventDefault();
			focusItem(controls.length - 1);
		} else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
			const labels = controls.map(
				(control) =>
					control.querySelector(".flashcard-menu-item-label")?.textContent ??
					control.textContent ??
					"",
			);
			const matchIndex = findTypeaheadMatchIndex(labels, currentIndex, event.key);
			if (matchIndex >= 0) {
				event.preventDefault();
				focusItem(matchIndex);
			}
		}
	};

	const activeTriggerTitle = isOpen && triggerCloseTitle ? triggerCloseTitle : triggerTitle;
	const hasTextTrigger = triggerLabel !== undefined && triggerLabel !== null;

	const menu = isOpen ? (
		<div
			ref={menuRef}
			id={menuId}
			className={`flashcard-menu${menuClassName ? ` ${menuClassName}` : ""}`}
			role="menu"
			tabIndex={-1}
			aria-label={ariaLabel}
			onKeyDown={handleMenuKeyDown}
		>
			{items.map((item, index) => {
				const Icon = item.icon;
				const isLoading = Boolean(item.loading);
				const isDisabled = Boolean(item.disabled || isLoading);
				const spinnerClass = item.iconClassName
					? `flashcard-menu-spinner ${item.iconClassName}`
					: "flashcard-menu-spinner";
				return (
					<React.Fragment key={item.key}>
						{item.separatorBefore && index > 0 && (
							<hr className="flashcard-menu-separator" />
						)}
						<button
							type="button"
							className={`flashcard-menu-item${item.danger ? " is-danger" : ""}${isLoading ? " is-loading" : ""}`}
							role="menuitem"
							tabIndex={-1}
							disabled={isDisabled}
							aria-busy={isLoading ? true : undefined}
							title={item.title}
							onClick={(event) => {
								if (stopPropagation) event.stopPropagation();
								const fromKeyboard = event.detail === 0;
								setOpen(false);
								if (fromKeyboard) {
									triggerRef.current?.focus({ preventScroll: true });
								}
								item.onSelect();
							}}
						>
							{isLoading ? (
								<LoaderCircle
									size={15}
									className={spinnerClass}
									aria-hidden="true"
								/>
							) : (
								Icon && (
									<Icon
										size={15}
										className={item.iconClassName}
										aria-hidden="true"
									/>
								)
							)}
							<span className="flashcard-menu-item-label">{item.label}</span>
							{item.meta !== undefined &&
								item.meta !== null &&
								item.meta !== false &&
								item.meta !== "" && (
									<span className="flashcard-menu-meta">{item.meta}</span>
								)}
							{item.shortcut && (
								<span className="flashcard-menu-shortcut" aria-hidden="true">
									{item.shortcut}
								</span>
							)}
						</button>
					</React.Fragment>
				);
			})}
		</div>
	) : null;

	return (
		<div
			ref={rootRef}
			className={`flashcard-menu-root is-${align}${inline ? " is-inline" : ""}`}
		>
			<FlashcardButton
				ref={triggerRef}
				preset={hasTextTrigger ? undefined : "icon"}
				variant={triggerVariant ?? (hasTextTrigger ? "ghost" : undefined)}
				size={triggerSize}
				icon={triggerIcon}
				trailingIcon={hasTextTrigger ? ChevronDown : undefined}
				className={`flashcard-menu-trigger${hasTextTrigger ? " has-label" : ""}${triggerClassName ? ` ${triggerClassName}` : ""}`}
				onClick={(event) => {
					if (stopPropagation) event.stopPropagation();
					const fromKeyboard = event.detail === 0;
					if (!isOpen && fromKeyboard) {
						openFocusMode.current = "first";
					}
					setOpen(!isOpen);
					if (isOpen && fromKeyboard) {
						triggerRef.current?.focus({ preventScroll: true });
					}
				}}
				onKeyDown={(event) => {
					if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
					event.preventDefault();
					const mode = event.key === "ArrowUp" ? "last" : "first";
					if (isOpen) {
						focusItem(mode === "last" ? -1 : 0);
					} else {
						openFocusMode.current = mode;
						setOpen(true);
					}
				}}
				active={isOpen}
				disabled={disabled}
				title={
					hasTextTrigger && activeTriggerTitle === triggerLabel
						? undefined
						: activeTriggerTitle
				}
				aria-label={hasTextTrigger ? undefined : activeTriggerTitle}
				aria-haspopup="menu"
				aria-expanded={isOpen}
				aria-controls={isOpen ? menuId : undefined}
			>
				{triggerLabel}
			</FlashcardButton>
			{floating
				? menu &&
					portalHost &&
					createPortal(
						<div className="fc-overlay flashcard-menu-root is-floating">{menu}</div>,
						portalHost,
					)
				: menu}
		</div>
	);
};

export const FlashcardMenu = Menu;
