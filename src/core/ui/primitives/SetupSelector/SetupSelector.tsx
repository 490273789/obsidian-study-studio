import React from "react";
import type { LucideIcon } from "lucide-react";
import { FlashcardButton } from "../Button";

export interface SetupControlGroupProps {
	icon?: LucideIcon;
	title: React.ReactNode;
	note?: React.ReactNode;
	children: React.ReactNode;
	detail?: React.ReactNode;
}

export const SetupControlGroup: React.FC<SetupControlGroupProps> = ({
	title,
	note,
	children,
	detail,
}) => {
	const titleId = React.useId();
	const noteId = React.useId();
	return (
		<section
			className="flashcard-setup-control-group"
			aria-labelledby={titleId}
			aria-describedby={note ? noteId : undefined}
		>
			<div className="flashcard-setup-control-row">
				<div className="flashcard-setup-control-copy">
					<h3 id={titleId} className="flashcard-setup-control-title">
						{title}
					</h3>
					{note && (
						<p id={noteId} className="flashcard-setup-control-note">
							{note}
						</p>
					)}
				</div>
				<div className="flashcard-setup-control-body">{children}</div>
			</div>
			{detail && <div className="flashcard-setup-control-detail">{detail}</div>}
		</section>
	);
};

export interface SetupSelectorOption<T extends string> {
	value: T;
	label: React.ReactNode;
	icon?: LucideIcon;
	disabled?: boolean;
	title?: string;
}

interface SetupSelectorProps<T extends string> {
	value: T;
	options: SetupSelectorOption<T>[];
	ariaLabel: string;
	onChange: (value: T) => void;
}

export function SetupSelector<T extends string>({
	value,
	options,
	ariaLabel,
	onChange,
}: SetupSelectorProps<T>): React.JSX.Element {
	const buttonRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
	const enabledOptions = options.filter((option) => !option.disabled);
	const focusableValue = options.some((option) => option.value === value && !option.disabled)
		? value
		: enabledOptions[0]?.value;

	const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
		const step =
			event.key === "ArrowRight" || event.key === "ArrowDown"
				? 1
				: event.key === "ArrowLeft" || event.key === "ArrowUp"
					? -1
					: 0;
		if (step === 0 || options.length <= 1) return;

		for (let offset = 1; offset <= options.length; offset++) {
			const candidateIndex = (currentIndex + step * offset + options.length) % options.length;
			const candidate = options[candidateIndex];
			if (candidate && !candidate.disabled) {
				event.preventDefault();
				if (candidate.value !== value) {
					onChange(candidate.value);
				}
				buttonRefs.current[candidateIndex]?.focus();
				return;
			}
		}
	};

	return (
		<div className="flashcard-setup-segmented" role="radiogroup" aria-label={ariaLabel}>
			{options.map((option, index) => {
				const isSelected = value === option.value;
				return (
					<FlashcardButton
						key={option.value}
						ref={(node) => {
							buttonRefs.current[index] = node;
						}}
						type="button"
						// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Segmented selector pairs FlashcardButton styling with radio-group keyboard semantics.
						role="radio"
						aria-checked={isSelected}
						tabIndex={option.value === focusableValue ? 0 : -1}
						icon={option.icon}
						iconSize={15}
						className="flashcard-setup-segment-btn"
						active={isSelected}
						disabled={option.disabled}
						title={option.title}
						onClick={() => onChange(option.value)}
						onKeyDown={(event) => handleKeyDown(event, index)}
					>
						<span className="flashcard-setup-segment-label">{option.label}</span>
					</FlashcardButton>
				);
			})}
		</div>
	);
}
