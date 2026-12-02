"use client";

import React, { createContext, useContext, useRef, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Req } from "./settingsForm";

// The parts of a shared page's optional section pop-ups (CourseGuideEditor.jsx SectionSheet): a field's label row (Optional or *,
// and its counter on the right), rows reordered by a drag handle (dnd-kit: pointer, or the keyboard: Space or Enter picks a row
// up, the arrows move it, Space or Enter drops it, Escape puts it back), a comparison cell that is Yes, No or a few words, a list
// of items and a tag input.

export { arrayMove };

// where dnd-kit's spoken messages go: inside the pop-up (a screen reader ignores what is outside a modal dialog)
export const LiveRegion = createContext(null);

const vertical = ({ transform }) => ({ ...transform, x: 0 });
const INSTRUCTIONS = "To move it, press Space or Enter, then the up and down arrows. Press Space or Enter again to drop it, or Escape to put it back.";

/**
 * Rows that move by their handles. `ids`: each row's key, in order; `onMove(from, to)`; `nameOf(id)`: what a row is called,
 * for the messages a screen reader reads out.
 */
export function Sortable({ ids, onMove, nameOf, children }) {
  const container = useContext(LiveRegion);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const name = (id) => nameOf?.(id) || "The row";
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
    <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[vertical]} onDragEnd={end}
      accessibility={{ announcements, container: container || undefined, screenReaderInstructions: { draggable: INSTRUCTIONS } }}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
    </DndContext>
  );
}

/** One row of a Sortable: `ref` and `style` go on the row, `handle(name)` is its drag handle (a real button). */
export function useSortRow(id) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = { transform: CSS.Translate.toString(transform), transition, position: isDragging ? "relative" : undefined, zIndex: isDragging ? 3 : undefined };
  const handle = (name) => (
    <button type="button" ref={setActivatorNodeRef} className="rt-pws-gx__handle" {...attributes} {...listeners} aria-label={`Move ${name}`} title="Drag to move"
      // while a row is moving, Escape puts it back and must not close the pop-up too (Sheet's focus trap skips a handled Escape)
      onKeyDown={(e) => { if (isDragging && e.key === "Escape") e.preventDefault(); listeners?.onKeyDown?.(e); }}>
      <Grip />
    </button>
  );
  return { ref: setNodeRef, style, isDragging, handle };
}

const Grip = () => (
  <svg width="12" height="18" viewBox="0 0 12 18" aria-hidden="true" focusable="false">
    {[3, 9, 15].map((y) => [3, 9].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="currentColor" />))}
  </svg>
);

/** A field with its label row: the label, then "Optional" (or the red * when `required`), and `count` on the right. */
export function GField({ id, label, required, count, hint, error, className = "", children }) {
  return (
    <div className={`rt-field rt-pws-gx__field${className ? ` ${className}` : ""}`}>
      <div className="rt-pws-gx__labelrow">
        <label htmlFor={id}>{label}{required ? <Req /> : <span className="rt-pws-gx__opt">Optional</span>}</label>
        {count != null && <span className="rt-pws-gx__count" aria-hidden="true">{count}</span>}
      </div>
      {hint && <p className="rt-field__hint" id={`${id}-h`}>{hint}</p>}
      {error && <p className="rt-q__err" id={`${id}-e`}><span className="rt-sr">Error: </span>{error}</p>}
      {children}
    </div>
  );
}

// a plus (the icon font has none) and a padlock, drawn in the text colour
export const Plus = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
);
export const Lock = () => (
  <svg width="12" height="14" viewBox="0 0 12 14" aria-hidden="true" focusable="false"><rect x="1" y="6" width="10" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M3.5 6V4.2a2.5 2.5 0 0 1 5 0V6" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
);

// two arrows round a circle: back to clicking through Yes and No
const Cycle = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M13.5 6.5A5.5 5.5 0 0 0 3.2 4.6" /><path d="M2.5 9.5a5.5 5.5 0 0 0 10.3 1.9" /><path d="M3 2v3h3" /><path d="M13 14v-3h-3" />
  </svg>
);

const Tick = () => <i className="icon-check text-10" aria-hidden="true"></i>;
const Cross = () => <i className="icon-close text-10" aria-hidden="true"></i>;

/**
 * A comparison cell (saved as its words, as before): Yes (a green tick), No (a grey cross) or a few words. A click moves it on:
 * Yes, No, then a box for words, whose small button goes back to Yes. An empty cell shows "Choose" (a click makes it Yes).
 */
export function ChoiceCell({ id, label, value, onChange, error, max }) {
  const word = value.trim().toLowerCase();
  const [typing, setTyping] = useState(false);
  const input = useRef(null);
  const kind = typing ? "text" : word === "yes" ? "yes" : word === "no" ? "no" : value ? "text" : "none";
  const err = error ? <p className="rt-q__err" id={`${id}-e`}><span className="rt-sr">Error: </span>{error}</p> : null;
  const described = error ? `${id}-e` : undefined;
  const toWords = () => {
    setTyping(true);
    onChange("");
    requestAnimationFrame(() => input.current?.focus());
  };
  if (kind === "text") {
    return (
      <>
        {err}
        <span className="rt-pws-gx__words">
          <label htmlFor={id} className="rt-sr">{label}</label>
          <input id={id} ref={input} className="rt-pws-gx__input" type="text" maxLength={max} autoComplete="off" value={value} placeholder="A few words"
            onChange={(e) => { setTyping(true); onChange(e.target.value); }} aria-invalid={error ? true : undefined} aria-describedby={described} />
          <button type="button" className="rt-pws-gx__swap" onClick={() => { setTyping(false); onChange("Yes"); }} aria-label={`${label}: use Yes or No instead`} title="Use Yes or No">
            <Cycle />
          </button>
        </span>
      </>
    );
  }
  const chip = {
    yes: { cls: "-yes", body: <><Tick /> Yes</>, next: "No", say: "Yes", act: () => onChange("No") },
    no: { cls: "-no", body: <><Cross /> No</>, next: "your own words", say: "No", act: toWords },
    none: { cls: "-none", body: "Choose", next: "Yes", say: "not set", act: () => onChange("Yes") },
  }[kind];
  return (
    <>
      {err}
      <button type="button" id={id} className={`rt-pws-gx__chip ${chip.cls}`} onClick={chip.act} aria-label={`${label}: ${chip.say}. Change to ${chip.next}`} aria-describedby={described}>
        {chip.body}
      </button>
    </>
  );
}

/**
 * A list of short items (What's included): one box with an Add button (Enter adds too), "n of most" on the label row, then the
 * items, each with its drag handle, a green tick and a remove button. Items are kept once each.
 */
export function ItemList({ id, label, items, onChange, max, most, error, required, placeholder }) {
  const [value, setValue] = useState("");
  const [twice, setTwice] = useState("");
  const full = items.length >= most;
  const add = () => {
    const text = value.trim().slice(0, max);
    if (!text) return;
    if (items.includes(text)) return setTwice(`"${text}" is already on the list.`);
    setTwice("");
    onChange([...items, text]);
    setValue("");
  };
  const message = error || twice;
  return (
    <GField id={id} label={label} required={required} count={`${items.length} of ${most}`} error={message}
      hint={full ? `That's the most it can have (${most}). Remove one to add another.` : null}>
      <div className="rt-pws-course-addrow">
        <input id={id} value={value} maxLength={max} disabled={full} placeholder={placeholder} autoComplete="off" aria-invalid={message ? true : undefined}
          aria-describedby={[full && `${id}-h`, message && `${id}-e`].filter(Boolean).join(" ") || undefined}
          onChange={(e) => { setTwice(""); setValue(e.target.value); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={add} disabled={full}>Add</button>
      </div>
      {items.length > 0 && (
        <Sortable ids={items} onMove={(a, b) => onChange(arrayMove(items, a, b))} nameOf={(x) => x}>
          <ul className="rt-pws-gx__items" aria-label={label}>
            {items.map((x) => <ItemRow key={x} text={x} onRemove={() => onChange(items.filter((y) => y !== x))} />)}
          </ul>
        </Sortable>
      )}
    </GField>
  );
}

function ItemRow({ text, onRemove }) {
  const s = useSortRow(text);
  return (
    <li ref={s.ref} style={s.style} className={s.isDragging ? "is-dragging" : undefined}>
      {s.handle(text)}
      <span className="rt-pws-gx__itemtick"><Tick /></span>
      <span className="rt-pws-gx__itemtext">{text}</span>
      <button type="button" className="rt-pws-ce__iconbtn -danger" onClick={onRemove} aria-label={`Remove ${text}`} title="Remove"><i className="icon-bin text-14" aria-hidden="true"></i></button>
    </li>
  );
}

/**
 * Tags typed into one box (Careers' areas of work): each a chip with its remove button inside the box; Enter or a comma adds what
 * was typed, Backspace in an empty box removes the last one; "n of most" on the label row.
 */
export function TagInput({ id, label, items, onChange, max, most, required, placeholder }) {
  const [value, setValue] = useState("");
  const [twice, setTwice] = useState("");
  const input = useRef(null);
  const full = items.length >= most;
  const add = (text) => {
    const parts = text.split(",").map((x) => x.trim().slice(0, max)).filter(Boolean);
    const fresh = parts.filter((p, i) => !items.includes(p) && parts.indexOf(p) === i);
    setTwice(parts.length && !fresh.length ? `"${parts[0]}" is already added.` : "");
    if (fresh.length) onChange([...items, ...fresh].slice(0, most));
    setValue("");
  };
  const key = (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      add(value);
    } else if (e.key === "Backspace" && !value && items.length) {
      e.preventDefault();
      onChange(items.slice(0, -1));
    }
  };
  const remove = (x) => {
    onChange(items.filter((y) => y !== x));
    input.current?.focus();
  };
  return (
    <GField id={id} label={label} required={required} count={`${items.length} of ${most}`} error={twice}
      hint={full ? `That's the most it can have (${most}). Remove one to add another.` : "Press Enter or type a comma to add one."}>
      {/* a click on the box's empty space puts the cursor in its input (the chips' own buttons work as usual) */}
      <div className={`rt-pws-gx__tags${twice ? " is-invalid" : ""}`} onClick={(e) => e.target === e.currentTarget && input.current?.focus()}>
        {items.length > 0 && (
          <ul className="rt-pws-gx__chips" aria-label={label}>
            {items.map((x) => (
              <li key={x} className="rt-pws-gx__tag">
                <span>{x}</span>
                <button type="button" onClick={() => remove(x)} aria-label={`Remove ${x}`}><i className="icon-close text-10" aria-hidden="true"></i></button>
              </li>
            ))}
          </ul>
        )}
        <input id={id} ref={input} value={value} maxLength={max} disabled={full} placeholder={items.length ? "" : placeholder} autoComplete="off"
          aria-describedby={[`${id}-h`, twice && `${id}-e`].filter(Boolean).join(" ")} aria-invalid={twice ? true : undefined}
          onChange={(e) => { setTwice(""); if (e.target.value.includes(",")) add(e.target.value); else setValue(e.target.value); }}
          onKeyDown={key} onBlur={() => value.trim() && add(value)} />
      </div>
    </GField>
  );
}
