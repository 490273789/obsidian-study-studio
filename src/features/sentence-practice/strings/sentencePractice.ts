import { aiErrorText } from "../../../core/i18n/ai";
import type { Language } from "../../../core/shared/types";
import type {
	SentenceDifficulty,
	SentencePracticeFailure,
	SentencePracticeMode,
	SentenceVerdict,
} from "../domain/types";

interface DifficultyStrings {
	readonly title: string;
	readonly badge: string;
	readonly description: string;
}

const zh = {
	title: "造句练习",
	viewError: "造句练习视图加载失败。",
	disabled: "造句练习已停用，请在设置中启用。",
	openSettings: "前往设置",
	openLogFile: "打开记录文档",
	settingsTooltip: "造句练习设置",
	modes: {
		free: "自由主题",
		words: "指定词汇",
	} as Record<SentencePracticeMode, string>,
	difficulties: {
		1: {
			title: "1 级 · 入门",
			badge: "1 级（入门）",
			description: "A1 · 高频基础词、简单句",
		},
		2: {
			title: "2 级 · 基础",
			badge: "2 级（基础）",
			description: "A2 · 日常交流、基础搭配",
		},
		3: {
			title: "3 级 · 进阶",
			badge: "3 级（进阶）",
			description: "B1 · 常见从句、惯用表达",
		},
		4: {
			title: "4 级 · 熟练",
			badge: "4 级（熟练）",
			description: "B2 · 地道职场、非谓语与精准搭配",
		},
		5: {
			title: "5 级 · 高阶",
			badge: "5 级（高阶）",
			description: "C1 · 复杂句式、修辞与近义辨析",
		},
	} as Record<SentenceDifficulty, DifficultyStrings>,
	verdicts: {
		correct: "正确",
		"mostly-correct": "基本正确",
		"needs-work": "需改进",
		unanswered: "未作答",
	} as Record<SentenceVerdict, string>,
	setup: {
		modeLabel: "出题模式",
		difficultyLabel: "难度等级（1 级最简单 → 5 级最难）",
		difficultyHeading: "难度等级",
		difficultyHint: "1 最易 → 5 最难",
		questionCountLabel: "题目数量（1–10 句）",
		questionCountShort: "题数",
		topicLabel: "主题或语法重点（可选）",
		topicPlaceholder: "例如：职场会议、日常点餐、定语从句（留空则随机）",
		wordsLabel: "目标词汇（最多 10 个，支持单词或短语）",
		wordsPlaceholder: "每行一个，或用逗号、分号分隔，例如：\ntake off, in spite of, deadline",
		wordsHint: "不按空格拆分，完整支持英文短语；忽略大小写自动去重。",
		wordCount: (count: number, max: number) => `已解析 ${count} / ${max}`,
		clearWords: "清空词汇",
		hideTargetWords: "作答时隐藏目标词提示（盲练）",
		generate: "生成题目",
		generateCount: (count: number) => `生成 ${count} 道中译英题`,
		generating: "正在由 AI 生成中文造句题…",
		cancelGenerate: "取消生成",
		openAiSettings: "前往 AI 引擎设置",
	},
	answering: {
		progress: (answered: number, total: number) => `已作答 ${answered} / ${total}`,
		jumpUnanswered: "跳到未答题",
		abandon: "放弃本次",
		hideTargetWords: "隐藏目标词",
		targetWordBadge: (word: string) => `目标词：${word}`,
		targetWordHidden: "目标词已隐藏",
		answerPlaceholder: "输入你的英文造句（可留空跳过）…",
		shortcutHint: "快捷键：Ctrl / Cmd + Enter 提交批改",
		submit: "提交 AI 批改",
		resubmit: "重新批改",
		grading: "AI 正在逐句批改并生成标准答案…",
		cancelGrade: "取消批改",
		abandonConfirmKicker: "放弃确认",
		abandonConfirmTitle: "放弃当前造句练习？",
		abandonConfirmMessage: "当前已有已输入的译文，放弃后将不会保存本次作答内容。",
		abandonConfirmAction: "确认放弃",
		cancel: "取消",
	},
	result: {
		pageTitle: "批改结果",
		averageScoreLabel: "本组均分",
		totalScore: (total: number, max: number) => `总分 ${total} / ${max}`,
		summaryTitle: "AI 总评",
		weakPointsTitle: "共性薄弱点",
		anotherRound: "再来一组",
		saving: "正在自动保存到造句记录文档…",
		savedTo: (path: string) => `已自动保存到 ${path}`,
		saveFailed: "自动保存到记录文档失败，本次批改结果仍已保留。",
		retrySave: "重试保存",
		changePath: "修改记录路径",
		discardTitle: "放弃未保存的批改结果？",
		discardMessage: "这组批改尚未写入记录文档。你可以留下重试保存，或放弃这组结果。",
		discardAction: "放弃结果",
		stay: "留下重试",
		yourAnswer: "我的作答",
		unansweredText: "（未作答）",
		feedback: "逐点点评",
		targetWordFeedback: "目标词用法",
		referenceAnswers: "标准参考答案",
		copyAnswer: "复制参考答案",
		copied: "已复制",
		breakdown: {
			correct: (n: number) => `${n} 正确`,
			mostlyCorrect: (n: number) => `${n} 基本正确`,
			needsWork: (n: number) => `${n} 需改进`,
			unanswered: (n: number) => `${n} 未作答`,
		},
	},
	history: {
		sectionTitle: "历史记录",
		detailTitle: "练习详情",
		back: "返回",
		openDetail: "查看详情",
		resetFilters: "重置筛选",
		filteredCount: (shown: number, total: number) => `${shown} / ${total}`,
		untitledFree: "自由主题练习",
		pathLabel: "记录文档",
		refresh: "刷新",
		openNote: "在笔记中打开",
		filterModeAll: "全部模式",
		filterDifficultyAll: "全部难度",
		loading: "正在读取造句记录…",
		emptyNoFile: "尚未生成造句记录文档，完成一次练习批改后会自动创建并保存。",
		emptyNoRecords: "当前记录文档中还没有符合格式的造句记录。",
		emptyFiltered: "当前筛选条件下没有匹配的造句记录。",
		malformedWarning: (count: number) =>
			`检测到 ${count} 个格式受损或未闭合的记录区块，已自动跳过并完整保留原文件内容。`,
		questionCount: (count: number) => `${count} 句`,
		deleteRecord: "删除记录",
		deleteConfirmKicker: "删除确认",
		deleteConfirmTitle: "删除这条造句记录？",
		deleteConfirmMessage:
			"将从指定的 Markdown 记录文档中精确移除这条造句记录，文件中其他手写内容不会受影响。此操作无法撤销。",
		deleteConfirmAction: "确认删除",
		cancel: "取消",
	},
	settings: {
		heading: "造句练习",
		enabled: "启用造句练习",
		enabledDesc: "开启后可在闪卡主页快捷入口、命令面板和快捷键中打开造句练习。",
		engineLabel: "大语言模型引擎",
		engineDesc: "选择用于出题和批改的 LLM 引擎；未指定时跟随共享 AI 设置中的默认大模型引擎。",
		defaultEngine: "跟随全局默认 LLM 引擎",
		missingEngine: "已删除的引擎",
		manageAiHeading: "管理 AI 引擎",
		manageAiDesc: "前往共享的 AI 引擎配置页添加或测试大模型连接。",
		openAiSettings: "打开 AI 引擎设置",
		logFileLabel: "学习记录文件路径",
		logFileDesc:
			"所有造句记录都会自动追加保存到这个 Vault 内的 Markdown 文件中，作为唯一数据源。",
		logFilePlaceholder: "Study Studio/造句练习记录.md",
		logFileInvalid: "请输入有效的仓库内 Markdown 文件路径，不能包含 .. 或非法文件名字符。",
		pickLogFile: "选择笔记文件",
		openLogFile: "打开记录文件",
		logFileNotFound: "记录文档尚未创建，完成一次练习后会自动生成。",
		defaultDifficultyLabel: "默认难度等级",
		defaultQuestionCountLabel: "默认自由模式题数",
		defaultQuestionCountDesc: "每次自由主题出题的默认句子数（1–10）。",
	},
	errors: {
		vocabularyEmpty: "请至少输入 1 个英语单词或短语。",
		vocabularyTooMany: (count: number, max: number) =>
			`当前共输入 ${count} 个词汇，超过单次最多 ${max} 个的限制，请删减后再生成。`,
		vocabularyInvalid: (tokens: readonly string[]) =>
			`以下词汇格式无效（需包含英文字母且不能含特殊符号）：${tokens.slice(0, 3).join("、")}`,
		invalidPath: "记录文件路径无效，请检查设置中的 Markdown 路径。",
		pathIsFolder: "指定的记录路径是一个文件夹，请修改为具体的 .md 文件路径。",
		readFailed: "读取造句记录文档失败，请检查文件权限或同步状态。",
		writeFailed: "写入造句记录文档失败，请重试或更换文件路径。",
		unexpected: "操作失败，请稍后重试。",
	},
};

const en: typeof zh = {
	title: "Sentence practice",
	viewError: "Failed to render sentence practice.",
	disabled: "Sentence practice is disabled. Enable it in settings.",
	openSettings: "Open settings",
	openLogFile: "Open log note",
	settingsTooltip: "Sentence practice settings",
	modes: {
		free: "Free topic",
		words: "Target words",
	},
	difficulties: {
		1: {
			title: "Level 1 · Starter",
			badge: "Level 1 (Starter)",
			description: "A1 · Basic everyday words & simple clauses",
		},
		2: {
			title: "Level 2 · Elementary",
			badge: "Level 2 (Elementary)",
			description: "A2 · Daily conversation & core collocations",
		},
		3: {
			title: "Level 3 · Intermediate",
			badge: "Level 3 (Intermediate)",
			description: "B1 · Common clauses & idiomatic expressions",
		},
		4: {
			title: "Level 4 · Upper-Int",
			badge: "Level 4 (Upper-Int)",
			description: "B2 · Workplace fluency & precise verbs",
		},
		5: {
			title: "Level 5 · Advanced",
			badge: "Level 5 (Advanced)",
			description: "C1 · Nuanced prose, complex syntax & diction",
		},
	},
	verdicts: {
		correct: "Correct",
		"mostly-correct": "Mostly correct",
		"needs-work": "Needs work",
		unanswered: "Unanswered",
	},
	setup: {
		modeLabel: "Generation mode",
		difficultyLabel: "Difficulty level (1 = easiest → 5 = hardest)",
		difficultyHeading: "Difficulty",
		difficultyHint: "1 easiest → 5 hardest",
		questionCountLabel: "Sentence count (1–10)",
		questionCountShort: "Count",
		topicLabel: "Topic or grammar focus (optional)",
		topicPlaceholder:
			"e.g., team standup, dining out, relative clauses (leave blank for random)",
		wordsLabel: "Target vocabulary (up to 10 words or phrases)",
		wordsPlaceholder:
			"One per line, or separated by commas/semicolons, e.g.:\ntake off, in spite of, deadline",
		wordsHint: "Spaces are kept inside phrases; duplicates are merged case-insensitively.",
		wordCount: (count: number, max: number) => `Parsed ${count} / ${max}`,
		clearWords: "Clear words",
		hideTargetWords: "Hide target words while answering",
		generate: "Generate prompts",
		generateCount: (count: number) =>
			`Generate ${count} Chinese-to-English ${count === 1 ? "prompt" : "prompts"}`,
		generating: "Generating Chinese sentence prompts…",
		cancelGenerate: "Cancel",
		openAiSettings: "Open AI engine settings",
	},
	answering: {
		progress: (answered: number, total: number) => `Answered ${answered} / ${total}`,
		jumpUnanswered: "Go to unanswered",
		abandon: "Abandon",
		hideTargetWords: "Hide target words",
		targetWordBadge: (word: string) => `Target: ${word}`,
		targetWordHidden: "Target word hidden",
		answerPlaceholder: "Write your English sentence (leave blank to skip)…",
		shortcutHint: "Shortcut: Ctrl / Cmd + Enter to submit",
		submit: "Submit for AI grading",
		resubmit: "Retry grading",
		grading: "AI is grading your sentences and preparing references…",
		cancelGrade: "Cancel",
		abandonConfirmKicker: "Confirm abandon",
		abandonConfirmTitle: "Abandon current practice set?",
		abandonConfirmMessage:
			"You have already entered answers for this set. Abandoning will discard your unsaved inputs.",
		abandonConfirmAction: "Abandon",
		cancel: "Cancel",
	},
	result: {
		pageTitle: "Grading result",
		averageScoreLabel: "Average score",
		totalScore: (total: number, max: number) => `Total ${total} / ${max}`,
		summaryTitle: "Overall summary",
		weakPointsTitle: "Focus areas",
		anotherRound: "Practice again",
		saving: "Saving record to Markdown log…",
		savedTo: (path: string) => `Saved to ${path}`,
		saveFailed: "Failed to save to Markdown log; your graded results remain visible.",
		retrySave: "Retry save",
		changePath: "Change log path",
		discardTitle: "Discard unsaved feedback?",
		discardMessage:
			"This round has not been saved to your log. Stay to retry saving, or discard this result.",
		discardAction: "Discard result",
		stay: "Stay here",
		yourAnswer: "Your answer",
		unansweredText: "(Unanswered)",
		feedback: "Feedback",
		targetWordFeedback: "Target word usage",
		referenceAnswers: "Reference answers",
		copyAnswer: "Copy answer",
		copied: "Copied",
		breakdown: {
			correct: (n: number) => `${n} correct`,
			mostlyCorrect: (n: number) => `${n} mostly correct`,
			needsWork: (n: number) => `${n} needs work`,
			unanswered: (n: number) => `${n} unanswered`,
		},
	},
	history: {
		sectionTitle: "History",
		detailTitle: "Practice details",
		back: "Back",
		openDetail: "View details",
		resetFilters: "Reset filters",
		filteredCount: (shown: number, total: number) => `${shown} / ${total}`,
		untitledFree: "Free topic practice",
		pathLabel: "Log note",
		refresh: "Refresh",
		openNote: "Open note",
		filterModeAll: "All modes",
		filterDifficultyAll: "All levels",
		loading: "Loading practice records…",
		emptyNoFile:
			"No practice log note exists yet. It will be created automatically after your first graded set.",
		emptyNoRecords: "No saved sentence practice records were found in this note yet.",
		emptyFiltered: "No records match the current filters.",
		malformedWarning: (count: number) =>
			`Skipped ${count} malformed or unclosed record block(s) without altering the rest of your note.`,
		questionCount: (count: number) => `${count} items`,
		deleteRecord: "Delete record",
		deleteConfirmKicker: "Confirm delete",
		deleteConfirmTitle: "Delete this practice record?",
		deleteConfirmMessage:
			"This removes only this record block from your Markdown log note while keeping your surrounding notes intact. This cannot be undone.",
		deleteConfirmAction: "Delete",
		cancel: "Cancel",
	},
	settings: {
		heading: "Sentence practice",
		enabled: "Enable sentence practice",
		enabledDesc:
			"Show Sentence practice in the landing shortcuts, command palette, and hotkeys.",
		engineLabel: "LLM engine",
		engineDesc:
			"Select an LLM engine for generation and grading. Leave unset to follow the global default LLM engine.",
		defaultEngine: "Follow default LLM engine",
		missingEngine: "Removed engine",
		manageAiHeading: "Manage AI engines",
		manageAiDesc: "Add or test LLM connections in the shared AI engine settings.",
		openAiSettings: "Open AI engine settings",
		logFileLabel: "Practice log file path",
		logFileDesc:
			"Vault-relative Markdown note used as the single source of truth for all saved practice records.",
		logFilePlaceholder: "Study Studio/造句练习记录.md",
		logFileInvalid:
			"Enter a valid vault-relative Markdown path without .. segments or illegal characters.",
		pickLogFile: "Choose note",
		openLogFile: "Open log file",
		logFileNotFound:
			"Log file does not exist yet. Complete one practice set to create it automatically.",
		defaultDifficultyLabel: "Default difficulty",
		defaultQuestionCountLabel: "Default free-mode count",
		defaultQuestionCountDesc: "Default number of prompts generated in free mode (1–10).",
	},
	errors: {
		vocabularyEmpty: "Enter at least one English word or phrase.",
		vocabularyTooMany: (count: number, max: number) =>
			`You entered ${count} items, exceeding the maximum of ${max} per set. Remove extra items before generating.`,
		vocabularyInvalid: (tokens: readonly string[]) =>
			`Invalid target item(s) (must contain English letters without unsupported symbols): ${tokens.slice(0, 3).join(", ")}`,
		invalidPath: "Invalid practice log path. Check the Markdown path in settings.",
		pathIsFolder: "The configured log path points to a folder. Choose a .md file path instead.",
		readFailed: "Failed to read the practice log note.",
		writeFailed: "Failed to write to the practice log note. Retry or update the path.",
		unexpected: "Operation failed. Please try again.",
	},
};

export type SentencePracticeStrings = typeof zh;

export function sentencePracticeStrings(language: Language): SentencePracticeStrings {
	return language === "en" ? en : zh;
}

export function formatSentencePracticeFailure(
	language: Language,
	failure: SentencePracticeFailure,
): string {
	const t = sentencePracticeStrings(language);
	switch (failure.kind) {
		case "ai":
			return aiErrorText(language, failure.code);
		case "vocabulary-empty":
			return t.errors.vocabularyEmpty;
		case "vocabulary-too-many":
			return t.errors.vocabularyTooMany(failure.count, failure.max);
		case "vocabulary-invalid":
			return t.errors.vocabularyInvalid(failure.tokens);
		case "log":
			switch (failure.reason) {
				case "invalid-path":
					return t.errors.invalidPath;
				case "path-is-folder":
					return t.errors.pathIsFolder;
				case "read-failed":
					return t.errors.readFailed;
				case "write-failed":
					return t.errors.writeFailed;
			}
			break;
		case "unexpected":
			return t.errors.unexpected;
	}
}

export function isAiConfigFailure(failure: SentencePracticeFailure | null): boolean {
	return (
		failure?.kind === "ai" &&
		(failure.code === "no-default" ||
			failure.code === "config-not-found" ||
			failure.code === "missing-key" ||
			failure.code === "invalid-config")
	);
}
