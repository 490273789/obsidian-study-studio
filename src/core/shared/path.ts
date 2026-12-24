/**
 * Normalizes a vault-relative or virtual package path without depending on
 * Obsidian's runtime `normalizePath`, matching its slash-collapsing and
 * boundary-trimming semantics for pure domain modules.
 */
export function normalizeVaultPath(value: string): string {
	const collapsed = value.replaceAll("\\", "/").replace(/\/+/g, "/");
	const trimmed = collapsed.replace(/^\/+|\/+$/g, "");
	return trimmed.length === 0 ? "/" : trimmed;
}
