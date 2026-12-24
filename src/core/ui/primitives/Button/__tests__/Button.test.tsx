import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ArrowRight, Keyboard, X } from "lucide-react";
import { describe, expect, it } from "vite-plus/test";
import { Button, FlashcardButton, type ButtonVariant } from "../Button";

describe("shared button contract", () => {
	it("keeps Button and FlashcardButton referentially identical with ref forwarding", () => {
		expect(Button).toBe(FlashcardButton);
		const ref = React.createRef<HTMLButtonElement>();
		const element = <Button ref={ref}>保存</Button>;
		expect(element.type).toBe(Button);
	});

	it("keeps utility buttons neutral and icon controls quiet by default", () => {
		const utility = renderToStaticMarkup(<Button>取消</Button>);
		const iconByPreset = renderToStaticMarkup(
			<Button preset="icon" icon={Keyboard} aria-label="拼写" />,
		);
		const iconByProp = renderToStaticMarkup(<Button iconOnly icon={X} aria-label="关闭" />);
		expect(utility).toContain("flashcard-btn-neutral");
		expect(utility).toContain('type="button"');
		expect(iconByPreset).toContain("flashcard-btn-ghost");
		expect(iconByPreset).toContain("flashcard-btn-icon");
		expect(iconByPreset).toContain('aria-label="拼写"');
		expect(iconByPreset).toContain('aria-hidden="true"');
		expect(iconByProp).toContain("flashcard-btn-ghost");
		expect(iconByProp).toContain("flashcard-btn-icon");
		expect(iconByProp).toContain('aria-label="关闭"');
	});

	it("allows all five hierarchy levels to compose with sized icon controls and solid emphasis", () => {
		const variants: ButtonVariant[] = ["primary", "secondary", "neutral", "ghost", "danger"];
		for (const variant of variants) {
			const markup = renderToStaticMarkup(
				<Button variant={variant} iconOnly size="lg" icon={Keyboard} aria-label="拼写" />,
			);
			expect(markup).toContain(`flashcard-btn-${variant}`);
			expect(markup).toContain("flashcard-btn-icon");
			expect(markup).toContain("flashcard-btn-lg");
		}
		const solidDanger = renderToStaticMarkup(
			<Button variant="danger" emphasis="solid">
				确认删除
			</Button>,
		);
		expect(solidDanger).toContain("flashcard-btn-danger");
		expect(solidDanger).toContain("flashcard-btn-solid");
	});

	it("scales icon sizes by control size without inline svg styles and forwards explicit iconSize", () => {
		const sm = renderToStaticMarkup(
			<Button size="sm" icon={Keyboard}>
				小号
			</Button>,
		);
		const lg = renderToStaticMarkup(
			<Button size="lg" icon={Keyboard}>
				大号
			</Button>,
		);
		const custom = renderToStaticMarkup(
			<Button icon={Keyboard} iconSize={20}>
				自定义
			</Button>,
		);
		expect(sm).toContain('width="14"');
		expect(sm).toContain('height="14"');
		expect(sm).not.toContain("<svg[^>]*style=");
		expect(lg).toContain('width="18"');
		expect(lg).toContain('height="18"');
		expect(custom).toContain("--fc-button-icon-size:20px");
	});

	it("supports fullWidth, trailingIcon, shortcut slot, loading busy lock, and pressed state", () => {
		const cta = renderToStaticMarkup(
			<Button variant="primary" fullWidth shortcut="Enter" trailingIcon={ArrowRight}>
				继续学习
			</Button>,
		);
		expect(cta).toContain("flashcard-btn-full");
		expect(cta).toContain('class="flashcard-shortcut" aria-hidden="true">Enter</span>');
		expect(cta.indexOf("继续学习")).toBeLessThan(cta.indexOf("flashcard-shortcut"));
		expect(cta.indexOf("flashcard-shortcut")).toBeLessThan(cta.lastIndexOf("<svg"));

		const busy = renderToStaticMarkup(
			<Button variant="primary" loading icon={Keyboard}>
				保存中
			</Button>,
		);
		expect(busy).toContain("is-loading");
		expect(busy).toContain('aria-busy="true"');
		expect(busy).toContain('aria-disabled="true"');
		expect(busy).not.toContain('disabled=""');
		expect(busy).toContain("flashcard-btn-spinner");

		const busyTrailing = renderToStaticMarkup(
			<Button variant="primary" loading trailingIcon={ArrowRight}>
				进入
			</Button>,
		);
		expect(busyTrailing.match(/flashcard-btn-spinner/g)).toHaveLength(1);
		expect(busyTrailing.match(/<svg/g)).toHaveLength(1);
		expect(busyTrailing.indexOf("进入")).toBeLessThan(busyTrailing.indexOf("<svg"));

		const busyAndDisabled = renderToStaticMarkup(
			<Button variant="primary" loading disabled icon={Keyboard}>
				保存中
			</Button>,
		);
		expect(busyAndDisabled).toContain('disabled=""');
		expect(busyAndDisabled).not.toContain('aria-disabled="true"');

		let clicked = 0;
		let prevented = false;
		const renderForwardRef = (
			Button as unknown as {
				render: (
					props: React.ComponentProps<typeof Button>,
					ref: null,
				) => React.ReactElement<{
					onClick?: (event: { preventDefault: () => void }) => void;
				}>;
			}
		).render;
		const busyNode = renderForwardRef(
			{
				variant: "primary",
				loading: true,
				onClick: () => {
					clicked += 1;
				},
				children: "提交",
			},
			null,
		);
		busyNode.props.onClick?.({
			preventDefault: () => {
				prevented = true;
			},
		});
		expect(prevented).toBe(true);
		expect(clicked).toBe(0);

		const idleNode = renderForwardRef(
			{
				variant: "primary",
				loading: false,
				onClick: () => {
					clicked += 1;
				},
				children: "提交",
			},
			null,
		);
		idleNode.props.onClick?.({ preventDefault: () => {} });
		expect(clicked).toBe(1);

		const toggleOn = renderToStaticMarkup(
			<Button variant="secondary" pressed>
				已开启
			</Button>,
		);
		const toggleOff = renderToStaticMarkup(
			<Button variant="secondary" pressed={false}>
				未开启
			</Button>,
		);
		expect(toggleOn).toContain('aria-pressed="true"');
		expect(toggleOn).toContain("active");
		expect(toggleOff).toContain('aria-pressed="false"');
		expect(toggleOff).not.toContain("active");
	});

	it("preserves native disabled, submit, and explicit aria-pressed overrides", () => {
		const markup = renderToStaticMarkup(
			<Button variant="neutral" type="submit" disabled active aria-pressed="true">
				保存
			</Button>,
		);
		expect(markup).toContain('type="submit"');
		expect(markup).toContain('disabled=""');
		expect(markup).toContain('aria-pressed="true"');
		expect(markup).toContain("active");
	});
});
