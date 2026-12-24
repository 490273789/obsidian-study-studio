import React from "react";
import type { LucideIcon } from "lucide-react";
import "./StatCards.scss";

export type StatCardTone = "blue" | "green" | "orange" | "purple" | "red";

export interface StatCardItem {
	key: string;
	value: React.ReactNode;
	label: React.ReactNode;
	tone?: StatCardTone;
	icon?: LucideIcon;
}

export interface StatCardsProps {
	items: StatCardItem[];
	className?: string;
	columns?: number;
	ariaLabel?: string;
}

/**
 * Compact stat summary component.
 * Renders a semantic list of labeled metrics with theme-tinted icon badges
 * and tabular numeric alignment.
 */
export const StatCards: React.FC<StatCardsProps> = ({
	items,
	className = "",
	columns,
	ariaLabel,
}) => {
	if (!items || items.length === 0) return null;

	const colClass = `columns-${columns ?? items.length}`;

	return (
		<div className={`flashcard-stat-cards-container ${className}`}>
			<ul className={`flashcard-stat-cards ${colClass}`} aria-label={ariaLabel}>
				{items.map(({ key, value, label, tone = "purple", icon: StatIcon }) => (
					<li className="flashcard-stat-card" key={key}>
						{StatIcon && (
							<div
								className={`flashcard-stat-card-icon tone-${tone}`}
								aria-hidden="true"
							>
								<StatIcon size={16} aria-hidden="true" />
							</div>
						)}
						<dl className="flashcard-stat-card-content">
							<dt className="flashcard-stat-card-label">{label}</dt>
							<dd className="flashcard-stat-card-value">{value}</dd>
						</dl>
					</li>
				))}
			</ul>
		</div>
	);
};
