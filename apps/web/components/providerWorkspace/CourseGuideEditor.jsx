"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Sheet, { DISCARD_MESSAGE } from "@/components/testPrep/runner/Sheet";
import { errorsFrom } from "@/lib/useMe";
import { api } from "@/lib/trpc/react";
import { contentDefaults } from "@/data/home";
import { formatPrice } from "@/lib/format";
import { focusFirstError } from "@/lib/focusFirstError";
import TextArea from "@/components/forms/TextArea";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { Confirm, Req, aria } from "./settingsForm";
import { Inline, costTotal } from "@/components/courseDetail/CourseGuide";
import { pickCourses, toCatalogueCourse, toCourseDetail } from "@/lib/catalogueData";
import { TOPICS } from "@/data/courseTopics";
import { ChoiceCell, GField, ItemList, LiveRegion, Lock, Plus, Sortable, TagInput, arrayMove, useSortRow } from "./GuideParts";
import LineList from "./LineList";
import { useUnsavedChanges } from "@/lib/unsavedChanges";

// A shared page's optional sections (its Course guide: API admin.courses.saveGuide; their shape and rules are
// apps/api/src/lib/courseGuide.mts, the page shows them in components/courseDetail/CourseGuide.jsx). Each one sits in the editor
// step for its part of the page (`step`): the top of the page on Course landing page, the comparison, course week and what's
// included on Course information, and a step of their own, Licence, costs and careers (team training, the licence steps, the cost
// table and careers). A shared page lists every provider's dates, so none of them is a price, a package or a bundle: those are
// each provider's own (its dates and price plans). In a step a section
// is one compact card (GuideExtras): its name with an Add button, or once added its Edit and Remove buttons and what it holds. Add and Edit open
// it in a pop-up made for what it is (a short one, the main heading and the trust strip, opens in its card instead): a table for the comparison, the course week and the costs, titled groups for the licence
// steps, and the course editor's lists for items. The pop-up's Save saves the section at once (no approval, logged), and Remove asks first, then saves.
// Prices are never typed: the cost table's course and first aid rows come from live prices, and the licence fee and the team
// training words are the site's own (Site content), picked or added here.

// The sections, in the page's order. `step`: the editor step that holds it; `anchor`: its
// heading on the page, for "View on page" ("" the top); `toggle`: nothing to fill in, only added or not (the words are the site's);
// `wide`: its pop-up is the wide one (a table or cards side by side); `inline`: one short field, filled in inside its card, no pop-up;
// `about`: the line under its pop-up's title.
export const GUIDE_SECTIONS = [
  { key: "heroTitle", step: "landing", label: "Main heading", anchor: "", inline: true },
  { key: "trust", step: "landing", label: "Trust strip", anchor: "", inline: true },
  { key: "compare", step: "info", label: "Comparison table", anchor: "rt-cg-compare-h", wide: true, about: "Options side by side, with a tick, a cross or a few words in each cell." },
  { key: "week", step: "info", label: "Course week", anchor: "rt-cg-week-h", wide: true, about: "What happens on each day of the course." },
  { key: "included", step: "info", label: "What's included", anchor: "rt-cg-incl-h", about: "What a booking includes, shown as a ticked list." },
  { key: "business", step: "after", label: "Team training", anchor: "business", toggle: true, edit: "/admin/content?tab=teamTraining" },
  { key: "licence", step: "after", label: "Licence steps", anchor: "licence", about: "The steps to getting a licence, in order." },
  { key: "costs", step: "after", label: "Cost table", anchor: "costs", wide: true, about: "The total cost of getting licensed. Course and first aid prices come from live dates." },
  { key: "careers", step: "after", label: "Careers", anchor: "rt-cg-career-h", about: "The work this course can lead to." },
];

export const stepOfSection = (key) => GUIDE_SECTIONS.find((s) => s.key === key)?.step || null;
/** The sections a saved guide has, in the page's order (`step`: only that step's). */
export const addedSections = (guide, step) => GUIDE_SECTIONS.filter((s) => (!step || s.step === step) && guide?.[s.key] !== undefined);

// ---- each section as its pop-up holds it, and as it is saved ---------------------------------------------------------------

const text = (v) => String(v ?? "").trim();
const lines = (a) => (a || []).map(text).filter(Boolean);
const opt = (v) => text(v) || undefined;

// a row's key while it is being edited (so a dragged row stays itself); never saved: cleanOf picks the fields it saves
let seq = 0;
const keyed = (x) => ({ ...x, _k: `r${++seq}` });

// A blank section, and a saved one, as its pop-up's draft (lists never missing)
function draftOf(key, v) {
  switch (key) {
    case "heroTitle": return v || "";
    case "trust": return v || [];
    case "compare": {
      const columns = v?.columns?.length ? [...v.columns] : ["", "", ""];
      return { title: v?.title || "", intro: v?.intro || "", note: v?.note || "", columns, rows: (v?.rows?.length ? v.rows : [{ label: "", cells: [] }]).map((r) => keyed({ label: r.label, cells: columns.slice(1).map((_, i) => r.cells?.[i] ?? "") })) };
    }
    case "week": return { title: v?.title || "", note: v?.note || "", items: (v?.items?.length ? v.items : [{ day: "", text: "" }]).map(keyed) };
    case "included": return { title: v?.title || "What's included", items: v?.items || [] };
    case "licence": return { title: v?.title || "", note: v?.note || "", steps: (v?.steps?.length ? v.steps : [{ title: "", text: "" }]).map(keyed) };
    case "costs": return {
      title: v?.title || "What does it cost in total?", intro: v?.intro || "", note: v?.note || "", courseLabel: v?.courseLabel || "",
      firstAid: v?.firstAid ? { label: v.firstAid.label } : null,
      rows: (v?.rows || []).map(keyed),
      licenceFee: v?.licenceFee ? { label: v.licenceFee.label || "", fee: v.licenceFee.fee || "" } : null,
    };
    case "careers": return { title: v?.title || "", text: v?.text || "", areas: v?.areas || [], roles: v?.roles || "", cta: v?.cta || "", href: v?.href || "" };
    default: return v;
  }
}

// The draft as it is saved (words trimmed, empty ones left out)
function cleanOf(key, d) {
  switch (key) {
    case "heroTitle": return text(d);
    case "trust": return lines(d);
    case "compare": return { title: text(d.title), intro: opt(d.intro), note: opt(d.note), columns: d.columns.map(text), rows: d.rows.map((r) => ({ label: text(r.label), cells: r.cells.map(text) })) };
    case "week": return { title: text(d.title), note: opt(d.note), items: d.items.map((x) => ({ day: text(x.day), text: text(x.text) })) };
    case "included": return { title: text(d.title), items: lines(d.items) };
    case "licence": return { title: text(d.title), note: opt(d.note), steps: d.steps.map((x) => ({ title: text(x.title), text: text(x.text) })) };
    case "costs": return {
      title: text(d.title), intro: opt(d.intro), note: opt(d.note), courseLabel: opt(d.courseLabel),
      ...(d.firstAid ? { firstAid: { label: text(d.firstAid.label) } } : {}),
      rows: d.rows.map((r) => ({ label: text(r.label), value: text(r.value) })),
      ...(d.licenceFee ? { licenceFee: { label: text(d.licenceFee.label), fee: d.licenceFee.fee } } : {}),
    };
    case "careers": return { title: text(d.title), text: text(d.text), areas: lines(d.areas), roles: opt(d.roles), cta: opt(d.cta), href: opt(d.href) };
    default: return d;
  }
}

// What the draft still needs before it can be saved, as { field id: message } (the API checks the same: lib/courseGuide.mts)
function problemsOf(key, d) {
  const e = {};
  const need = (id, v, what) => { if (!text(v)) e[id] = `Enter ${what}.`; };
  if (key === "heroTitle") need("g-hero", d, "the heading");
  if (key === "trust" && !lines(d).length) e["g-trust"] = "Add at least one line.";
  if (["compare", "week", "included", "licence", "costs", "careers"].includes(key)) need("g-title", d.title, "the heading");
  if (key === "compare") {
    d.columns.forEach((c, i) => need(`g-col${i}`, c, "the column heading"));
    d.rows.forEach((r, i) => { need(`g-row${i}`, r.label, "the row label"); r.cells.forEach((c, j) => need(`g-cell${i}-${j}`, c, "Yes, No or a few words")); });
  }
  if (key === "week") d.items.forEach((x, i) => { need(`g-day${i}`, x.day, "the day"); need(`g-what${i}`, x.text, "what happens"); });
  if (key === "included" && !lines(d.items).length) e["g-items"] = "Add at least one item.";
  if (key === "licence") d.steps.forEach((x, i) => { need(`g-step${i}`, x.title, "the step"); need(`g-steptext${i}`, x.text, "what happens in this step"); });
  if (key === "costs") {
    if (d.firstAid) need("g-fa-label", d.firstAid.label, "the row's name");
    d.rows.forEach((r, i) => { need(`g-crow${i}`, r.label, "what the cost is"); need(`g-cval${i}`, r.value, "the price, or words like Free"); });
    if (d.licenceFee) { need("g-lf-label", d.licenceFee.label, "the row's name"); if (!d.licenceFee.fee) e["g-lf-fee"] = "Choose the licence fee."; }
  }
  if (key === "careers") need("g-text", d.text, "the text");
  return e;
}

// what an added section holds, in a few words (shown on its card)
const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
function summaryOf(s, v, fees) {
  if (s.toggle) return "";
  if (s.key === "heroTitle") return v;
  if (s.key === "trust") return (v || []).join(" · ");
  if (s.key === "compare") return [v.title, n(v.rows?.length || 0, "row"), n(v.columns?.length || 0, "column")].join(" · ");
  if (s.key === "week") return [v.title, n(v.items?.length || 0, "day")].join(" · ");
  if (s.key === "included") return [v.title, n(v.items?.length || 0, "item")].join(" · ");
  if (s.key === "costs") {
    const fee = v.licenceFee && fees.find((f) => f.key === v.licenceFee.fee);
    return [v.title, v.firstAid && "first aid row", fee && `${fee.name} ${formatPrice(fee.amount)}`, v.rows?.length && n(v.rows.length, "other row")].filter(Boolean).join(" · ");
  }
  if (s.key === "licence") return [v.title, n(v.steps?.length || 0, "step")].join(" · ");
  if (s.key === "careers") return [v.title, n(v.areas?.length || 0, "area of work", "areas of work")].join(" · ");
  return "";
}

// ---- the saved guide, held by the editor -------------------------------------------------------------------------------------

/**
 * The shared page's guide for the editor's steps. `ep`: the editor's endpoints (lib/courseEditorApi.js). `saveSection(key,
 * value, message)` saves the guide with that section (undefined takes it off) and resolves to "" or what went wrong ("stale":
 * changed somewhere else, which the editor's banner says); `reset(course)` starts again from a course loaded again ("Load the
 * latest version"). Each section is saved from its own pop-up, so nothing here is ever unsaved (`dirty` is always false).
 */
export function useGuideForm({ ep, course, onSaved }) {
  const [saved, setSaved] = useState(() => course?.guide || null);
  const [busy, setBusy] = useState(false);
  const savedKey = JSON.stringify(course?.guide || null);
  useEffect(() => { setSaved(course?.guide || null); }, [savedKey]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the saved guide changes
  const saveSection = async (key, value, message) => {
    const next = { ...(saved || {}) };
    if (value === undefined) delete next[key];
    else next[key] = value;
    const ordered = Object.fromEntries(GUIDE_SECTIONS.filter((s) => next[s.key] !== undefined).map((s) => [s.key, next[s.key]]));
    const clean = Object.keys(ordered).length ? ordered : null;
    setBusy(true);
    try {
      await ep.saveGuide(clean);
      setSaved(clean);
      ep.refresh();
      onSaved?.(message);
      return "";
    } catch (err) {
      if (ep.stale(err)) return "stale";
      const { fields, general } = errorsFrom(err);
      return Object.values(fields)[0] || general || "We couldn't save it. Check your connection, then try again.";
    } finally {
      setBusy(false);
    }
  };
  return { saved, busy, saveSection, dirty: false, reset: (fresh) => setSaved(fresh?.guide || null), locked: !ep.access.page };
}

// ---- the sections of one step --------------------------------------------------------------------------------------------

/**
 * One step's optional sections, each a compact card. `own`: the step is only these (Licence, costs and careers): its
 * card has the step's heading; otherwise they are a card of their own under the step's fields. `onView(anchor)`: the Preview at
 * that section. `pageTitle`: the page's name (the cost table's course row says it when it has no label of its own).
 */
export function GuideExtras({ form, step, own, onView, pageTitle, courseId }) {
  const list = GUIDE_SECTIONS.filter((s) => s.step === step);
  if (!list.length) return null;
  const hid = own ? `rt-pws-ce-${step}-h` : `rt-pws-ce-${step}-x`;
  return (
    <section className="rt-acc__card rt-pws-course-form" aria-labelledby={hid}>
      <h2 className="rt-acc__h2" id={hid}>{own ? own.title : "Optional sections"}</h2>
      {own?.note && <p className="rt-acc__note">{own.note}</p>}
      <ul className="rt-pws-extras">
        {list.map((s) => <ExtraCard key={s.key} s={s} form={form} onView={onView} pageTitle={pageTitle} courseId={courseId} />)}
      </ul>
    </section>
  );
}

function ExtraCard({ s, form, onView, pageTitle, courseId }) {
  const fees = useLicenceFees();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const value = form.saved?.[s.key];
  const on = value !== undefined;
  const id = `rt-pws-guide-${s.key}`;
  const save = async (v, message) => {
    setError("");
    const problem = await form.saveSection(s.key, v, message);
    if (problem && problem !== "stale") setError(problem);
    return problem;
  };
  const add = () => (s.toggle ? save(true, `${s.label} added. The page shows it now.`) : setEditing(true));
  const here = s.inline && editing; // a short section being filled in inside its card
  const remove = async () => {
    const problem = await save(undefined, `${s.label} removed from the page.`);
    if (!problem || problem === "stale") setRemoving(false);
  };
  return (
    <li id={id} className={`rt-pws-extra${on ? " is-on" : ""}`}>
      <div className="rt-pws-extra__head">
        <h3 className="rt-pws-extra__name">{s.label}</h3>
        {!on && !here && !form.locked && (
          <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={add} disabled={form.busy} aria-haspopup={s.toggle ? undefined : "dialog"} aria-label={`Add: ${s.label}`}>Add</button>
        )}
        {on && !here && !form.locked && (
          <div className="rt-pws-extra__actions">
            {!s.toggle && <button type="button" className="rt-pws-ce__iconbtn" onClick={() => setEditing(true)} aria-haspopup="dialog" aria-label={`Edit: ${s.label}`} title="Edit"><i className="icon-edit text-14" aria-hidden="true"></i></button>}
            <button type="button" className="rt-pws-ce__iconbtn -danger" onClick={() => setRemoving(true)} aria-haspopup="dialog" aria-label={`Remove: ${s.label}`} title="Remove"><i className="icon-bin text-14" aria-hidden="true"></i></button>
          </div>
        )}
      </div>
      {here && <InlineSection s={s} value={value} onClose={() => setEditing(false)} onSave={(v) => save(v, `${s.label} saved. The page shows it now.`)} />}
      {on && !here && (
        <div className="rt-pws-extra__body">
          {summaryOf(s, value, fees) && <p className="rt-pws-extra__sum">{summaryOf(s, value, fees)}</p>}
          <p className="rt-pws-extra__links">
            {s.toggle && <Link href={s.edit} className="fb-textlink">Edit the words</Link>}
            {onView && <button type="button" className="fb-textlink rt-pws-course-linkbtn" onClick={() => onView(s.anchor)}>View on page<span className="rt-sr">: {s.label} (opens in a new tab)</span></button>}
          </p>
        </div>
      )}
      {error && !editing && !removing && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{error}</p>}
      {!s.toggle && !s.inline && <SectionSheet s={s} open={editing} value={value} fees={fees} pageTitle={pageTitle} courseId={courseId} onClose={() => setEditing(false)} onSave={(v) => save(v, `${s.label} saved. The page shows it now.`)} />}
      <Confirm danger open={removing} onClose={() => { setRemoving(false); setError(""); }} busy={form.busy} error={removing ? error : ""}
        title={`Remove ${s.label.toLowerCase()}?`} text="It comes off the page straight away." confirmLabel="Remove" onConfirm={remove} />
    </li>
  );
}

// The site's licence fees (Site content › Licence fees), as saved, else the built-in list
function useLicenceFees() {
  const site = api.content.site.useQuery(undefined, { staleTime: 60_000 });
  return site.data?.licenceFees?.items || contentDefaults.licenceFees.items;
}

// ---- one section's pop-up ------------------------------------------------------------------------------------------------

// a section's draft while it is being filled in: `submit` checks it, saves it (`onSave`, resolving to "" or what went wrong) and
// closes (`onClose`); `cancel` asks first when something was typed; `reset()` starts again from what is saved
function useSectionDraft(s, value, onSave, onClose) {
  const [draft, setDraft] = useState(() => draftOf(s.key, value));
  const [start, setStart] = useState(draft);
  const [errors, setErrors] = useState({});
  const [general, setGeneral] = useState("");
  const [saving, setSaving] = useState(false);
  const formRef = useRef(null);
  const reset = () => {
    const d = draftOf(s.key, value);
    setDraft(d);
    setStart(d);
    setErrors({});
    setGeneral("");
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(start);
  const submit = async (e) => {
    e.preventDefault();
    const found = problemsOf(s.key, draft);
    setErrors(found);
    setGeneral("");
    if (Object.keys(found).length) return requestAnimationFrame(() => focusFirstError(formRef.current));
    setSaving(true);
    const problem = await onSave(cleanOf(s.key, draft));
    setSaving(false);
    if (!problem || problem === "stale") return onClose();
    setGeneral(problem);
  };
  const cancel = () => (!dirty || window.confirm(DISCARD_MESSAGE)) && onClose();
  const set = (patch) => setDraft((d) => (typeof patch === "function" ? patch(d) : { ...d, ...patch }));
  const clear = (id) => setErrors((x) => (x[id] ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== id)) : x));
  return { draft, set, errors, clear, general, saving, dirty, submit, cancel, reset, formRef };
}

// a section's fields, in its pop-up or its card
function SectionFields({ s, ...props }) {
  return (
    <>
      {s.key === "heroTitle" && <HeroEditor {...props} />}
      {s.key === "trust" && <TrustEditor {...props} />}
      {s.key === "compare" && <CompareEditor {...props} />}
      {s.key === "week" && <WeekEditor {...props} />}
      {s.key === "included" && <IncludedEditor {...props} />}
      {s.key === "licence" && <StepsEditor {...props} />}
      {s.key === "costs" && <CostsEditor {...props} />}
      {s.key === "careers" && <CareersEditor {...props} />}
    </>
  );
}

// Save and Cancel (the main one on the right); in a pop-up its footer, with "* Required" on the left (`legend`)
function SectionActions({ f, adding, legend = false }) {
  return (
    <div className={`rt-pws-set__actions${legend ? " rt-pws-gx__foot" : ""}`}>
      <button type="submit" className="button -md -purple-1 text-white" disabled={f.saving} aria-busy={f.saving || undefined}>{f.saving ? "Saving…" : adding ? "Add to the page" : "Save"}</button>
      <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={f.cancel} disabled={f.saving}>Cancel</button>
      {legend && <p className="rt-pws-gx__legend" aria-hidden="true"><span className="rt-req">*</span> Required</p>}
    </div>
  );
}

function SectionSheet({ s, open, value, fees, pageTitle, courseId, onClose, onSave }) {
  const f = useSectionDraft(s, value, onSave, onClose);
  const [live, setLive] = useState(null);
  const [view, setView] = useState("edit"); // the comparison table's tab: "edit" or "preview"
  useEffect(() => {
    if (!open) return;
    f.reset();
    setView("edit");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- a fresh draft each time it opens
  const submit = (e) => {
    setView("edit");
    f.submit(e);
  };
  const bar = s.key === "compare" ? <CompareTabs view={view} onView={setView} d={f.draft} /> : null;
  return (
    <Sheet open={open} onClose={onClose} title={value === undefined ? `Add ${s.label.toLowerCase()}` : s.label} description={s.about} closeLabel="Close"
      className={`rt-pws-gx__sheet${s.wide ? " rt-pws-pkg__sheet" : ""} -${s.key}`} unsaved={f.dirty} busy={f.saving} bar={bar}>
      <form className="rt-q__form rt-pws-gx" onSubmit={submit} noValidate ref={f.formRef}>
        {f.general && <p className="rt-acc__notice -warn" role="alert">{f.general}</p>}
        <LiveRegion.Provider value={live}>
          <SectionFields s={s} d={f.draft} set={f.set} errors={f.errors} clear={f.clear} fees={fees} pageTitle={pageTitle} courseId={courseId} view={view} />
        </LiveRegion.Provider>
        <div ref={setLive} />
        <SectionActions f={f} adding={value === undefined} legend />
      </form>
    </Sheet>
  );
}

// a short section filled in inside its card, no pop-up (opened by Add or Edit, a fresh draft each time); Escape is Cancel
function InlineSection({ s, value, onClose, onSave }) {
  const f = useSectionDraft(s, value, onSave, onClose);
  useUnsavedChanges(f.dirty);
  useEffect(() => {
    f.formRef.current?.querySelector("input, textarea")?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, when it opens
  const escape = (e) => {
    if (e.key !== "Escape" || f.saving) return;
    e.preventDefault();
    f.cancel();
  };
  return (
    <form className="rt-q__form rt-pws-gx rt-pws-extra__form" onSubmit={f.submit} onKeyDown={escape} noValidate ref={f.formRef}>
      {f.general && <p className="rt-acc__notice -warn" role="alert">{f.general}</p>}
      <SectionFields s={s} d={f.draft} set={f.set} errors={f.errors} clear={f.clear} />
      <SectionActions f={f} adding={value === undefined} />
    </form>
  );
}

// ---- the editors ------------------------------------------------------------------------------------------------------------

// a text field with its label row (Optional or *, and the count on the right), hint and error
function Text({ id, label, value, onChange, errors, clear, max, hint, required, area, rows = 3, placeholder }) {
  const err = errors?.[id];
  return (
    <GField id={id} label={label} hint={hint} error={err} required={required} count={max ? `${(value || "").length} / ${max}` : null}>
      {area
        ? <TextArea {...aria(id, err, hint)} rows={rows} maxLength={max} value={value} placeholder={placeholder} onChange={(e) => { onChange(e.target.value); clear?.(id); }} />
        : <input {...aria(id, err, hint)} type="text" maxLength={max} autoComplete="off" value={value} placeholder={placeholder} onChange={(e) => { onChange(e.target.value); clear?.(id); }} />}
    </GField>
  );
}

const Bin = ({ onClick, name, disabled, small = false }) => (
  <button type="button" className={`rt-pws-ce__iconbtn -danger${small ? " rt-pws-gx__binsm" : ""}`} onClick={onClick} disabled={disabled} aria-label={`Remove ${name}`} title="Remove"><i className={`icon-bin ${small ? "text-12" : "text-14"}`} aria-hidden="true"></i></button>
);
// a text box inside a table cell, with its error above it
function CellInput({ id, label, value, onChange, errors, clear, max, placeholder, strong, amount }) {
  const err = errors?.[id];
  return (
    <>
      {err && <p className="rt-q__err" id={`${id}-e`}><span className="rt-sr">Error: </span>{err}</p>}
      <label htmlFor={id} className="rt-sr">{label}</label>
      <input id={id} className={`rt-pws-gx__input${strong ? " -strong" : ""}${amount ? " -amount" : ""}`} type="text" maxLength={max} autoComplete="off" value={value} placeholder={placeholder}
        onChange={(e) => { onChange(e.target.value); clear?.(id); }} aria-invalid={err ? true : undefined} aria-describedby={err ? `${id}-e` : undefined} />
    </>
  );
}
function HeroEditor({ d, set, errors, clear }) {
  return <Text id="g-hero" label="Heading" required max={120} value={d} onChange={(v) => set(() => v)} errors={errors} clear={clear} />;
}

function TrustEditor({ d, set, errors }) {
  return <LineList id="g-trust" label="Lines" hint="Press Enter to add. Up to 6." items={d} onChange={(v) => set(() => v)} max={60} most={6}  ordered error={errors["g-trust"]} />;
}

function IncludedEditor({ d, set, errors, clear }) {
  return (
    <>
      <Text id="g-title" label="Heading" required max={120} value={d.title} onChange={(v) => set({ title: v })} errors={errors} clear={clear} />
      <ItemList id="g-items" label="Items" required items={d.items} onChange={(v) => { set({ items: v }); clear("g-items"); }} max={160} most={15} placeholder="Type an item, then press Enter" error={errors["g-items"]} />
    </>
  );
}

// a table to fill in, in one bordered grid: the first column the rows' labels, then up to 4 options (their names in the head row,
// each with its remove button, and + to add one); each cell Yes, No or a few words (ChoiceCell); rows move by their handles and
// "Add a row" is the grid's last row. The pop-up's tabs (CompareTabs) switch to the table as learners will see it (`view`); the
// form stays in place while the preview shows, so nothing typed is lost.
const MOST_ROWS = 20;
const MOST_COLS = 5;
function CompareEditor({ d, set, errors, clear, view = "edit" }) {
  const cols = d.columns.length;
  const setCol = (i, v) => set({ columns: d.columns.map((c, j) => (j === i ? v : c)) });
  const setRow = (i, patch) => set({ rows: d.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const addCol = () => set({ columns: [...d.columns, ""], rows: d.rows.map((r) => ({ ...r, cells: [...r.cells, ""] })) });
  const removeCol = (i) => set({ columns: d.columns.filter((_, j) => j !== i), rows: d.rows.map((r) => ({ ...r, cells: r.cells.filter((_, j) => j !== i - 1) })) });
  const addRow = () => set({ rows: [...d.rows, keyed({ label: "", cells: d.columns.slice(1).map(() => "") })] });
  const rowName = (r, i) => r.label || `row ${i + 1}`;
  const colName = (i) => d.columns[i] || `option ${i}`;
  return (
    <>
      <div className="rt-pws-gx__panel" id="g-cmp-edit" role="tabpanel" aria-labelledby="g-tab-edit" hidden={view !== "edit"}>
        <Text id="g-title" label="Heading" required max={120} value={d.title} onChange={(v) => set({ title: v })} errors={errors} clear={clear} />
        <Text id="g-intro" label="Introduction" area rows={2} max={600} value={d.intro} onChange={(v) => set({ intro: v })} errors={errors} clear={clear} />
        <div className="rt-pws-gx__block">
          <div className="rt-pws-gx__labelrow">
            <p className="rt-pws-gx__label" id="g-table-l">The table<Req /></p>
            <p className="rt-field__hint rt-pws-gx__labelhint" id="g-table-h">Click a cell to change it: Yes, No, then your own words.</p>
          </div>
          <div className="rt-pws-gx__grid">
            <table className="rt-pws-gx__gtable -compare" aria-labelledby="g-table-l" aria-describedby="g-table-h">
              <thead>
                <tr>
                  <th scope="col" className="rt-pws-gx__handlecol"><span className="rt-sr">Move</span></th>
                  {d.columns.map((c, i) => (
                    <th key={i} scope="col" className={i === 0 ? "rt-pws-gx__labelcol" : undefined}>
                      <span className="rt-pws-gx__headcell">
                        <CellInput id={`g-col${i}`} label={i === 0 ? "Heading over the row labels" : `Option ${i} name`} value={c} onChange={(v) => setCol(i, v)} errors={errors} clear={clear} max={60} placeholder={i === 0 ? "You can work in" : `Option ${i}`} strong />
                        {i > 0 && cols > 2 && <Bin small onClick={() => removeCol(i)} name={`the ${colName(i)} column`} />}
                      </span>
                    </th>
                  ))}
                  <th scope="col" className="rt-pws-gx__toolcol">
                    {cols < MOST_COLS ? (
                      <button type="button" className="rt-pws-gx__addcol" onClick={addCol} aria-label="Add a column" title="Add a column"><Plus /></button>
                    ) : <span className="rt-sr">Remove</span>}
                  </th>
                </tr>
              </thead>
              <Sortable ids={d.rows.map((r) => r._k)} onMove={(a, b) => set({ rows: arrayMove(d.rows, a, b) })} nameOf={(k) => { const i = d.rows.findIndex((r) => r._k === k); return i < 0 ? "" : rowName(d.rows[i], i); }}>
                <tbody>
                  {d.rows.map((r, i) => (
                    <CompareRow key={r._k} r={r} i={i} name={rowName(r, i)} colName={colName} setRow={setRow} errors={errors} clear={clear}
                      canRemove={d.rows.length > 1} onRemove={() => set({ rows: d.rows.filter((_, j) => j !== i) })} />
                  ))}
                  <tr className="rt-pws-gx__addrow">
                    <td colSpan={cols + 2}>
                      <button type="button" className="rt-pws-gx__addline" onClick={addRow} disabled={d.rows.length >= MOST_ROWS}><Plus /> Add a row</button>
                    </td>
                  </tr>
                </tbody>
              </Sortable>
            </table>
          </div>
        </div>
        <Text id="g-note" label="Note" area rows={2} max={400} value={d.note} onChange={(v) => set({ note: v })} errors={errors} clear={clear} />
      </div>
      {view === "preview" && (
        <div className="rt-pws-gx__stage" id="g-cmp-preview" role="tabpanel" aria-labelledby="g-tab-preview" tabIndex={0}>
          <ComparePreview d={d} />
        </div>
      )}
    </>
  );
}

// The comparison pop-up's tabs (a segmented control under its head, outside the scrolling part), with how many options and rows
// the table has on the right. Left and Right move between the tabs.
function CompareTabs({ view, onView, d }) {
  const tabs = [["edit", "Edit"], ["preview", "Preview"]];
  const key = (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = tabs[(tabs.findIndex(([k]) => k === view) + 1) % tabs.length][0];
    onView(next);
    requestAnimationFrame(() => document.getElementById(`g-tab-${next}`)?.focus());
  };
  return (
    <>
      <div className="rt-seg rt-pws-gx__tabs" role="tablist" aria-label="Comparison table" onKeyDown={key}>
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" id={`g-tab-${k}`} className="rt-seg__opt" aria-selected={view === k} aria-controls={`g-cmp-${k}`} tabIndex={view === k ? 0 : -1} onClick={() => onView(k)}>
            {label}
          </button>
        ))}
      </div>
      <p className="rt-pws-gx__tabcount">{d.columns.length - 1} of {MOST_COLS - 1} options · {d.rows.length} of {MOST_ROWS} rows</p>
    </>
  );
}

// The comparison as it will read: its heading, introduction, the table (Yes a green circle with a tick, No a grey one with a
// cross, an empty cell blank) and its note, in a white card on a grey stage.
function ComparePreview({ d }) {
  const cell = (v) => {
    const word = v.trim().toLowerCase();
    if (word === "yes") return <span className="rt-pws-gx__yn -yes" role="img" aria-label="Yes"><i className="icon-check" aria-hidden="true"></i></span>;
    if (word === "no") return <span className="rt-pws-gx__yn -no" role="img" aria-label="No"><i className="icon-close" aria-hidden="true"></i></span>;
    return v.trim();
  };
  return (
    <div className="rt-pws-gx__pcard">
      {d.title.trim() && <h3 className="rt-pws-gx__ptitle">{d.title.trim()}</h3>}
      {d.intro.trim() && <p className="rt-pws-gx__pintro">{d.intro.trim()}</p>}
      <div className="rt-pws-gx__pscroll">
        <table className="rt-pws-gx__ptable">
          <thead>
            <tr>{d.columns.map((c, i) => <th key={i} scope="col">{c.trim()}</th>)}</tr>
          </thead>
          <tbody>
            {d.rows.map((r) => (
              <tr key={r._k}>
                <th scope="row">{r.label.trim()}</th>
                {r.cells.map((c, j) => <td key={j}>{cell(c)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.note.trim() && <p className="rt-pws-gx__pnote"><Inline text={d.note.trim()} /></p>}
    </div>
  );
}

function CompareRow({ r, i, name, colName, setRow, errors, clear, canRemove, onRemove }) {
  const s = useSortRow(r._k);
  return (
    <tr ref={s.ref} style={s.style} className={s.isDragging ? "is-dragging" : undefined}>
      <td className="rt-pws-gx__handlecol">{s.handle(name)}</td>
      <td><CellInput id={`g-row${i}`} label={`Row ${i + 1} label`} value={r.label} onChange={(v) => setRow(i, { label: v })} errors={errors} clear={clear} max={120} strong /></td>
      {r.cells.map((c, j) => (
        <td key={j} className="rt-pws-gx__choicecol">
          <ChoiceCell id={`g-cell${i}-${j}`} label={`${name}, ${colName(j + 1)}`} value={c} max={80} error={errors[`g-cell${i}-${j}`]}
            onChange={(v) => { setRow(i, { cells: r.cells.map((x, k) => (k === j ? v : x)) }); clear(`g-cell${i}-${j}`); }} />
        </td>
      ))}
      <td className="rt-pws-gx__toolcol"><Bin onClick={onRemove} disabled={!canRemove} name={name} /></td>
    </tr>
  );
}

// the days, in one grid: Day | What happens, a row each (moved by its handle), "Add a day" its last row
const MOST_DAYS = 10;
function WeekEditor({ d, set, errors, clear }) {
  const setItem = (i, patch) => set({ items: d.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const dayName = (x, i) => x.day || `day ${i + 1}`;
  return (
    <>
      <Text id="g-title" label="Heading" required max={120} value={d.title} onChange={(v) => set({ title: v })} errors={errors} clear={clear} />
      <div className="rt-pws-gx__block">
        <div className="rt-pws-gx__labelrow">
          <p className="rt-pws-gx__label" id="g-days-l">The days<Req /></p>
          <span className="rt-pws-gx__count" aria-hidden="true">{d.items.length} of {MOST_DAYS}</span>
        </div>
        <div className="rt-pws-gx__grid">
          <table className="rt-pws-gx__gtable" aria-labelledby="g-days-l">
            <thead><tr><th scope="col" className="rt-pws-gx__handlecol"><span className="rt-sr">Move</span></th><th scope="col" className="rt-pws-gx__daycol">Day</th><th scope="col">What happens</th><th scope="col" className="rt-pws-gx__toolcol"><span className="rt-sr">Remove</span></th></tr></thead>
            <Sortable ids={d.items.map((x) => x._k)} onMove={(a, b) => set({ items: arrayMove(d.items, a, b) })} nameOf={(k) => { const i = d.items.findIndex((x) => x._k === k); return i < 0 ? "" : dayName(d.items[i], i); }}>
              <tbody>
                {d.items.map((x, i) => (
                  <DayRow key={x._k} x={x} i={i} name={dayName(x, i)} setItem={setItem} errors={errors} clear={clear} canRemove={d.items.length > 1} onRemove={() => set({ items: d.items.filter((_, j) => j !== i) })} />
                ))}
                <tr className="rt-pws-gx__addrow">
                  <td colSpan={4}>
                    <button type="button" className="rt-pws-gx__addline" onClick={() => set({ items: [...d.items, keyed({ day: "", text: "" })] })} disabled={d.items.length >= MOST_DAYS}><Plus /> Add a day</button>
                  </td>
                </tr>
              </tbody>
            </Sortable>
          </table>
        </div>
        <p className="rt-field__hint">A row for each day, or for days together (&ldquo;Days 1 and 2&rdquo;). Drag a row by its handle to change the order.</p>
      </div>
      <Text id="g-note" label="Note" area rows={2} max={300} value={d.note} onChange={(v) => set({ note: v })} errors={errors} clear={clear} />
    </>
  );
}

function DayRow({ x, i, name, setItem, errors, clear, canRemove, onRemove }) {
  const s = useSortRow(x._k);
  return (
    <tr ref={s.ref} style={s.style} className={s.isDragging ? "is-dragging" : undefined}>
      <td className="rt-pws-gx__handlecol">{s.handle(name)}</td>
      <td><CellInput id={`g-day${i}`} label={`Day ${i + 1}`} value={x.day} onChange={(v) => setItem(i, { day: v })} errors={errors} clear={clear} max={40} placeholder={i === 0 ? "Days 1 and 2" : `Day ${i + 1}`} strong /></td>
      <td><CellInput id={`g-what${i}`} label={`What happens on ${name}`} value={x.text} onChange={(v) => setItem(i, { text: v })} errors={errors} clear={clear} max={200} placeholder="What learners do" /></td>
      <td className="rt-pws-gx__toolcol"><Bin onClick={onRemove} disabled={!canRemove} name={name} /></td>
    </tr>
  );
}

// numbered steps, each a title and a few lines, moved by their handles
const MOST_STEPS = 10;
function StepsEditor({ d, set, errors, clear }) {
  const setStep = (i, patch) => set({ steps: d.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const stepName = (x, i) => x.title || `step ${i + 1}`;
  return (
    <>
      <Text id="g-title" label="Heading" required max={120} value={d.title} onChange={(v) => set({ title: v })} errors={errors} clear={clear} />
      <Sortable ids={d.steps.map((x) => x._k)} onMove={(a, b) => set({ steps: arrayMove(d.steps, a, b) })} nameOf={(k) => { const i = d.steps.findIndex((x) => x._k === k); return i < 0 ? "" : stepName(d.steps[i], i); }}>
        <div className="rt-pws-gx__steps">
          {d.steps.map((x, i) => (
            <StepCard key={x._k} x={x} i={i} name={stepName(x, i)} setStep={setStep} errors={errors} clear={clear} canRemove={d.steps.length > 1} onRemove={() => set({ steps: d.steps.filter((_, j) => j !== i) })} />
          ))}
        </div>
      </Sortable>
      <button type="button" className="rt-pws-gx__addline" onClick={() => set({ steps: [...d.steps, keyed({ title: "", text: "" })] })} disabled={d.steps.length >= MOST_STEPS}><Plus /> Add a step</button>
      <Text id="g-note" label="Tip" area rows={2} max={400} value={d.note} onChange={(v) => set({ note: v })} errors={errors} clear={clear} />
    </>
  );
}

function StepCard({ x, i, name, setStep, errors, clear, canRemove, onRemove }) {
  const s = useSortRow(x._k);
  return (
    <fieldset ref={s.ref} style={s.style} className={`rt-pws-course-repeat rt-pws-gx__step${s.isDragging ? " is-dragging" : ""}`}>
      <legend className="rt-sr">Step {i + 1}</legend>
      <div className="rt-pws-gx__stephead">
        {s.handle(name)}
        <span className="rt-pws-gx__stepname" aria-hidden="true">Step {i + 1}</span>
        <Bin onClick={onRemove} disabled={!canRemove} name={name} />
      </div>
      <Text id={`g-step${i}`} label="Title" required max={80} value={x.title} onChange={(v) => setStep(i, { title: v })} errors={errors} clear={clear} />
      <Text id={`g-steptext${i}`} label="What happens" required area rows={2} max={400} value={x.text} onChange={(v) => setStep(i, { text: v })} errors={errors} clear={clear} />
    </fieldset>
  );
}

// the live prices a cost table is worked out from, as the course page reads them (lib/courseDetailServer.js): the page's dates
// (the providers' courses on it) and the cheapest live Emergency First Aid at Work course; `ready` once both have loaded
function useLivePrices(courseId) {
  const page = api.admin.courses.preview.useQuery({ courseId }, { enabled: Boolean(courseId), staleTime: 60_000, retry: false });
  const listings = api.catalogue.listings.useQuery(undefined, { staleTime: 60_000, retry: false });
  // as the page works it out (CourseGuide.jsx LicenceSection): the dates with places left, or every date when all are full
  const all = page.data ? toCourseDetail(page.data).sessions : [];
  const open = all.filter((x) => !x.full);
  const prices = (open.length ? open : all).map((x) => x.price).filter((x) => x != null);
  const aidPrices = listings.data ? pickCourses(listings.data.map(toCatalogueCourse), [TOPICS.efaw], Infinity).map((c) => c.price).filter((x) => x != null) : [];
  return {
    ready: !page.isLoading && !listings.isLoading,
    failed: page.isError || listings.isError,
    prices,
    aid: aidPrices.length ? Math.min(...aidPrices) : null,
  };
}

// The cost table as learners see it, invoice style (Cost | Price): the course row first (its price the page's live one, so it
// can't be removed), the first aid row (live too), the costs typed here and the licence fee (one of the site's), then the
// typical total, worked out as the page works it out (costTotal). First aid and the licence fee are added from the chips.
const MOST_COSTS = 6;
function CostsEditor({ d, set, errors, clear, fees, pageTitle, courseId }) {
  const live = useLivePrices(courseId);
  const setRow = (i, patch) => set({ rows: d.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const fee = d.licenceFee && fees.find((x) => x.key === d.licenceFee.fee);
  const aid = d.firstAid && live.aid != null ? live.aid : 0;
  const { low, total } = costTotal({ prices: live.prices, aid, fee: fee?.amount || 0 });
  const waiting = !live.ready ? "Loading…" : live.failed ? "Couldn't load the live prices" : null;
  const coursePrice = waiting || (low != null ? `from ${formatPrice(low)}` : "No live dates yet");
  const aidPrice = waiting || (live.aid != null ? `from ${formatPrice(live.aid)}` : "No live course yet");
  const badge = <span className="rt-pws-gx__badge">Live price</span>;
  return (
    <>
      <Text id="g-title" label="Heading" required max={120} value={d.title} onChange={(v) => set({ title: v })} errors={errors} clear={clear} />
      <Text id="g-intro" label="Introduction" area rows={2} max={400} value={d.intro} onChange={(v) => set({ intro: v })} errors={errors} clear={clear} />
      <div className="rt-pws-gx__block">
        <div className="rt-pws-gx__labelrow">
          <p className="rt-pws-gx__label" id="g-costs-l">The costs</p>
          <span className="rt-pws-gx__count" aria-hidden="true">{d.rows.length} of {MOST_COSTS} added costs</span>
        </div>
        <div className="rt-pws-gx__grid">
          <table className="rt-pws-gx__gtable -costs" aria-labelledby="g-costs-l">
            <thead><tr><th scope="col">Cost</th><th scope="col" className="rt-pws-gx__pricecol">Price</th><th scope="col" className="rt-pws-gx__toolcol"><span className="rt-sr">Remove</span></th></tr></thead>
            <tbody>
              <tr>
                <td><CellInput id="g-course" label="Course row" value={d.courseLabel} onChange={(v) => set({ courseLabel: v })} errors={errors} clear={clear} max={80} placeholder={`${pageTitle || "The"} course`} strong /></td>
                <td><span className="rt-pws-gx__live">{badge}<span>{coursePrice}</span></span></td>
                <td className="rt-pws-gx__toolcol"><span className="rt-pws-gx__locked" title="The course is always in the table"><Lock /><span className="rt-sr">The course row can&apos;t be removed</span></span></td>
              </tr>
              {d.firstAid && (
                <tr>
                  <td><CellInput id="g-fa-label" label="First aid row" value={d.firstAid.label} onChange={(v) => set({ firstAid: { ...d.firstAid, label: v } })} errors={errors} clear={clear} max={80} strong /></td>
                  <td><span className="rt-pws-gx__live">{badge}<span>{aidPrice}</span></span></td>
                  <td className="rt-pws-gx__toolcol"><Bin onClick={() => set({ firstAid: null })} name="the first aid row" /></td>
                </tr>
              )}
              {d.rows.map((r, i) => (
                <tr key={r._k}>
                  <td><CellInput id={`g-crow${i}`} label={`Cost ${i + 1}`} value={r.label} onChange={(v) => setRow(i, { label: v })} errors={errors} clear={clear} max={80} placeholder="What the cost is" strong /></td>
                  <td><CellInput id={`g-cval${i}`} label={`Price of ${r.label || `cost ${i + 1}`}`} value={r.value} onChange={(v) => setRow(i, { value: v })} errors={errors} clear={clear} max={60} placeholder="£25 or Free" amount /></td>
                  <td className="rt-pws-gx__toolcol"><Bin onClick={() => set({ rows: d.rows.filter((_, j) => j !== i) })} name={r.label || `cost ${i + 1}`} /></td>
                </tr>
              ))}
              {d.licenceFee && (
                <tr>
                  <td><CellInput id="g-lf-label" label="Licence fee row" value={d.licenceFee.label} onChange={(v) => set({ licenceFee: { ...d.licenceFee, label: v } })} errors={errors} clear={clear} max={80} placeholder={fee?.name || "SIA licence fee (paid to the SIA)"} strong /></td>
                  <td>
                    {errors["g-lf-fee"] && <p className="rt-q__err" id="g-lf-fee-e"><span className="rt-sr">Error: </span>{errors["g-lf-fee"]}</p>}
                    <FieldSelect id="g-lf-fee" label="Licence fee" placeholder="Choose a fee" value={d.licenceFee.fee} compact invalid={Boolean(errors["g-lf-fee"])} describedBy={errors["g-lf-fee"] ? "g-lf-fee-e" : undefined}
                      onChange={(v) => { set({ licenceFee: { ...d.licenceFee, fee: v } }); clear("g-lf-fee"); }} options={fees.map((x) => ({ value: x.key, label: `${x.name}: ${formatPrice(x.amount)}` }))} />
                  </td>
                  <td className="rt-pws-gx__toolcol"><Bin onClick={() => set({ licenceFee: null })} name="the licence fee row" /></td>
                </tr>
              )}
              <tr className="rt-pws-gx__addrow">
                <td colSpan={3}>
                  <button type="button" className="rt-pws-gx__addline" onClick={() => set({ rows: [...d.rows, keyed({ label: "", value: "" })] })} disabled={d.rows.length >= MOST_COSTS}><Plus /> Add a cost</button>
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr className="rt-pws-gx__total">
                <th scope="row">Typical total</th>
                <td colSpan={2} aria-live="polite">{waiting || total || "Shown once the page has live dates"}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="rt-field__hint">The total is worked out as learners see it: the cheapest date with the licence fee, up to the dearest with first aid and the fee. Costs typed here are listed but not added to it.</p>
        {(!d.firstAid || !d.licenceFee) && (
          <div className="rt-pws-gx__quick">
            {!d.firstAid && <button type="button" className="rt-pws-gx__pill" onClick={() => set({ firstAid: { label: "Emergency First Aid at Work (if needed)" } })}><Plus /> First aid row</button>}
            {!d.licenceFee && <button type="button" className="rt-pws-gx__pill" onClick={() => set({ licenceFee: { label: "", fee: fees[0]?.key || "" } })}><Plus /> Licence fee row</button>}
          </div>
        )}
      </div>
      <Text id="g-note" label="Note" area rows={2} max={400} value={d.note} onChange={(v) => set({ note: v })} errors={errors} clear={clear} />
    </>
  );
}

function CareersEditor({ d, set, errors, clear }) {
  return (
    <>
      <Text id="g-title" label="Heading" required max={120} value={d.title} onChange={(v) => set({ title: v })} errors={errors} clear={clear} />
      <Text id="g-text" label="Text" required area rows={3} max={800} value={d.text} onChange={(v) => set({ text: v })} errors={errors} clear={clear} />
      <TagInput id="g-areas" label="Areas of work" items={d.areas} onChange={(v) => set({ areas: v })} max={120} most={12} placeholder="Type an area, then press Enter" />
      <Text id="g-roles" label="Roles" area rows={2} max={400} value={d.roles} onChange={(v) => set({ roles: v })} errors={errors} clear={clear} />
      <div className="rt-pws-gx__pair">
        <Text id="g-cta" label="Link words" max={40} value={d.cta} onChange={(v) => set({ cta: v })} errors={errors} clear={clear} />
        <Text id="g-href" label="Link address" max={200} value={d.href} onChange={(v) => set({ href: v })} errors={errors} clear={clear} placeholder="/security-jobs" />
      </div>
    </>
  );
}
