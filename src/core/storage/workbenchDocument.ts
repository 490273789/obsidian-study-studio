import { isRecord } from "../shared/isRecord";

export function isValidDocument(data: unknown): data is Record<string, unknown> {
	if (!isRecord(data)) return false;
	if (data.schemaVersion === 2) return isRecord(data.settings);
	if (data.schemaVersion !== undefined && data.schemaVersion !== 1) return false;
	if ("settings" in data) return isRecord(data.settings);

	// Only legacy shapes that the settings or deck reader actually restores.
	if ("flashcardTag" in data && typeof data.flashcardTag !== "string") return false;
	if (
		"flashcardTags" in data &&
		(!Array.isArray(data.flashcardTags) ||
			!data.flashcardTags.every((tag) => typeof tag === "string"))
	)
		return false;
	if ("decks" in data && !isRecord(data.decks)) return false;
	if ("studyHistory" in data && !Array.isArray(data.studyHistory)) return false;
	return "flashcardTag" in data || "flashcardTags" in data || "decks" in data;
}
