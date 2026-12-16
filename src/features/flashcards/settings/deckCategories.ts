export interface DeckCategory {
	name: string;
	tags: string[];
}

export function tagKey(tag: string): string {
	return tag.trim().toLowerCase();
}

/** Only configured tags can be assigned. First category wins after a conflicting sync. */
export function normalizeDeckCategories(raw: unknown, tags: readonly string[]): DeckCategory[] {
	if (!Array.isArray(raw)) return [];
	const available = new Map(tags.map((tag) => [tagKey(tag), tag]));
	const names = new Set<string>();
	const result: DeckCategory[] = [];
	for (const item of raw) {
		if (typeof item?.name !== "string" || !Array.isArray(item.tags)) continue;
		const name = item.name.trim();
		if (!name || names.has(name.toLowerCase())) continue;
		names.add(name.toLowerCase());
		const members: string[] = [];
		for (const value of item.tags) {
			if (typeof value !== "string") continue;
			const key = tagKey(value);
			const tag = available.get(key);
			if (!key || !tag) continue;
			members.push(tag);
			available.delete(key);
		}
		result.push({ name, tags: members });
	}
	return result;
}

export function categoriesByTag(categories: readonly DeckCategory[]): Map<string, string> {
	const byTag = new Map<string, string>();
	for (const { name, tags } of categories) {
		for (const tag of tags) byTag.set(tagKey(tag), name);
	}
	return byTag;
}
