# 本地视频播放器指南

读这个指南再改本地视频的播放控件、快捷键、播放焦点、浮动窗口、拖拽/缩放、队列或持久化。

## Surface ownership

`src/features/video-player/ui/playerViewInteraction.ts` 的 `PlayerViewInteraction` 是 player surface 的唯一交互 owner：

- **DOM 行为**：通过 `PlayerViewRefs.focusSurface` 取得 focus surface 后，设置 `role="application"` 与 `tabIndex=0`，挂 `keydown` / `pointerdown`；view 只渲染结构、类名和本地化 `aria-label`。
- **快捷键**：每次 keydown 读取注入的 `readSettings().shortcuts`（`Space` / `ArrowLeft` / `ArrowRight` 默认值），映射到 `runtime.togglePlayback()` / `runtime.seekBy(±skipInterval)`；重复键只阻止默认行为、不重复执行。
- **交互目标**：只有一份 `isInteractiveTarget`，取并集 `button, input, select, textarea, summary, a, [contenteditable='true'], [role='button']`；它同时用于聚焦、快捷键、拖拽/双击，控件优先于 surface。
- **其他 surface 行为**：pointer 聚焦、双击 media/floating header 最大化、`Escape` 退出浮动最大化、media 元素在 docked/floating 之间搬移、presenter/waiting 角色、presenter 切换与末视图卸载通知（`onPresenterActivated` / `onPresenterLost` / `onAllViewsUnmounted`）、拖拽与缩放都留在这里。
- **命令面**：view 通过 `PlayerViewMount.act` 发送 `enter-floating / dock-and-pause / toggle-maximized / set-queue-expanded`；不要新增第二套键盘命令入口。

`VideoPlayerRuntime` 明确不持有 DOM；它只负责播放、队列、持久化与跨 view 的 presenter 竞争。`VideoPlayerView` 只读取 interaction/runtime snapshot、渲染结构与控件、提供 refs。

## 影子跟读

`ShadowingWorkspaceSession` 是跟读与字幕域的唯一深 module（deep module），内部拥有 `VideoSubtitleJobs` 字幕任务与文档事务协调，同时拥有范围播放、休整计时、倒计时、录音、回听与失败保存队列，以及字幕选区、微调范围、修正草稿状态；字幕文档存在资料库，外部视频路径与任务检查点存在设备本地。`ObsidianShadowVaultStore`（`obsidian/shadowVaultStore.ts`）统一实现 `ShadowSubtitleStore` 与 `ShadowPracticeRecordsPort`，将每个 source ID 固定到第一次选定的资料库目录，并管理字幕文档历史/冲突保护以及难段与用户保留的录音；任务检查点收敛在设备本地的 `ObsidianShadowCheckpointStore`（`obsidian/localVideoPlayerStorage.ts`）。字幕冲突后通过 `reload-subtitles` / `confirm-cue-reload` 丢弃当前未保存草稿并重新读取资料库版本，不要让视图直接改 store。

`src/features/video-player/obsidian/videoShadowingDesktopAdapter.ts`（`VideoShadowingDesktopAdapter`）是桌面环境的宿主适配器：

- 拥有桌面状态持久化：`SHADOW_ENABLED_KEY` 启用列表与 `FFMPEG_PATH_KEY`；稳定视频源身份映射收敛在 `VideoPlayerRuntime` 与 `ObsidianVideoSourceIdentityStore`；
- 拥有桌面环境能力响应：接收来自 `PlayerViewInteraction` 的 presenter 窗口交接（`bindPresenterWindow`）、presenter 失去停练（`handlePresenterLost`）与最后一个视图卸载时的字幕草稿清理（`handleAllViewsUnmounted`），平滑维护 Electron `require` 探测与麦克风录音器单例；
- 文件选取与稳定身份分配收敛为运行时的单一原子意图（`pickAndAddSources` / `pickAndReplaceSource`），经由平台 `VideoFilePickerPort` 完成，视图只渲染快照；
- 装配 `ShadowingWorkspaceSession`（经 `subtitles` 注入 `sourceSignature` / `serviceSignature` 等 ports，避免宿主回绕），对外收敛为 `shadowingSession`、`bindPresenterWindow`、`handlePresenterLost`、`handleAllViewsUnmounted`、`getFfmpegPath`、`setFfmpegPath` 与 `dispose`。

`VideoPlayerRuntime.playRange` 只实现有界播放。`ShadowingWorkspaceSession` 发布视图所需的单一快照与 `act(action)` 意图，主视图与浮动视图共用同一实例。Presenter 交接时停止活动会话，关闭 view 不销毁插件生命周期的字幕任务。配置的跨功能借用只在 `src/features/index.ts`；`video-player` 不导入听说练习或翻译功能的内部模块。

字幕和跟读按当前视频单独启用，默认关闭；启用列表只保存在设备本地。关闭时隐藏主视图的字幕侧栏及浮动字幕控件，并取消当前跟读会话。队列是顶部紧凑栏，展开列表浮在内容上方，不改变视频宽度。

字幕任务的翻译签名和执行规则由翻译功能的 `TranslationExecution` 拥有，经组合 module 注入；
video-player 只传递已接受的签名。每条排队字幕在发请求前重新核对完整执行配置，配置变化后
保留已有译文并显示失败，重新选择配置后才继续补译。旧版不完整签名不能安全还原执行配置，
因此续跑会要求重新生成；已保存字幕不会删除。

转写由共享 AI 引擎注册表中的 `asr` 引擎执行（ADR-0016）：`videoPlayer.shadowTranscriptionEngineId`
保存所选引擎，空值表示默认 ASR 引擎，与听说练习使用同一份引擎列表与同一个
`MediaTranscriptionEngine`。组合 module 注入引擎能力；视频传递任务已接受的转写指纹，
由引擎完成匹配并返回固定配置后再发请求。视频不解释 provider 字段或 workspace 密钥优先级，
也不在指纹检查之后重新拼装当前设置。设置页只提供引擎下拉与“打开 AI 引擎设置”入口。

## Presentation 状态

### 视频字幕修正与跟读选区

`domain/shadowingWorkspaceSession.ts` 的 `ShadowingWorkspaceSession` 拥有字幕选区、微调范围、修正草稿、提交、冲突恢复以及跟读练习/录音/失败重试状态机。UI view 通过单一快照读取状态并经单一 `act(action)` 接缝发送语义动作。

- 草稿与选区按视频保存在 session 内部的 `sources` 映射中；切换视频后再切回仍可恢复。关闭或释放 session 时统一清理。
- 编辑时在 `ShadowingWorkspaceSession` 内部从 `VideoSubtitleJobs` 捕获目标；提交绑定原视频和字幕版本。仅成功保存才退出编辑，失败保留输入，忙碌时阻止重复提交和修改字段。
- `VideoSubtitleJobs` 作为 `ShadowingWorkspaceSession` 的内部模块拥有文档事务和持久化顺序：当前字幕变化或文档换代使旧编辑目标过期，其他字幕变化不使它过期。保存失败的修正不得进入共享文档或后续后台保存。
- 切换或关闭 view 不取消已接受的保存，晚到结果只影响原草稿；关闭后的失败由 Obsidian Notice 提示。冲突恢复须明确确认丢弃该条草稿，再经内部文档事务重新载入；不提供强制覆盖。
- 交互与集成测试通过真实 `ShadowingWorkspaceSession` 的 interface（配合内部真实 `VideoSubtitleJobs` 与内存存储 adapter）验证状态流转与生命周期；`subtitleEditing.test.ts` 与 `shadowSubtitles.test.ts` 作为内部接缝测试验证文档事务与分块合并算法。React UI 测试只验证快照展示与动作接线。

### 播放呈现

- 持久化值（`queueExpanded`、`floatingRect`）属于 runtime/store；interaction 的 snapshot 直接读 runtime 的当前值。
- interaction 只持有临时呈现：`presentation.kind`、`maximized` 与当前手势期间的 rect。拖拽/缩放期间不写 runtime，手势结束才 `setFloatingRect`；这样每帧不触发落盘。
- 浮动 rect 只在 `enter-floating` 时从 runtime 取初值；viewport resize 时重夹并在需要时持久化。
- 队列折叠通过 `set-queue-expanded` → `runtime.setQueueExpanded`；snapshot 由 runtime 变更驱动。

## 测试

- `ui/__tests__/playerViewInteraction.test.ts` 是 surface 行为的接口测试：focus 属性、快捷键、交互目标、重复键、Escape/双击、dock/floating、拖拽持久化、presenter 交接。
- `ui/__tests__/VideoPlayerView.test.tsx` 只断言结构与 intent/refs 接线，不再重复快捷键或焦点策略。
- runtime 的播放/持久化测试继续在 `domain/__tests__/videoPlayerRuntime.test.ts`；不要用 React hook mock 替代 surface 的 DOM fake。
