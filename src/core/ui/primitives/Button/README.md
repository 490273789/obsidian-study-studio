# Button

`Button`（兼容别名 `FlashcardButton`）将 5 级视觉层级（`variant`）、强调度（`emphasis`）、尺寸（`size`）和几何形状（`iconOnly`、`fullWidth`、`preset`）正交组合。

| variant     | 视觉                     | 使用场景                                        |
| ----------- | ------------------------ | ----------------------------------------------- |
| `primary`   | 主强调色实心填充、深墨字 | 开始学习、确认保存等主操作                      |
| `secondary` | 强调色轻染、清晰描边     | 刷题、与主操作并列的次级入口                    |
| `neutral`   | 卡片底面、清晰中性边框   | 工具、取消、弹窗辅助动作（默认值）              |
| `ghost`     | 透明底，悬停出现表面     | 工具栏、纯图标控制（`iconOnly` 默认值）         |
| `danger`    | 危险色淡底及描边         | 行内删除、清空；弹窗确认可用 `emphasis="solid"` |

```tsx
<Button variant="primary" trailingIcon={ArrowRight} onClick={handleStart}>开始学习</Button>
<Button variant="secondary" icon={Target} pressed={isActive} onClick={toggle}>刷题</Button>
<Button iconOnly icon={Keyboard} onClick={openSpelling} aria-label="拼写" title="拼写" />
<Button variant="danger" emphasis="solid" onClick={confirmDelete}>确认删除</Button>
<Button variant="primary" loading={isSaving} onClick={save}>保存中</Button>
```

## 尺寸与触控

- 提供 `sm`、`md`（默认）与 `lg` 三档，对应 `--fc-control-sm/md/lg`；默认图标随尺寸缩放为 `14px / 16px / 18px`，可通过 `iconSize` 覆盖。
- 内置 `@media (pointer: coarse)` 触控保底：粗指针下所有按钮最小热区不低于 `--fc-touch-target`（`40px`），纯图标按钮同步扩展宽高；无悬停能力设备（`@media (hover: none)`）下的文字 `ghost` 按钮自动附带浅底与柔框以表明可点击性。
- 快捷键槽（`shortcut`）以 `--fc-font-data` 渲染并在粗指针设备自动隐藏。

## 无障碍与状态

- 默认 `type="button"`；表单提交需显式传 `type="submit"`。
- 纯图标按钮（`iconOnly` / `preset="icon"` / `preset="prev"`）应始终提供 `aria-label`。
- 切换按钮优先使用 `pressed`（自动同步 `aria-pressed` 与视觉激活态），展开触发器传 `aria-expanded`。
- `loading` 自动设置 `aria-busy="true"`、阻断点击、展示旋转指示器，并在 `prefers-reduced-motion` 下保持静态可见等待态。

## 令牌化覆写

业务视图如需定制局部配色或状态反馈，只需在按钮选择器上覆盖 `--fc-button-*` 变量（无需 `!important`）：

- 常规态：`--fc-button-bg`、`--fc-button-border`、`--fc-button-text`
- 悬停/按压态：`--fc-button-bg-hover`、`--fc-button-border-hover`、`--fc-button-text-hover`、`--fc-button-bg-press`
- 激活态：`--fc-button-bg-active`、`--fc-button-bg-active-hover`、`--fc-button-border-active`、`--fc-button-border-active-hover`、`--fc-button-text-active`
- 焦点环与尺寸：`--fc-button-focus-ring`、`--fc-button-height`、`--fc-button-icon-size`
