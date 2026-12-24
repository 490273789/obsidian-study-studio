import { describe, expect, it } from "vite-plus/test";
import { normalizeVaultPath } from "../path";

describe("normalizeVaultPath", () => {
	it("normalizes slashes, backslashes, and leading or trailing separators", () => {
		expect(normalizeVaultPath("dictionaries/test/compiled-v2/manifest.json")).toBe(
			"dictionaries/test/compiled-v2/manifest.json",
		);
		expect(normalizeVaultPath("/dictionaries//test\\compiled-v2\\manifest.json/")).toBe(
			"dictionaries/test/compiled-v2/manifest.json",
		);
		expect(normalizeVaultPath("local:test/sandbox-storage.json")).toBe(
			"local:test/sandbox-storage.json",
		);
	});

	it("returns root slash for empty or separator-only paths", () => {
		expect(normalizeVaultPath("")).toBe("/");
		expect(normalizeVaultPath("/")).toBe("/");
		expect(normalizeVaultPath("///\\//")).toBe("/");
	});
});
