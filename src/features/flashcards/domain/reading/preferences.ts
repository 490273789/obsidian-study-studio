export const levels = ["A1", "A2", "B1", "B2", "C1"] as const;
export const topics = ["Everyday life", "Work or school", "Travel", "Science", "Opinion"] as const;
export type Level = (typeof levels)[number];
export type Topic = (typeof topics)[number];
export interface ReadingPreferences {
	level?: Level;
	topic?: Topic;
	folder?: string;
}
export function preferences(value: unknown): ReadingPreferences {
	if (!value || typeof value !== "object") return {};
	const { level, topic, folder } = value as ReadingPreferences;
	return {
		...(level && levels.includes(level) ? { level } : {}),
		...(topic && topics.includes(topic) ? { topic } : {}),
		...(typeof folder === "string" ? { folder } : {}),
	};
}
export function nextTopic(last?: Topic) {
	return topics[last ? (topics.indexOf(last) + 1) % topics.length : 0] ?? topics[0];
}
