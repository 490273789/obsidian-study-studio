import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
	DndContext,
	DragOverlay,
	PointerSensor,
	pointerWithin,
	useDraggable,
	useDroppable,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	ArrowDown,
	ArrowUp,
	ChevronDown,
	ChevronRight,
	FolderInput,
	GripVertical,
	Trash2,
	X,
} from "lucide-react";
import {
	validGroupName,
	type SettingsActionRef,
	type SettingsEditableListSnapshot,
	type SettingsListGroupsSnapshot,
} from "../settings/presentation";
import { cls } from "../shared/classNames";

interface EditorProps {
	control: SettingsEditableListSnapshot;
	groups: SettingsListGroupsSnapshot;
	dispatch: (action: SettingsActionRef<unknown>, value?: unknown) => Promise<boolean>;
}

export function mountGroupedList(container: HTMLElement, props: EditorProps): () => void {
	const root = createRoot(container);
	flushSync(() => root.render(<GroupedList {...props} />));
	return () => root.unmount();
}

type Drag = { kind: "group" | "item"; index: number };

function GroupedList(props: EditorProps) {
	const { control, groups, dispatch } = props;
	const { labels, names } = groups;
	const [drag, setDrag] = useState<Drag | null>(null);
	const [name, setName] = useState("");
	const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
	const invalid = !validGroupName(groups, name);
	const members = new Map([...names, ""].map((key) => [key, [] as number[]]));
	groups.assignments.forEach((key, index) => members.get(key)?.push(index));
	return (
		<>
			<form
				className="fc-group-line"
				onSubmit={(event) => {
					event.preventDefault();
					if (!invalid) void dispatch(groups.add, name);
				}}
			>
				<input
					type="text"
					placeholder={labels.name}
					aria-label={labels.name}
					value={name}
					onChange={(event) => setName(event.target.value)}
					disabled={control.disabled}
				/>
				<button
					className="flashcard-btn flashcard-btn-secondary flashcard-btn-sm"
					type="submit"
					disabled={invalid || control.disabled}
				>
					{labels.add}
				</button>
			</form>
			{name && invalid && <span role="alert">{labels.invalid}</span>}
			<DndContext
				sensors={sensors}
				collisionDetection={pointerWithin}
				onDragStart={({ active }) => setDrag(active.data.current as Drag)}
				onDragCancel={() => setDrag(null)}
				onDragEnd={({ over }) => {
					setDrag(null);
					if (!drag || !over) return;
					const target = Number(over.id);
					if (drag.kind === "group") {
						if (target !== drag.index && target < names.length)
							void dispatch(groups.move, { fromIndex: drag.index, toIndex: target });
					} else {
						const value = names[target] ?? "";
						if (value !== groups.assignments[drag.index])
							void dispatch(groups.assign, { index: drag.index, value });
					}
				}}
			>
				{[...members].map(([key, indices], index) => (
					<ListGroup key={key} {...props} index={index} indices={indices} drag={drag} />
				))}
				<DragOverlay dropAnimation={null}>
					{drag && (
						<div className="fc-group-preview">
							{drag.kind === "group" ? names[drag.index] : control.values[drag.index]}
						</div>
					)}
				</DragOverlay>
			</DndContext>
			<button
				type="button"
				className="flashcard-btn flashcard-btn-secondary flashcard-btn-sm fc-btn-add"
				disabled={control.disabled}
				onClick={() => void dispatch(control.addAction)}
			>
				{control.addLabel}
			</button>
		</>
	);
}

function Grip({ binding, title }: { binding: ReturnType<typeof useDraggable>; title: string }) {
	return (
		<span
			className="fc-group-grip"
			aria-hidden="true"
			title={title}
			ref={binding.setActivatorNodeRef}
			{...binding.listeners}
		>
			<GripVertical size={16} />
		</span>
	);
}

function ListGroup({
	index,
	indices,
	drag,
	...props
}: EditorProps & { index: number; indices: number[]; drag: Drag | null }) {
	const { groups, control, dispatch } = props;
	const { names, labels } = groups;
	const name = names[index];
	const [draft, setDraft] = useState(name ?? "");
	const [confirming, setConfirming] = useState(false);
	const collapsed = names.length > 0 && groups.collapsed.includes(name ?? "");
	const toggle = (
		<button
			type="button"
			className="fc-group-toggle"
			aria-expanded={!collapsed}
			aria-label={(name ?? labels.ungrouped) + " " + indices.length}
			data-settings-focus={"toggle/" + (name ?? "")}
			disabled={control.disabled}
			onClick={() => void dispatch(groups.toggle, name ?? "")}
		>
			{indices.length}
			{collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
		</button>
	);
	const invalid = name && !validGroupName(groups, draft, index);
	const drop = useDroppable({
		id: index,
		disabled: control.disabled || (!name && drag?.kind === "group"),
	});
	const binding = useDraggable({
		id: "group-" + index,
		data: { kind: "group", index },
		disabled: control.disabled || !name || names.length < 2,
	});
	const highlight =
		drop.isOver &&
		(drag?.kind === "item"
			? groups.assignments[drag.index] !== (name ?? "")
			: drag && drag.index !== index);
	const target =
		highlight && drag?.kind === "group" ? (drag.index < index ? "after" : "before") : undefined;
	return (
		<section
			ref={drop.setNodeRef}
			className={cls("fc-list-group", highlight && "is-target")}
			data-drop={target}
		>
			{names.length > 0 && (
				<div ref={binding.setNodeRef} className="fc-group-line fc-group-head">
					{name ? (
						<>
							{names.length > 1 && <Grip binding={binding} title={labels.drag} />}
							<input
								type="text"
								aria-label={labels.name}
								value={draft}
								disabled={control.disabled}
								data-settings-focus={"group-" + name}
								onChange={(event) => setDraft(event.target.value)}
								onKeyDown={(event) => {
									if (event.nativeEvent.isComposing) return;
									if (event.key === "Enter") event.currentTarget.blur();
									if (event.key === "Escape") {
										event.stopPropagation();
										setDraft(name);
									}
								}}
								onBlur={() => {
									if (!invalid && draft.trim() !== name)
										void dispatch(groups.rename, { index, value: draft });
								}}
							/>
							{toggle}
							{names.length > 1 &&
								[-1, 1].map((step) => {
									const label = step < 0 ? labels.up : labels.down;
									const toIndex = index + step;
									return (
										<button
											key={step}
											type="button"
											title={label}
											aria-label={label + " " + name}
											data-settings-focus={step + "/" + name}
											disabled={control.disabled || !names[toIndex]}
											onClick={() =>
												void dispatch(groups.move, {
													fromIndex: index,
													toIndex,
												})
											}
										>
											{step < 0 ? (
												<ArrowUp size={15} />
											) : (
												<ArrowDown size={15} />
											)}
										</button>
									);
								})}
							<button
								type="button"
								title={labels.remove}
								aria-label={labels.remove + " " + name}
								disabled={control.disabled}
								onClick={() =>
									indices.length
										? setConfirming(!confirming)
										: void dispatch(groups.remove, index)
								}
							>
								<Trash2 size={15} />
							</button>
						</>
					) : (
						<>
							<strong>{labels.ungrouped}</strong>
							{toggle}
						</>
					)}
				</div>
			)}
			{invalid && <span role="alert">{labels.invalid}</span>}
			{confirming && (
				<div className="fc-group-confirm">
					<span>{labels.remove}</span>
					<button type="button" onClick={() => setConfirming(false)}>
						{labels.cancel}
					</button>
					<button
						type="button"
						disabled={control.disabled}
						onClick={() => void dispatch(groups.remove, index)}
					>
						{labels.confirm}
					</button>
				</div>
			)}
			{!collapsed && indices.map((item) => <ListItem key={item} {...props} index={item} />)}
			{!collapsed && !indices.length && names.length > 0 && (
				<div className="fc-group-empty">{labels.empty}</div>
			)}
		</section>
	);
}

function ListItem({ groups, control, dispatch, index }: EditorProps & { index: number }) {
	const value = control.values[index]!;
	const disabled = control.disabled || !value.trim();
	const binding = useDraggable({ id: "item-" + index, data: { kind: "item", index }, disabled });
	const grouped = groups.names.length > 0;
	return (
		<div ref={binding.setNodeRef} className="fc-group-line fc-group-item">
			{grouped && <Grip binding={binding} title={groups.labels.assign} />}
			<input
				type="text"
				defaultValue={value}
				aria-label={control.placeholder + " " + (index + 1)}
				data-settings-focus={"item-" + index}
				placeholder={control.placeholder}
				disabled={control.disabled}
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing) return;
					if (event.key === "Enter") event.currentTarget.blur();
					if (event.key === "Escape") {
						event.stopPropagation();
						event.currentTarget.value = value;
					}
				}}
				onBlur={(event) => {
					if (value !== event.target.value)
						void dispatch(control.changeAction, { index, value: event.target.value });
				}}
			/>
			{grouped && (
				<label className="fc-group-select" title={groups.labels.assign}>
					<FolderInput size={16} aria-hidden="true" />
					<select
						aria-label={groups.labels.assign + " " + value}
						value={groups.assignments[index]}
						data-settings-focus={"assign-" + index}
						disabled={disabled}
						onChange={(event) =>
							void dispatch(groups.assign, { index, value: event.target.value })
						}
					>
						{groups.names.map((name) => (
							<option key={name} value={name}>
								{name}
							</option>
						))}
						<option value="">{groups.labels.ungrouped}</option>
					</select>
				</label>
			)}
			{control.values.length > 1 && (
				<button
					type="button"
					title={control.removeAriaLabel}
					aria-label={control.removeAriaLabel + " " + value}
					disabled={control.disabled}
					onClick={() => void dispatch(control.removeAction, index)}
				>
					<X size={16} />
				</button>
			)}
		</div>
	);
}
