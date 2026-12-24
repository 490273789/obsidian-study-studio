import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const sourceRoot = path.resolve("src");
const featuresRoot = path.join(sourceRoot, "features");
const featuresEntry = path.join(featuresRoot, "index.ts");
const coreSettingsSlices = path.join(sourceRoot, "core", "host", "settingsSlices.ts");
const storageRoot = path.join(featuresRoot, "flashcards", "domain", "storage");
const storageCommitFormat = path.join(storageRoot, "sessionCommitFormat");

const PURE_DOMAIN_FORBIDDEN_RUNTIME = ["obsidian", "react", "react-dom"];

const files = (await readdir(sourceRoot, { recursive: true }))
	.filter((file) => /\.(?:ts|tsx)$/.test(file))
	.map((file) => path.join(sourceRoot, file));
const violations = [];

for (const file of files) {
	const source = await readFile(file, "utf8");
	for (const entry of extractImports(source)) {
		const { specifier, typeOnly } = entry;

		// 1. All feature domain/ and settings/ modules stay pure (no runtime obsidian/react).
		//    Pure `import type` from `obsidian` remains allowed per docs/agents/architecture.md.
		if (
			!typeOnly &&
			isForbiddenPureRuntime(specifier) &&
			isPureFeatureLayer(file) &&
			!isTestFile(file)
		) {
			violations.push(
				`${relative(file)} has a runtime import of "${specifier}" from a pure domain/settings layer`,
			);
		}

		if (!specifier.startsWith(".")) continue;
		const target = stripExtension(path.normalize(path.resolve(path.dirname(file), specifier)));
		const sourceFeature = featureId(file);
		const targetFeature = featureId(target);

		// 2. Cross-feature relative imports are permitted solely in src/features/index.ts.
		if (
			sourceFeature &&
			targetFeature &&
			sourceFeature !== targetFeature &&
			file !== featuresEntry
		) {
			violations.push(
				`${relative(file)} imports the ${targetFeature} feature (${specifier})`,
			);
		}

		// 3. core/ never imports feature UI, and never runtime-imports a feature slice
		//    outside the explicit settings-slice registry in core/host/settingsSlices.ts.
		if (isCore(file) && !isTestFile(file)) {
			if (/[\\/]features[\\/][^\\/]+[\\/]ui(?:[\\/]|$)/.test(target)) {
				violations.push(`${relative(file)} imports feature UI (${specifier})`);
			} else if (!typeOnly && targetFeature && file !== coreSettingsSlices) {
				violations.push(
					`${relative(file)} runtime-imports the ${targetFeature} feature from core (${specifier})`,
				);
			}
		}

		// 4. Storage-private sessionCommitFormat never leaks outside flashcards/domain/storage/.
		if (target === storageCommitFormat && !file.startsWith(storageRoot + path.sep)) {
			violations.push(
				`${relative(file)} imports storage-private session commit formatting (${specifier})`,
			);
		}
	}
}

if (violations.length > 0) {
	console.error(
		"Module-boundary violations:\n" + violations.map((item) => `- ${item}`).join("\n"),
	);
	process.exitCode = 1;
} else {
	console.log("Module-boundary checks passed.");
}

/**
 * Extracts static imports/re-exports, side-effect imports, and dynamic `import(...)`
 * while stripping comments so commented examples do not cause false positives.
 */
function extractImports(source) {
	const stripped = stripComments(source);
	const results = [];

	// Static `import ... from "..."` and `export ... from "..."` (never crossing `;`)
	const staticPattern = /(?:^|[;\n])\s*(import|export)\s+([^;]*?)\s+from\s+["']([^"']+)["']/g;
	for (const match of stripped.matchAll(staticPattern)) {
		const clause = match[2].trim();
		const specifier = match[3];
		results.push({ specifier, typeOnly: isTypeOnlyClause(clause) });
	}

	// Side-effect `import "..."`
	const sideEffectPattern = /(?:^|[;\n])\s*import\s+["']([^"']+)["']/g;
	for (const match of stripped.matchAll(sideEffectPattern)) {
		results.push({ specifier: match[1], typeOnly: false });
	}

	// Dynamic `import("...")`
	const dynamicPattern = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
	for (const match of stripped.matchAll(dynamicPattern)) {
		results.push({ specifier: match[1], typeOnly: false });
	}

	return results;
}

function isTypeOnlyClause(clause) {
	if (/^type\b/.test(clause)) return true;
	// Named-only import/export where every specifier is prefixed with `type`:
	// e.g. `{ type A, type B as C }`
	const namedOnly = clause.match(/^\{([\s\S]*)\}$/);
	if (!namedOnly) return false;
	const entries = namedOnly[1]
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
	return entries.length > 0 && entries.every((entry) => /^type\s+/.test(entry));
}

function stripComments(source) {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

function stripExtension(filePath) {
	return filePath.replace(/\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/, "");
}

function featureId(file) {
	if (file === featuresRoot || file === stripExtension(featuresEntry)) return null;
	if (!file.startsWith(featuresRoot + path.sep)) return null;
	const rel = file.slice(featuresRoot.length + 1);
	const firstSegment = rel.split(path.sep)[0];
	if (!firstSegment || firstSegment === "index.ts" || firstSegment === "index") return null;
	return firstSegment;
}

function isCore(file) {
	return file.startsWith(path.join(sourceRoot, "core") + path.sep);
}

function isForbiddenPureRuntime(specifier) {
	return PURE_DOMAIN_FORBIDDEN_RUNTIME.some(
		(pkg) => specifier === pkg || specifier.startsWith(`${pkg}/`),
	);
}

function isPureFeatureLayer(file) {
	const id = featureId(file);
	if (!id) return false;
	const domainRoot = path.join(featuresRoot, id, "domain") + path.sep;
	const settingsRoot = path.join(featuresRoot, id, "settings") + path.sep;
	return file.startsWith(domainRoot) || file.startsWith(settingsRoot);
}

function isTestFile(file) {
	const segments = file.split(path.sep);
	return segments.includes("__tests__") || /\.test\.(?:ts|tsx)$/.test(file);
}

function relative(file) {
	return path.relative(process.cwd(), file);
}
