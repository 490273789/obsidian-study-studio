# 听说练习播放运行时与字幕草稿引擎保持分离

听说练习的播放、材料目录与学习进度（`AudioPracticeRuntime`）和异步分块转写、参考文本对齐与草稿审核（`SubtitleDraftEngine`）作为两个独立深模块，由 `audio-practice/feature.tsx` 分别持有其生命周期，并通过单向 `attachObserver(generation.asMaterialObserver())` 与 `commitSubtitles` 回调协同。不将两者合并为单一模块，是为了避免 ~2100 行混合状态机、防止转写进度与审核编辑频繁触发播放快照重渲染，并让审核对话框直接对接 `SubtitleDraftEngine`；两者间的重入与并发不变量由真实联动领域测试保障。
