import {
	DEFAULT_LOG_FILE_PATH,
	normalizeDifficulty,
	verdictForScore,
	type GradedSentenceItem,
	type SentenceDifficulty,
	type SentencePracticeMode,
	type SentencePracticeRecord,
	type SentenceVerdict,
} from "./types";

const RECORD_FORMAT_VERSION = "1";
const START_MARKER_PATTERN =
	/<!--\s*study-studio:sentence-practice:start\s+id="([^"]+)"\s+v="([^"]+)"(?:\s+ts="(\d+)")?\s*-->/g;
const END_MARKER_PATTERN = /<!--\s*study-studio:sentence-practice:end\s+id="([^"]+)"\s*-->/g;
const INVALID_PATH_CHARS = /[\\:*?"<>|]/;

function hasControlChar(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		if (value.charCodeAt(i) < 32) return true;
	}
	return false;
}

function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

/** Formats a local timestamp as `YYYY-MM-DD HH:mm` for human-readable Markdown headings. */
export function formatLocalDateTime(timestamp: number): string {
	const date = new Date(timestamp);
	return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function parseLocalDateTime(value: string): number | null {
	const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/);
	if (!match) return null;
	const [, y, m, d, hh, mm] = match;
	const parsed = new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), 0, 0);
	const ts = parsed.getTime();
	return Number.isFinite(ts) ? ts : null;
}

/**
 * Validates and normalizes a vault-relative Markdown path for the practice log.
 * Returns `fallback` when empty or unsafe (`..` traversal or invalid characters).
 */
export function normalizeLogFilePath(raw: unknown, fallback = DEFAULT_LOG_FILE_PATH): string {
	if (typeof raw !== "string") return fallback;
	const normalizedSlashes = raw.trim().replaceAll("\\", "/").replace(/^\/+/, "");
	if (!normalizedSlashes) return fallback;
	const segments = normalizedSlashes.split("/").filter((part) => part.length > 0);
	if (segments.length === 0) return fallback;
	for (const segment of segments) {
		if (
			segment === "." ||
			segment === ".." ||
			INVALID_PATH_CHARS.test(segment) ||
			hasControlChar(segment)
		) {
			return fallback;
		}
	}
	const joined = segments.join("/");
	if (joined.toLocaleLowerCase().endsWith(".md")) {
		return joined;
	}
	return `${joined}.md`;
}

export function isValidLogFilePath(raw: string): boolean {
	return normalizeLogFilePath(raw, "") !== "";
}

/** Neutralizes HTML comment delimiters and newlines so block boundaries cannot be forged. */
export function sanitizeMarkdownInline(text: string): string {
	return text
		.replace(/[\r\n]+/g, " ")
		.replaceAll("<!--", "&lt;!--")
		.replaceAll("-->", "--&gt;")
		.trim();
}

function unescapeMarkdownInline(text: string): string {
	return text.replaceAll("&lt;!--", "<!--").replaceAll("--&gt;", "-->").trim();
}

function difficultyLabelZh(difficulty: SentenceDifficulty): string {
	const labels: Record<SentenceDifficulty, string> = {
		1: "入门",
		2: "基础",
		3: "进阶",
		4: "熟练",
		5: "高阶",
	};
	return `${difficulty} 级（${labels[difficulty]}）`;
}

function verdictLabelZh(verdict: SentenceVerdict): string {
	switch (verdict) {
		case "correct":
			return "正确";
		case "mostly-correct":
			return "基本正确";
		case "needs-work":
			return "需改进";
		case "unanswered":
			return "未作答";
	}
}

function parseVerdictZh(label: string, score: number, userAnswer: string): SentenceVerdict {
	if (!userAnswer.trim() || label.includes("未作答")) return "unanswered";
	if (label.includes("基本正确")) return "mostly-correct";
	if (label.includes("需改进")) return "needs-work";
	if (label.includes("正确")) return "correct";
	return verdictForScore(score);
}

function modeLabelZh(mode: SentencePracticeMode): string {
	return mode === "words" ? "指定词汇" : "自由主题";
}

function parseModeZh(label: string): SentencePracticeMode | null {
	if (label.includes("指定词汇")) return "words";
	if (label.includes("自由主题")) return "free";
	return null;
}

function stripWrappingCodeTicks(value: string): string {
	const trimmed = value.trim();
	if (trimmed.startsWith("`") && trimmed.endsWith("`") && trimmed.length >= 2) {
		return trimmed.slice(1, -1).trim();
	}
	return trimmed;
}

export function formatSentencePracticeRecord(
	record: SentencePracticeRecord,
	lineEnding: "\n" | "\r\n" = "\n",
): string {
	const dateText = formatLocalDateTime(record.createdAt);
	const modeText = modeLabelZh(record.mode);
	const difficultyText = difficultyLabelZh(record.difficulty);
	const avgText = `${record.averageScore.toFixed(1)}/10`;
	const lines: string[] = [
		`<!-- study-studio:sentence-practice:start id="${sanitizeMarkdownInline(record.id)}" v="${RECORD_FORMAT_VERSION}" ts="${record.createdAt}" -->`,
		`## ${dateText} · ${modeText} · ${difficultyText} · 均分 ${avgText}`,
		"",
		`- **时间**：${dateText}`,
		`- **模式**：${modeText}`,
	];

	if (record.mode === "free" && record.topic.trim()) {
		lines.push(`- **主题**：${sanitizeMarkdownInline(record.topic)}`);
	}
	if (record.mode === "words" && record.targetWords.length > 0) {
		lines.push(
			`- **词汇**：${record.targetWords.map((w) => sanitizeMarkdownInline(w)).join(", ")}`,
		);
	}

	lines.push(`- **难度**：${difficultyText}`);
	lines.push(`- **均分**：${avgText}`);
	lines.push(`- **总评**：${sanitizeMarkdownInline(record.summary)}`);
	if (record.weakPoints.length > 0) {
		lines.push(
			`- **薄弱点**：${record.weakPoints.map((w) => sanitizeMarkdownInline(w)).join("；")}`,
		);
	}

	for (const item of record.items) {
		lines.push("");
		lines.push(`### ${item.index}. ${sanitizeMarkdownInline(item.promptZh)}`);
		if (item.targetWord) {
			lines.push(`- **目标词**：\`${sanitizeMarkdownInline(item.targetWord)}\``);
		}
		lines.push(
			`- **我的作答**：${item.userAnswer.trim() ? sanitizeMarkdownInline(item.userAnswer) : "（未作答）"}`,
		);
		lines.push(`- **评分**：${item.score}/10（${verdictLabelZh(item.verdict)}）`);
		lines.push(`- **点评**：${sanitizeMarkdownInline(item.feedback)}`);
		if (item.targetWordFeedback?.trim()) {
			lines.push(`- **目标词点评**：${sanitizeMarkdownInline(item.targetWordFeedback)}`);
		}
		lines.push("- **标准答案**：");
		for (const ref of item.referenceAnswers) {
			lines.push(`  - ${sanitizeMarkdownInline(ref)}`);
		}
	}

	lines.push(
		`<!-- study-studio:sentence-practice:end id="${sanitizeMarkdownInline(record.id)}" -->`,
	);
	return lines.join(lineEnding) + lineEnding;
}

function parseRecordBlock(
	id: string,
	version: string,
	tsAttr: string | undefined,
	body: string,
): SentencePracticeRecord | null {
	if (version !== RECORD_FORMAT_VERSION) return null;
	const lines = body.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");

	let timeText = "";
	let mode: SentencePracticeMode | null = null;
	let topic = "";
	let targetWords: string[] = [];
	let difficulty: SentenceDifficulty | null = null;
	let averageScore: number | null = null;
	let summary = "";
	let weakPoints: string[] = [];

	const items: GradedSentenceItem[] = [];
	let currentItem: {
		index: number;
		promptZh: string;
		targetWord?: string;
		userAnswer: string;
		score: number;
		verdict: SentenceVerdict;
		feedback: string;
		referenceAnswers: string[];
		targetWordFeedback?: string;
		readingRefs: boolean;
	} | null = null;

	const flushItem = (): boolean => {
		if (!currentItem) return true;
		if (!currentItem.promptZh || currentItem.referenceAnswers.length === 0) return false;
		items.push({
			index: currentItem.index,
			promptZh: currentItem.promptZh,
			...(currentItem.targetWord ? { targetWord: currentItem.targetWord } : {}),
			userAnswer: currentItem.userAnswer,
			score: currentItem.score,
			verdict: currentItem.verdict,
			feedback: currentItem.feedback,
			referenceAnswers: currentItem.referenceAnswers,
			...(currentItem.targetWordFeedback
				? { targetWordFeedback: currentItem.targetWordFeedback }
				: {}),
		});
		currentItem = null;
		return true;
	};

	for (const rawLine of lines) {
		const line = rawLine.trimEnd();
		const headingMatch = line.match(/^###\s+(\d+)\.\s+(.+)$/);
		if (headingMatch) {
			if (!flushItem()) return null;
			currentItem = {
				index: Number(headingMatch[1]),
				promptZh: unescapeMarkdownInline(headingMatch[2]!),
				userAnswer: "",
				score: 0,
				verdict: "needs-work",
				feedback: "",
				referenceAnswers: [],
				readingRefs: false,
			};
			continue;
		}

		if (currentItem) {
			if (currentItem.readingRefs) {
				const refMatch = line.match(/^\s{2,}-\s+(.+)$/);
				if (refMatch) {
					const refText = unescapeMarkdownInline(refMatch[1]!);
					if (refText) currentItem.referenceAnswers.push(refText);
					continue;
				}
				if (line.trim() !== "") {
					currentItem.readingRefs = false;
				}
			}

			const fieldMatch = line.match(/^-\s+\*\*([^*]+)\*\*：(.*)$/);
			if (!fieldMatch) continue;
			const key = fieldMatch[1]!.trim();
			const val = fieldMatch[2]!.trim();
			if (key === "目标词") {
				currentItem.targetWord = unescapeMarkdownInline(stripWrappingCodeTicks(val));
			} else if (key === "我的作答") {
				currentItem.userAnswer = val === "（未作答）" ? "" : unescapeMarkdownInline(val);
			} else if (key === "评分") {
				const scoreMatch = val.match(/^(\d+(?:\.\d+)?)\s*\/\s*10(?:（([^）]+)）)?/);
				if (!scoreMatch) return null;
				const parsedScore = Math.min(10, Math.max(0, Math.round(Number(scoreMatch[1]))));
				currentItem.score = parsedScore;
				currentItem.verdict = parseVerdictZh(
					scoreMatch[2] ?? "",
					parsedScore,
					currentItem.userAnswer,
				);
			} else if (key === "点评") {
				currentItem.feedback = unescapeMarkdownInline(val);
			} else if (key === "目标词点评") {
				currentItem.targetWordFeedback = unescapeMarkdownInline(val);
			} else if (key === "标准答案") {
				currentItem.readingRefs = true;
			}
			continue;
		}

		const metaMatch = line.match(/^-\s+\*\*([^*]+)\*\*：(.*)$/);
		if (!metaMatch) continue;
		const key = metaMatch[1]!.trim();
		const val = metaMatch[2]!.trim();
		if (key === "时间") {
			timeText = val;
		} else if (key === "模式") {
			mode = parseModeZh(val);
		} else if (key === "主题") {
			topic = unescapeMarkdownInline(val);
		} else if (key === "词汇") {
			targetWords = val
				.split(",")
				.map((part) => unescapeMarkdownInline(part))
				.filter(Boolean);
		} else if (key === "难度") {
			const levelMatch = val.match(/^([1-5])\s*级/);
			if (levelMatch) difficulty = normalizeDifficulty(Number(levelMatch[1]));
		} else if (key === "均分") {
			const avgMatch = val.match(/^(\d+(?:\.\d+)?)\s*\/\s*10/);
			if (avgMatch) averageScore = Math.round(Number(avgMatch[1]) * 10) / 10;
		} else if (key === "总评") {
			summary = unescapeMarkdownInline(val);
		} else if (key === "薄弱点") {
			weakPoints = val
				.split("；")
				.map((part) => unescapeMarkdownInline(part))
				.filter(Boolean);
		}
	}

	if (!flushItem()) return null;
	if (!mode || !difficulty || averageScore === null || !summary || items.length === 0) {
		return null;
	}

	const createdAt =
		tsAttr && /^\d+$/.test(tsAttr)
			? Number(tsAttr)
			: (parseLocalDateTime(timeText) ?? Date.now());

	return {
		id,
		createdAt,
		mode,
		difficulty,
		topic,
		targetWords,
		averageScore,
		summary,
		weakPoints,
		items,
	};
}

interface BlockMatch {
	readonly id: string;
	readonly startIndex: number;
	readonly endIndex: number;
	readonly version: string;
	readonly tsAttr?: string;
	readonly innerBody: string;
}

function scanRecordBlocks(markdown: string): {
	blocks: BlockMatch[];
	malformedCount: number;
} {
	const starts = [...markdown.matchAll(new RegExp(START_MARKER_PATTERN.source, "g"))];
	const ends = [...markdown.matchAll(new RegExp(END_MARKER_PATTERN.source, "g"))];
	const blocks: BlockMatch[] = [];
	let malformedCount = 0;
	let endCursor = 0;

	for (let i = 0; i < starts.length; i++) {
		const start = starts[i]!;
		const id = start[1]!;
		const version = start[2]!;
		const tsAttr = start[3];
		const startOffset = start.index!;
		const bodyStart = startOffset + start[0].length;
		const nextStartOffset = i + 1 < starts.length ? starts[i + 1]!.index! : markdown.length;

		while (endCursor < ends.length && ends[endCursor]!.index! < bodyStart) {
			malformedCount++;
			endCursor++;
		}

		const end = ends[endCursor];
		if (!end || end.index! >= nextStartOffset || end[1] !== id) {
			malformedCount++;
			continue;
		}
		endCursor++;
		blocks.push({
			id,
			startIndex: startOffset,
			endIndex: end.index! + end[0].length,
			version,
			tsAttr,
			innerBody: markdown.slice(bodyStart, end.index!),
		});
	}

	while (endCursor < ends.length) {
		malformedCount++;
		endCursor++;
	}

	return { blocks, malformedCount };
}

export function parseSentencePracticeLog(markdown: string): {
	records: SentencePracticeRecord[];
	malformedCount: number;
} {
	const { blocks, malformedCount: markerErrors } = scanRecordBlocks(markdown);
	let malformedCount = markerErrors;
	const records: SentencePracticeRecord[] = [];

	for (const block of blocks) {
		const parsed = parseRecordBlock(block.id, block.version, block.tsAttr, block.innerBody);
		if (!parsed) {
			malformedCount++;
			continue;
		}
		records.push(parsed);
	}

	records.sort((a, b) => b.createdAt - a.createdAt);
	return { records, malformedCount };
}

function detectLineEnding(text: string): "\n" | "\r\n" {
	return text.includes("\r\n") ? "\r\n" : "\n";
}

export function appendSentencePracticeRecord(
	current: string,
	record: SentencePracticeRecord,
): string {
	const lineEnding = detectLineEnding(current);
	const formatted = formatSentencePracticeRecord(record, lineEnding);
	if (!current) return formatted;
	const doubleBreak = `${lineEnding}${lineEnding}`;
	const separator = current.endsWith(doubleBreak)
		? ""
		: current.endsWith(lineEnding)
			? lineEnding
			: doubleBreak;
	return `${current}${separator}${formatted}`;
}

export function removeSentencePracticeRecord(
	current: string,
	recordId: string,
): { changed: boolean; content: string } {
	const { blocks } = scanRecordBlocks(current);
	const target = blocks.find((block) => block.id === recordId);
	if (!target) {
		return { changed: false, content: current };
	}

	let removeStart = target.startIndex;
	let removeEnd = target.endIndex;

	// Consume the block's trailing newline(s) or preceding separator blank line cleanly
	// so surrounding handwritten notes keep clean spacing without leaving orphan gaps.
	const trailingMatch = current.slice(removeEnd).match(/^(?:\r\n|\n){1,2}/);
	if (trailingMatch) {
		removeEnd += trailingMatch[0].length;
	}

	const after = current.slice(removeEnd);
	if (!after) {
		const before = current.slice(0, removeStart);
		const doubleBreakMatch = before.match(/(\r\n|\n)\1$/);
		if (doubleBreakMatch) {
			removeStart -= doubleBreakMatch[1]!.length;
		} else if (!trailingMatch) {
			const singleBreakMatch = before.match(/(?:\r\n|\n)$/);
			if (singleBreakMatch) {
				removeStart -= singleBreakMatch[0].length;
			}
		}
	}

	const next = current.slice(0, removeStart) + after;
	return { changed: true, content: next };
}
