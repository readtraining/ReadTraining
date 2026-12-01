"use client";

import React, { useId, useRef } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

// Rows moved by a drag handle (dnd-kit), for the course editor's lists: the syllabus units, the learning outcomes (LineList) and
// the course's FAQs. The handle sits where the up and down arrows were. A pointer drags it; the keyboard moves it too (Space or
// Enter picks the row up, the arrows move it, Space or Enter drops it, Escape puts it back), and each step is read out.

export { arrayMove };

/** Keys for rows that have no id of their own (units, FAQs): the same object keeps its key, so a moved row stays itself. */
let seq = 0;
export function useRowKeys() {
  const keys = useRef(new WeakMap());
  return (row) => {
    if (row === null || typeof row !== "object") return String(row);
    if (!keys.current.has(row)) keys.current.set(row, `row${++seq}`);
    return keys.current.get(row);
  };
}

const vertical = ({ transform }) => ({ ...transform, x: 0 });
const INSTRUCTIONS = "To move it, press Space or Enter, then the up and down arrows. Press Space or Enter again to drop it, or Escape to put it back.";

/** The list: `ids` in order, `onMove(from, to)`, `nameOf(id)` for what is read out. */
export function SortableList({ ids, onMove, nameOf, children }) {
  // a stable id, so the screen-reader text dnd-kit adds has the same id on the server and in the browser (no hydration mismatch)
  const id = useId();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const name = (id) => nameOf?.(id) || "The item";
  const at = (id) => `position ${ids.indexOf(id) + 1} of ${ids.length}`;
  const announcements = {
    onDragStart: ({ active }) => `Picked up ${name(active.id)}, ${at(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `${name(active.id)} is now at ${at(over.id)}.` : ""),
    onDragEnd: ({ active, over }) => (over ? `${name(active.id)} dropped at ${at(over.id)}.` : `${name(active.id)} dropped.`),
    onDragCancel: ({ active }) => `Move cancelled. ${name(active.id)} is back where it was.`,
  };
  const end = ({ active, over }) => {
    if (over && active.id !== over.id) onMove(ids.indexOf(active.id), ids.indexOf(over.id));
  };
  return (
    <DndContext id={id} sensors={sensors} collisionDetection={closestCenter} modifiers={[vertical]} onDragEnd={end} accessibility={{ announcements, screenReaderInstructions: { draggable: INSTRUCTIONS } }}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
    </DndContext>
  );
}

/** One row: `ref` and `style` go on the row, `isDragging` marks it, and `handle(name)` is its drag handle (a real button). */
export function useSortRow(id) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = { transform: CSS.Translate.toString(transform), transition, position: isDragging ? "relative" : undefined, zIndex: isDragging ? 3 : undefined };
  const handle = (name, className = "rt-pws-ce__iconbtn rt-pws-drag") => (
    <button type="button" ref={setActivatorNodeRef} className={className} {...attributes} {...listeners} aria-label={`Move: ${name}`} title="Drag to move">
      <Grip />
    </button>
  );
  return { ref: setNodeRef, style, isDragging, handle };
}

const Grip = () => (
  <svg viewBox="0 0 12 18" width="10" height="16" aria-hidden="true" focusable="false">
    {[3, 9, 15].map((y) => [3, 9].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.5" fill="currentColor" />))}
  </svg>
);
