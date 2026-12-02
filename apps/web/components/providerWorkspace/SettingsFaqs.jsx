"use client";

import React, { useRef, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import TextArea from "@/components/forms/TextArea";
import { ErrorState } from "@/components/states/States";
import { useProviderAccess } from "@/lib/providerAccess";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { api } from "@/lib/trpc/react";
import { errorText } from "@/lib/useMe";
import { Empty, Loading } from "./providerParts";
import { Confirm, Req } from "./settingsForm";

const MOST = 20; // the API's MOST_FAQS
const MAX_Q = 200; // the API's longest question
const MAX_A = 2000; // the API's longest answer
// questions most providers are asked: a chip fills the Question box (one already in the list isn't offered)
const COMMON = ["Can I change my date?", "Is lunch included?", "What if I fail?", "Do I get a certificate?"];

// Settings › FAQs: the provider's own questions and answers about booking and training with them in general (API provider.faqs).
// One card adds a question (the question, the answer, Add FAQ; common questions as chips), the other lists them as an accordion:
// a question opens its answer (one at a time), Edit opens the question and answer in the row itself, the bin asks first, and a
// row's handle moves it (pointer or keyboard). Every change saves the whole list at once, as before (`before`: the list the
// page showed, so a change over one made somewhere else is refused and the latest list loads). They show on the public profile
// and on the provider's courses that have their own page (never on a shared course page, which never names a provider).
export function FaqsTab({ say }) {
  const { organisationId, can } = useProviderAccess();
  const saved = api.provider.faqs.list.useQuery({ organisationId });
  if (saved.isError) return <ErrorState inCard onRetry={() => saved.refetch()} />;
  if (!saved.data) return <Loading rows={2} />;
  return <FaqsList initial={saved.data} locked={!can("provider.faqs.edit")} say={say} />;
}

// each FAQ on screen keeps a key while the page is open (so a moved row stays itself); the API never sees it
let seq = 0;
const keyed = (list) => list.map((f) => ({ ...f, key: `faq${++seq}` }));
const plain = (list) => list.map(({ question, answer }) => ({ question, answer }));
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

function FaqsList({ initial, locked, say }) {
  const { organisationId } = useProviderAccess();
  const utils = api.useUtils();
  const save = api.provider.faqs.save.useMutation();
  const [faqs, setFaqs] = useState(() => keyed(initial));
  const [open, setOpen] = useState(null); // the key of the FAQ whose answer shows
  const [editing, setEditing] = useState(null); // the key of the FAQ being edited in its row
  const [removing, setRemoving] = useState(null); // the FAQ to remove (asked first)
  const [error, setError] = useState("");
  const busy = save.isPending;
  const full = faqs.length >= MOST;

  // saves the whole list; the keys of `next` stay with what the API gives back (the same list, in the same order). `shown`: the
  // list already on screen (a move shows at once, and goes back if it isn't saved)
  const commit = async (next, message, { shown = false } = {}) => {
    setError("");
    const was = faqs;
    if (shown) setFaqs(next);
    try {
      const r = await save.mutateAsync({ organisationId, faqs: plain(next), before: plain(was) });
      utils.provider.faqs.list.setData({ organisationId }, r);
      setFaqs(r.map((f, i) => ({ ...f, key: next[i]?.key ?? `faq${++seq}` })));
      if (message) say(message, { shown: true });
      return true;
    } catch (err) {
      setError(errorText(err));
      if (shown) setFaqs(was);
      // changed somewhere else: the latest list replaces the one on screen, so the next change is made to it
      if (err?.data?.code === "CONFLICT") {
        const fresh = await utils.provider.faqs.list.fetch({ organisationId }, { staleTime: 0 }).catch(() => null);
        if (fresh) setFaqs(keyed(fresh));
      }
      return false;
    }
  };

  return (
    <div className="rt-faqs">
      {!locked && <AddFaq faqs={faqs} full={full} busy={busy} onAdd={(f) => commit([...faqs, { ...f, key: `faq${++seq}` }], "FAQ added")} />}
      <section className="rt-acc__card rt-faqs__card" aria-labelledby="rt-faqs-list-h" aria-busy={busy || undefined}>
        <div className="rt-faqs__head">
          <h3 className="rt-faqs__title" id="rt-faqs-list-h">Your FAQs</h3>
          <span className="rt-faqs__count">{faqs.length} of {MOST}</span>
        </div>
        {error && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{error}</p>}
        {faqs.length ? (
          <FaqRows faqs={faqs} locked={locked} busy={busy} open={open} setOpen={setOpen} editing={editing} setEditing={setEditing}
            onMove={(from, to) => commit(arrayMove(faqs, from, to), "Order saved", { shown: true })}
            onSave={async (key, f) => { if (await commit(faqs.map((x) => (x.key === key ? { ...x, ...f } : x)), "FAQ updated")) setEditing(null); }}
            onRemove={(f) => setRemoving(f)} />
        ) : (
          <Empty inCard icon="faq" title="No FAQs yet" text={locked ? "" : "Add your first one above."} />
        )}
      </section>
      <Confirm danger open={Boolean(removing)} onClose={() => setRemoving(null)} title="Remove this question?" text={removing ? `“${removing.question}” comes off your FAQs straight away.` : ""} confirmLabel="Remove question" busy={busy}
        onConfirm={async () => { if (await commit(faqs.filter((x) => x.key !== removing.key), "FAQ removed")) setRemoving(null); }} />
    </div>
  );
}

// ---- adding one --------------------------------------------------------------------------------------------------------------

function AddFaq({ faqs, full, busy, onAdd }) {
  const [q, setQ] = useState("");
  const [a, setA] = useState("");
  const answerRef = useRef(null);
  useUnsavedChanges(Boolean(q.trim() || a.trim()));
  const ready = q.trim() && a.trim() && !busy && !full;
  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    if (await onAdd({ question: q.trim(), answer: a.trim() })) {
      setQ("");
      setA("");
    }
  };
  const chips = COMMON.filter((c) => !faqs.some((f) => same(f.question, c)));
  return (
    <section className="rt-acc__card rt-faqs__card" aria-labelledby="rt-faqs-add-h">
      <div className="rt-faqs__head">
        <h3 className="rt-faqs__title" id="rt-faqs-add-h">Add a question</h3>
      </div>
      {full ? (
        <p className="rt-acc__note">That&apos;s the most you can have ({MOST}). Remove one to add another.</p>
      ) : (
        <form className="rt-faqs__form" onSubmit={submit} noValidate>
          <FaqFields idPrefix="rt-faqs-new" q={q} a={a} setQ={setQ} setA={setA} answerRef={answerRef} />
          <div className="rt-faqs__foot">
            {chips.length > 0 && (
              <div className="rt-faqs__chips" role="group" aria-labelledby="rt-faqs-common">
                <span className="rt-faqs__chipslabel" id="rt-faqs-common">Common questions</span>
                {chips.map((c) => (
                  <button key={c} type="button" className="rt-faqs__chip" onClick={() => { setQ(c); answerRef.current?.focus(); }}>{c}</button>
                ))}
              </div>
            )}
            <button type="submit" className="button -sm -purple-1 text-white rt-faqs__add" disabled={!ready} aria-busy={busy || undefined}>{busy ? "Saving…" : "Add FAQ"}</button>
          </div>
        </form>
      )}
    </section>
  );
}

// the question and answer boxes, the same when adding and when editing a row
function FaqFields({ idPrefix, q, a, setQ, setA, answerRef, autoFocus = false }) {
  return (
    <>
      <div className="rt-field">
        <label htmlFor={`${idPrefix}-q`}>Question<Req /></label>
        <input id={`${idPrefix}-q`} value={q} maxLength={MAX_Q} onChange={(e) => setQ(e.target.value)} autoComplete="off" autoFocus={autoFocus} placeholder="e.g. Can I change my date?" />
      </div>
      <div className="rt-field">
        <div className="rt-faqs__labelrow">
          <label htmlFor={`${idPrefix}-a`}>Answer<Req /></label>
          <span className="rt-faqs__counter" aria-hidden="true">{a.length} / {MAX_A}</span>
        </div>
        <TextArea id={`${idPrefix}-a`} ref={answerRef} rows={3} value={a} maxLength={MAX_A} onChange={(e) => setA(e.target.value)} autoComplete="off" />
      </div>
    </>
  );
}

// ---- the list ----------------------------------------------------------------------------------------------------------------

function FaqRows({ faqs, locked, busy, open, setOpen, editing, setEditing, onMove, onSave, onRemove }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const ids = faqs.map((f) => f.key);
  const nameOf = (id) => faqs.find((f) => f.key === id)?.question || "The question";
  const at = (id) => `position ${ids.indexOf(id) + 1} of ${ids.length}`;
  const announcements = {
    onDragStart: ({ active }) => `Picked up “${nameOf(active.id)}”, ${at(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `“${nameOf(active.id)}” is now at ${at(over.id)}.` : ""),
    onDragEnd: ({ active, over }) => (over ? `“${nameOf(active.id)}” dropped at ${at(over.id)}.` : `“${nameOf(active.id)}” dropped.`),
    onDragCancel: ({ active }) => `Move cancelled. “${nameOf(active.id)}” is back where it was.`,
  };
  const end = ({ active, over }) => {
    if (over && active.id !== over.id) onMove(ids.indexOf(active.id), ids.indexOf(over.id));
  };
  const rows = (
    <ul className="rt-faqs__list">
      {faqs.map((f) => (
        <FaqRow key={f.key} f={f} locked={locked} busy={busy} isOpen={open === f.key} onToggle={() => setOpen(open === f.key ? null : f.key)}
          isEditing={editing === f.key} onEdit={() => { setEditing(f.key); setOpen(null); }} onCancel={() => setEditing(null)}
          onSave={(next) => onSave(f.key, next)} onRemove={() => onRemove(f)} dragOff={busy || editing !== null} />
      ))}
    </ul>
  );
  if (locked) return rows;
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={end} modifiers={[({ transform }) => ({ ...transform, x: 0 })]}
      accessibility={{ announcements, screenReaderInstructions: { draggable: "To move this question, press Space or Enter, then the up and down arrows. Press Space or Enter again to drop it, or Escape to put it back." } }}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>{rows}</SortableContext>
    </DndContext>
  );
}

const Chevron = () => (
  <svg className="rt-faqs__chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 4.5 6 7.5l3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const Grip = () => (
  <svg viewBox="0 0 12 18" width="10" height="16" aria-hidden="true" focusable="false">{[3, 9, 15].map((y) => [3, 9].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.5" fill="currentColor" />))}</svg>
);

function FaqRow({ f, locked, busy, isOpen, onToggle, isEditing, onEdit, onCancel, onSave, onRemove, dragOff }) {
  const sortable = useSortable({ id: f.key, disabled: locked || dragOff });
  const style = locked ? undefined : { transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition, position: sortable.isDragging ? "relative" : undefined, zIndex: sortable.isDragging ? 3 : undefined };
  const answerId = `${f.key}-a`;
  return (
    <li ref={locked ? undefined : sortable.setNodeRef} style={style} className={`rt-faqs__row${isOpen ? " is-open" : ""}${isEditing ? " is-editing" : ""}${sortable.isDragging ? " is-dragging" : ""}`}>
      {isEditing ? (
        <EditFaq f={f} busy={busy} onCancel={onCancel} onSave={onSave} />
      ) : (
        <>
          <div className="rt-faqs__line">
            {!locked && (
              <button type="button" ref={sortable.setActivatorNodeRef} className="rt-faqs__handle" {...sortable.attributes} {...sortable.listeners} disabled={dragOff} aria-label={`Move: ${f.question}`} title="Drag to move">
                <Grip />
              </button>
            )}
            <button type="button" className="rt-faqs__q" aria-expanded={isOpen} aria-controls={answerId} onClick={onToggle}>
              <span>{f.question}</span>
              <Chevron />
            </button>
            {!locked && (
              <span className="rt-faqs__tools">
                <button type="button" className="rt-pws-ce__iconbtn" onClick={onEdit} disabled={busy} aria-label={`Edit: ${f.question}`} title="Edit"><i className="icon-edit text-14" aria-hidden="true"></i></button>
                <button type="button" className="rt-pws-ce__iconbtn -danger" onClick={onRemove} disabled={busy} aria-haspopup="dialog" aria-label={`Remove: ${f.question}`} title="Remove"><i className="icon-bin text-14" aria-hidden="true"></i></button>
              </span>
            )}
          </div>
          <div className="rt-faqs__answer" id={answerId} hidden={!isOpen}>{f.answer}</div>
        </>
      )}
    </li>
  );
}

// a FAQ edited in its own row: the same boxes as adding one, then Cancel and Save
function EditFaq({ f, busy, onCancel, onSave }) {
  const [q, setQ] = useState(f.question);
  const [a, setA] = useState(f.answer);
  const changed = q !== f.question || a !== f.answer;
  useUnsavedChanges(changed);
  const ready = q.trim() && a.trim() && !busy;
  const submit = (e) => {
    e.preventDefault();
    if (!ready) return;
    if (!changed) return onCancel();
    onSave({ question: q.trim(), answer: a.trim() });
  };
  return (
    <form className="rt-faqs__form rt-faqs__edit" onSubmit={submit} noValidate onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.preventDefault(); onCancel(); } }}>
      <FaqFields idPrefix={`${f.key}-edit`} q={q} a={a} setQ={setQ} setA={setA} autoFocus />
      <div className="rt-faqs__editfoot">
        <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="button -sm -purple-1 text-white" disabled={!ready} aria-busy={busy || undefined}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}
