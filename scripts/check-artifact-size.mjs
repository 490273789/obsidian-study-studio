import { readFile, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";

// Check both the stylesheet Obsidian loads and the compressed footprint.
// The expanded UI ships as a single stylesheet across all six features.
const budgets = [
	{ path: "main.js", maxBytes: 2_500_000 },
	{ path: "styles.css", maxBytes: 375_000, maxGzipBytes: 52_000 },
];

function checkSize(label, size, limit) {
	console.log(`${label}: ${size} bytes (budget ${limit})`);
	if (size > limit) {
		console.error(`${label} exceeds its committed artifact budget.`);
		process.exitCode = 1;
	}
}

for (const { path, maxBytes, maxGzipBytes } of budgets) {
	checkSize(path, (await stat(path)).size, maxBytes);
	if (maxGzipBytes !== undefined) {
		checkSize(`${path} (gzip)`, gzipSync(await readFile(path)).length, maxGzipBytes);
	}
}
