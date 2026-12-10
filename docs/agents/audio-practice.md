# 听说练习指南

读这个指南再改听说练习的材料编辑、文件目录、字幕草稿、播放、转写配置或失败文案。

## 材料编辑会话

`src/features/audio-practice/ui/materialEditSession.ts` 是 view 级深模块，拥有听说材料编辑的全部交互竞态：

- 每个 view 一个实例（`AudioPracticeView` 用 `useMemo` 创建并在卸载时 `dispose()`），多窗格草稿互不影响。
- `openEdit` 保存打开时的 `expectedMaterial`，`submit()` 将其传入 `editMaterial`，材料被外部替换会返回 `stale-material` 并保持弹窗打开。
- 文本文件读取使用会话内 token，晚到结果不覆盖新选择或用户输入；读取失败写入 `readFailure`，不污染 runtime 状态。
- 仅成功提交才关闭弹窗；提交失败保留表单与错误供重试；提交中忽略 `cancel`。候选列表由 `AudioPracticeCatalog.list()` + `subscribe()` 驱动，并并入当前材料路径。
- 视图只渲染快照并派发 intent，禁止在 view 内重新维护弹窗状态、操作 ID 或表单 `useState`。
- 失败归属由会话提交结果决定（不能用 operation id 反查）：发起视图仅在弹窗内展示自身 `failure` 并抑制重复页面 alert，其他视图展示 runtime `materialOperation.failure`。

## 模块边界与文件 port

- `AudioPracticeCatalog`（路径枚举与订阅）和 `AudioPracticeFiles`（单文件读写/存在性/媒体 URL/字幕写入）由 `obsidian/vaultFiles.ts` 的同一 adapter 实现；domain 层不接触 `app.vault`。
- 播放、材料切换/删除与字幕持久化归 `AudioPracticeRuntime`；字幕生成、对齐、草稿审核与编辑归 `SubtitleDraftEngine`；视图交互节流、完成态推导、实际计时、快捷键、可见性暂停与居中滚动归 `PracticeViewInteraction`（`ui/practiceViewInteraction.ts`）；`ReviewDialog`（`ui/ReviewDialog.tsx`）直接与 `SubtitleDraftEngine` 交互。
- `SubtitleDraftEngine` 由 `feature.tsx` 的 feature lifetime 直接拥有（见 [ADR 0013](../../docs/adr/0013-audio-practice-runtime-and-subtitle-draft-separation.md)），先构造 `runtime` 再构造 `generation`，通过 `runtime.attachObserver(generation.asMaterialObserver())` 单向挂载，并通过回调 `commitSubtitles` 写回；`AudioPracticeRuntime` 不代理草稿方法、不反向导入 `subtitleDraftEngine.ts`、快照也不混入 `draft`。生成/忙碌态判断收敛在 `SubtitleDraftEngine` 导出的状态谓词，view 由此推导禁用态，不把生成状态复制进编辑会话。

## 转写配置与迁移

- 转写引擎在工作台「AI 引擎设置」的 `asr` 类型中统一配置；`audioPractice.transcriptionEngineId` 仅存引擎 id（空值表示默认 ASR 引擎），设置页不出现密钥、Base URL 或模型字段。
- `core/media/transcription/MediaTranscriptionEngine` 负责从 `ai.engines` 解析选中的 `asr` 引擎、按 provider 读取 SecretStorage 密钥（旧明文仅迁移兜底）、校验配置并计算指纹；选定服务缺失或密钥读取失败时不回退其他引擎。
- 视频经 `features/index.ts` 复用同一引擎能力；异步计算指纹后须复核当前设置，禁止按旧签名执行新设置，且仅读取指纹不要求密钥可用。
- 旧设置转写字段在首次加载时由 `core/ai/legacy.ts` 迁移为稳定 legacy id 的 `asr` 引擎，仅复制 SecretStorage 引用，不复制密钥值。

## 测试

按模块职责在 `ui/__tests__/`、`domain/__tests__/`、`settings/__tests__/` 与 `core/media/transcription/__tests__/` 补充针对性测试；编辑会话测试不 mock React，重点覆盖会话竞态、失败归属、Unicode 分词对齐、分块流水线、`AudioPracticeRuntime` 与 `SubtitleDraftEngine` 真实联动（`audioPracticeSubtitleCoupling.test.ts`）、指纹校验与快捷键/节流交互。
