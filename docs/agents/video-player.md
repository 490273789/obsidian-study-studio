# 本地视频播放器指南

读这个指南再改本地视频的播放控件、快捷键、播放焦点、浮动窗口、拖拽/缩放、队列或持久化。

## Surface ownership

`src/features/video-player/ui/playerViewInteraction.ts` 的 `PlayerViewInteraction` 是 player surface 的唯一交互 owner：

- 通过 `PlayerViewRefs.focusSurface` 取得焦点容器并挂载 `role="application"`、`tabIndex=0` 与 `keydown`/`pointerdown`；view 只渲染结构、类名与本地化 `aria-label`。
- 快捷键从注入的 `readSettings().shortcuts` 读取，映射到 `runtime.togglePlayback()` / `runtime.seekBy(±skipInterval)`；重复键仅阻止默认行为而不重复执行。
- 交互目标判定收敛为唯一一份 `isInteractiveTarget`（`button, input, select, textarea, summary, a, [contenteditable='true'], [role='button']`），同时约束聚焦、快捷键与拖拽/双击，控件优先于 surface。
- pointer 聚焦、双击最大化、`Escape` 退出浮动最大化、media 在 docked/floating 间搬移、presenter 切换与末视图卸载通知、拖拽与缩放均由本模块处理；view 通过 `PlayerViewMount.act` 派发呈现动作，不新增第二套键盘入口。
- `VideoPlayerRuntime` 不持有 DOM，仅负责播放、队列、持久化与跨 view 的 presenter 竞争。

## 影子跟读与字幕任务

- `domain/shadowingWorkspaceSession.ts` 的 `ShadowingWorkspaceSession` 是跟读与字幕域的唯一深模块，内部通过私有 `domain/shadowSubtitles.ts`（`ShadowSubtitles`）统一拥有字幕文档事务、字幕任务与字幕修正草稿，结合范围播放、计时/倒计时、录音/回听/失败保存队列及字幕选区。主视图与浮动视图共享同一实例。
- 存储分离：字幕文档、难段与用户保留录音由 `ObsidianShadowVaultStore`（`obsidian/shadowVaultStore.ts`）存放在首次选定的资料库目录；启用列表、ffmpeg 路径、外部视频路径与任务检查点（`ObsidianShadowCheckpointStore`）保存在设备本地。`VideoPlayerRuntime` 与 `ObsidianVideoSourceIdentityStore` 负责稳定视频源身份映射。
- `src/features/video-player/obsidian/videoShadowingDesktopAdapter.ts` 负责桌面环境持久化、presenter 窗口交接/停练与末视图清理、Electron `require` 探测、麦克风录音器单例，以及经 `VideoFilePickerPort` 完成的原子选片与身份分配（`pickAndAddSources` / `pickAndReplaceSource`），并对外收敛 `shadowingSession` 等单一接缝。
- `VideoPlayerRuntime.playRange` 只实现有界播放。字幕与跟读按视频单独启用且默认关闭；关闭时隐藏字幕控件并取消当前跟读会话。Presenter 交接停止活动跟读，但关闭 view 不销毁插件生命周期的字幕任务。跨功能能力仅经 `src/features/index.ts` 注入，禁止导入听说练习或翻译内部模块。
- 字幕翻译签名与执行规则由 `TranslationExecution` 拥有；每条排队字幕发请求前须核对完整执行配置，配置变化后保留已有译文并报错，不完整旧签名需重新生成而不删除已保存字幕。
- 字幕转写复用共享 AI 注册表中的 `asr` 引擎（`videoPlayer.shadowTranscriptionEngineId`，空值表示默认）与 `MediaTranscriptionEngine`；视频只传递已接受的转写指纹，不自行解释 provider/密钥或绕过指纹检查拼装当前设置。

## 字幕修正与播放呈现

- 修正草稿与选区按视频保存在 `ShadowingWorkspaceSession` 内部（由 `ShadowSubtitles` 统一管理），切换视频可恢复，关闭/释放 session 统一清理。编辑在 `ShadowSubtitles` 内直接核对字幕版本，仅保存成功才退出编辑，忙碌时阻止重复提交与字段修改。
- 当前字幕或文档换代使旧编辑目标过期，其他字幕变化不使其过期；保存失败的修正不得进入共享文档或后续后台保存。切换/关闭 view 不取消已接受的保存，关闭后失败通过 Notice 提示；冲突恢复须明确确认丢弃草稿并重载，不提供强制覆盖。
- `queueExpanded` 与 `floatingRect` 的持久值属于 runtime/store；`PlayerViewInteraction` 仅持有 `presentation.kind`、`maximized` 与手势期临时 rect，拖拽/缩放结束时才写入 `setFloatingRect`（避免每帧落盘），viewport resize 时重夹并按需持久化。

## 测试

- `ui/__tests__/playerViewInteraction.test.ts` 验证 surface 焦点、快捷键、交互目标、dock/floating、拖拽持久化与 presenter 交接；`VideoPlayerView.test.tsx` 只断言结构与 intent/refs 接线，不用 React hook mock 替代 DOM fake。
- 通过真实 `ShadowingWorkspaceSession` 接口配合内存存储验证状态流转、字幕任务与修正冲突（`shadowingWorkspaceSession.test.ts` 与 `shadowingWorkspaceSubtitles.test.ts`），辅以 `videoPlayerRuntime.test.ts` 内部接缝测试。
