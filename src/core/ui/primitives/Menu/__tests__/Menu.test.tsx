import { renderToStaticMarkup } from "react-dom/server";
import { FileDown, Pencil, Trash2 } from "lucide-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { FlashcardMenu, Menu, type MenuItem } from "../Menu";

describe("Menu primitive contract", () => {
	it("keeps Menu and FlashcardMenu referentially identical", () => {
		expect(Menu).toBe(FlashcardMenu);
	});

	it("renders accessible trigger metadata, size, label, and open-state title", () => {
		const closed = renderToStaticMarkup(
			<Menu
				items={[]}
				triggerTitle="展开题目操作"
				triggerCloseTitle="收起题目操作"
				ariaLabel="题目操作"
				triggerSize="sm"
				triggerLabel="操作"
			/>,
		);
		expect(closed).toContain("flashcard-btn-sm");
		expect(closed).toContain("flashcard-btn-ghost");
		expect(closed).toContain('aria-haspopup="menu"');
		expect(closed).toContain('aria-expanded="false"');
		expect(closed).toContain('title="展开题目操作"');
		expect(closed).not.toContain("aria-label=");
		expect(closed).toContain("操作");

		const matchingLabel = renderToStaticMarkup(
			<Menu
				items={[]}
				triggerTitle="学习工作台"
				ariaLabel="学习工作台"
				triggerLabel="学习工作台"
			/>,
		);
		expect(matchingLabel).not.toContain("aria-label=");
		expect(matchingLabel).not.toContain("title=");

		const open = renderToStaticMarkup(
			<Menu
				items={[]}
				open={true}
				triggerTitle="展开题目操作"
				triggerCloseTitle="收起题目操作"
				ariaLabel="题目操作"
			/>,
		);
		expect(open).toContain('aria-expanded="true"');
		expect(open).toContain('aria-controls="');
		expect(open).toContain('title="收起题目操作"');
		expect(open).toContain('aria-label="收起题目操作"');
	});

	it("renders separators, loading busy state, danger items, and shortcuts cleanly", () => {
		const items: MenuItem[] = [
			{
				key: "edit",
				label: "编辑当前题",
				icon: Pencil,
				shortcut: "E",
				separatorBefore: true,
				onSelect: vi.fn(),
			},
			{
				key: "export",
				label: "导出为 PDF",
				icon: FileDown,
				meta: "12 题",
				loading: true,
				onSelect: vi.fn(),
			},
			{
				key: "delete",
				label: "删除当前题",
				icon: Trash2,
				danger: true,
				separatorBefore: true,
				onSelect: vi.fn(),
			},
		];

		const html = renderToStaticMarkup(
			<Menu
				items={items}
				open={true}
				presentation="dropdown"
				triggerTitle="展开题目操作"
				ariaLabel="题目操作"
			/>,
		);

		expect(html).toContain('role="menu"');
		expect(html).toContain('aria-label="题目操作"');
		expect(html).toContain('class="flashcard-menu-meta">12 题</span>');
		expect(html).not.toContain('class="flashcard-menu-meta" aria-hidden');
		expect(html).toContain('class="flashcard-menu-shortcut" aria-hidden="true">E</span>');
		expect(html).toContain('aria-busy="true"');
		expect(html).toContain("is-loading");
		expect(html).toContain("flashcard-menu-spinner");
		expect(html).toContain("is-danger");
		// Leading separator on index 0 is suppressed; only the separator before delete renders.
		expect(html.match(/class="flashcard-menu-separator"/g)).toHaveLength(1);
	});

	it("supports inline presentation class composition", () => {
		const html = renderToStaticMarkup(
			<Menu
				items={[
					{ key: "a", label: "列表", onSelect: vi.fn() },
					{ key: "b", label: "设置", onSelect: vi.fn() },
				]}
				open={true}
				presentation="inline"
				triggerTitle="收起操作"
				ariaLabel="卡组操作"
			/>,
		);
		expect(html).toContain("flashcard-menu-root is-end is-inline");
	});
});
