import { describe, expect, it, vi } from "vite-plus/test";
import { handleSetupKeyDown } from "../setupShortcuts";

// An owning-document tree is explicit: the shortcut must not use global DOM
// constructors or consult a different Obsidian window's active element/dialog.
class TestElement {
	readonly nodeType = 1;
	parentElement: TestElement | null = null;
	isContentEditable = false;
	control: string | null = null;
	isConnected = true;
	hidden = false;
	constructor(readonly ownerDocument: TestDocument) {}
	contains(node: unknown): boolean {
		for (let current = node as TestElement | null; current; current = current.parentElement) {
			if (current === this) return true;
		}
		return false;
	}
	closest(): TestElement | null {
		return this.hidden ? this : null;
	}
	matches(selector: string): boolean {
		return selector.split(", ").some((candidate) => candidate === this.control);
	}
}
class TestDocument {
	activeElement: TestElement | null = null;
	modal: TestElement | null = null;
	querySelector(): TestElement | null {
		return this.modal;
	}
}
function harness() {
	const doc = new TestDocument();
	const root = new TestElement(doc);
	doc.activeElement = root;
	const start = vi.fn();
	const onBack = vi.fn();
	function child(parent = root): TestElement {
		const node = new TestElement(doc);
		node.parentElement = parent;
		return node;
	}
	function key(
		properties: Partial<KeyboardEvent> = {},
		target: TestElement = root,
		disabled = false,
	): Event {
		const event = new Event("keydown", { cancelable: true });
		const path: TestElement[] = [];
		for (let current: TestElement | null = target; current; current = current.parentElement)
			path.push(current);
		Object.defineProperties(
			event,
			Object.fromEntries(
				Object.entries({
					key: "Enter",
					code: "Enter",
					repeat: false,
					isComposing: false,
					keyCode: 0,
					ctrlKey: false,
					metaKey: true,
					shiftKey: false,
					altKey: false,
					target,
					composedPath: () => path,
					...properties,
				}).map(([name, value]) => [name, { value }]),
			),
		);
		handleSetupKeyDown(
			event as KeyboardEvent,
			root as unknown as HTMLElement,
			start,
			disabled,
			onBack,
		);
		return event;
	}
	return { doc, root, start, onBack, child, key };
}

describe("setup shortcuts", () => {
	it("starts on Meta+Enter and Control+Enter from root, content, buttons, and inputs", () => {
		const h = harness();
		expect(h.key().defaultPrevented).toBe(true);
		const content = h.child();
		h.doc.activeElement = content;
		expect(h.key({ metaKey: false, ctrlKey: true }, content).defaultPrevented).toBe(true);

		for (const selector of ["button", "input"]) {
			const control = h.child();
			control.control = selector;
			h.doc.activeElement = control;
			expect(h.key({}, control).defaultPrevented).toBe(true);
		}
		expect(h.start).toHaveBeenCalledTimes(4);
	});

	it("returns back on Escape without modifiers", () => {
		const h = harness();
		const control = h.child();
		control.control = "button";
		h.doc.activeElement = control;
		expect(
			h.key({ key: "Escape", code: "Escape", metaKey: false }, control).defaultPrevented,
		).toBe(true);
		expect(h.onBack).toHaveBeenCalledOnce();
		expect(h.start).not.toHaveBeenCalled();
	});

	it.each([
		{ metaKey: false, ctrlKey: false },
		{ key: " ", code: "Space", metaKey: false, ctrlKey: false },
		{ altKey: true },
		{ shiftKey: true },
		{ isComposing: true },
		{ keyCode: 229 },
		{ defaultPrevented: true },
		{ key: "Escape", code: "Escape", metaKey: false, shiftKey: true },
		{ key: "Escape", code: "Escape", metaKey: true },
	])("ignores bare Enter/Space, modified, composing or consumed input %j", (properties) => {
		const h = harness();
		h.key(properties);
		expect(h.start).not.toHaveBeenCalled();
		expect(h.onBack).not.toHaveBeenCalled();
	});

	it("consumes repeated and disabled starts without dispatch", () => {
		const h = harness();
		expect(h.key({ repeat: true }).defaultPrevented).toBe(true);
		expect(h.key({}, h.root, true).defaultPrevented).toBe(true);
		expect(h.start).not.toHaveBeenCalled();
	});

	it("pauses for dialogs in the owning document", () => {
		const h = harness();
		h.doc.modal = h.child();
		expect(h.key().defaultPrevented).toBe(false);
		expect(h.key({ key: "Escape", code: "Escape", metaKey: false }).defaultPrevented).toBe(
			false,
		);
		expect(h.start).not.toHaveBeenCalled();
		expect(h.onBack).not.toHaveBeenCalled();
		h.doc.modal = null;
		h.key();
		expect(h.start).toHaveBeenCalledOnce();
	});

	it("ignores a detached, hidden or unfocused setup", () => {
		const h = harness();
		h.root.isConnected = false;
		h.key();
		h.root.isConnected = true;
		h.root.hidden = true;
		h.key();
		h.root.hidden = false;
		h.doc.activeElement = new TestElement(h.doc);
		h.key();
		expect(h.start).not.toHaveBeenCalled();
		expect(h.onBack).not.toHaveBeenCalled();
	});

	it("does not let another document's focus trigger shortcuts", () => {
		const first = harness();
		const second = harness();
		first.doc.activeElement = second.root;
		first.key();
		expect(first.start).not.toHaveBeenCalled();
		second.key();
		expect(second.start).toHaveBeenCalledOnce();
	});
});
