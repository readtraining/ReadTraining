"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import DateField from "@/components/admin/DateField";

// A filter that opens a small panel instead of a list (a price range, a range of days): it wears the toolbar dropdowns' own
// look (FieldSelect compact: the same trigger, panel, and bottom sheet on phones), so a filter bar reads as one row of equal
// buttons. Opens on click or tap only; Escape or a click outside closes it (Escape inside an open calendar closes the calendar
// first); the panel opens to the right of its button when that fits inside its bar, otherwise from its right edge. It is a
// disclosure (the button's aria-expanded), not a dialog: a day field's calendar inside it keeps to the window's edges.
// `children(close)` is the panel's body.
export function FilterPop({ id, label, text, children }) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(0); // each opening starts the panel afresh from what is applied (it stays shown as it fades out)
  const [toRight, setToRight] = useState(true);
  const root = useRef(null);
  const btn = useRef(null);
  const uid = useId();
  const close = (focus = true) => {
    setOpen(false);
    if (focus) btn.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const out = (e) => root.current && !root.current.contains(e.target) && close(false);
    const key = (e) => {
      if (e.key !== "Escape" || root.current?.querySelector(".rt-datefield.is-open")) return;
      e.preventDefault();
      close();
    };
    document.addEventListener("pointerdown", out);
    document.addEventListener("keydown", key, true);
    // which way it opens, as the dropdowns beside it work it out: rightwards unless that would pass its bar's (or the window's) edge
    const r = root.current.getBoundingClientRect();
    const panel = root.current.querySelector(".rt-cat-dd__panel");
    const bar = root.current.parentElement?.closest(".rt-cx__bar, .rt-cx");
    const edge = Math.min(document.documentElement.clientWidth - 8, bar ? bar.getBoundingClientRect().right : Infinity);
    setToRight(r.left + Math.max(panel?.offsetWidth || 0, r.width) <= edge);
    // the panel's first field takes the focus (a phone's sheet too), so it can be typed into at once
    const first = panel?.querySelector("input, button:not(.rt-cat-dd__x)");
    setTimeout(() => first?.focus(), 0);
    return () => {
      document.removeEventListener("pointerdown", out);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);

  return (
    <div ref={root} className={`rt-cat-dd rt-field-dd -compact rt-fpop${open ? " is-open" : ""}${toRight ? " -to-right" : ""}`}>
      <button type="button" ref={btn} id={id} className="rt-cat-dd__trigger" aria-expanded={open} aria-controls={`${uid}-panel`} aria-label={`${label}: ${text}`} onClick={() => (open ? close(false) : (setOpened((n) => n + 1), setOpen(true)))}>
        <span className="rt-cat-dd__value">{text}</span>
        <i className="icon-chevron-down text-9 rt-cat-dd__chevron" aria-hidden="true"></i>
      </button>
      <div className="rt-cat-dd__backdrop" onClick={() => close(false)}></div>
      <div className="rt-cat-dd__panel rt-fpop__panel" id={`${uid}-panel`} role="group" aria-label={label} aria-hidden={!open}>
        <div className="rt-cat-dd__head">
          <strong>{label}</strong>
          <button type="button" className="rt-cat-dd__x" onClick={() => close()} aria-label="Close"><i className="icon-close text-12" aria-hidden="true"></i></button>
        </div>
        {opened > 0 && <React.Fragment key={opened}>{children(close)}</React.Fragment>}
      </div>
    </div>
  );
}

// ---- a price range in pounds (the address keeps what was typed; the list asks in pence) --------------------------------------
// "£85", "85.50", "1,200" as pence; anything else is no price, and so is anything above the most the list takes (£1,000,000:
// the server ignores a higher one, which would quietly show every order)
export const MAX_PENCE = 100000000;
export const toPence = (v) => {
  const t = String(v ?? "").replace(/[£,\s]/g, "");
  const p = /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : undefined;
  return p != null && p <= MAX_PENCE ? p : undefined;
};
const tooMuch = (v) => {
  const t = String(v ?? "").replace(/[£,\s]/g, "");
  return /^\d+(\.\d{1,2})?$/.test(t) && Math.round(Number(t) * 100) > MAX_PENCE;
};
const pounds = (v) => {
  const p = toPence(v);
  return p == null ? "" : `£${(p / 100).toLocaleString("en-GB", { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
};
export const priceText = (min, max, words) => (min && max ? `${pounds(min)} – ${pounds(max)}` : min ? words.from.replace("{amount}", pounds(min)) : max ? words.upTo.replace("{amount}", pounds(max)) : words.any);

export function PriceRange({ id, min, max, onApply, words }) {
  return (
    <FilterPop id={id} label={words.label} text={priceText(min, max, words)}>
      {(close) => <PriceForm id={id} min={min} max={max} words={words} onApply={(a, b) => { onApply(a, b); close(); }} />}
    </FilterPop>
  );
}
function PriceForm({ id, min, max, words, onApply }) {
  const [v, setV] = useState({ min, max });
  const [err, setErr] = useState(null); // { field: "min" | "max", text, both }
  const form = useRef(null);
  const apply = (e) => {
    e.preventDefault();
    const a = v.min.trim();
    const b = v.max.trim();
    const big = tooMuch(a) ? "min" : tooMuch(b) ? "max" : null;
    if (big) return fail(big, words.tooMuch);
    const wrong = a && toPence(a) == null ? "min" : b && toPence(b) == null ? "max" : null;
    if (wrong) return fail(wrong, words.notAmount);
    if (a && b && toPence(a) > toPence(b)) return fail("min", words.wrong, true);
    onApply(a, b);
  };
  const fail = (field, text, both = false) => {
    setErr({ field, text, both });
    form.current?.querySelector(`#${id}-${field}`)?.focus();
  };
  const box = (k, name) => (
    <div className="rt-fpop__field">
      <label htmlFor={`${id}-${k}`}>{name}</label>
      <div className="rt-fpop__money">
        <span aria-hidden="true">£</span>
        <input id={`${id}-${k}`} inputMode="decimal" autoComplete="off" placeholder={words.anyBox} value={v[k]} onChange={(e) => { setV((x) => ({ ...x, [k]: e.target.value.replace(/[£\s]/g, "") })); setErr(null); }} aria-invalid={Boolean(err && (err.field === k || err.both)) || undefined} aria-describedby={err ? `${id}-err` : undefined} />
      </div>
    </div>
  );
  return (
    <form className="rt-fpop__body" ref={form} noValidate onSubmit={apply}>
      <div className="rt-fpop__pair">
        {box("min", words.min)}
        {box("max", words.max)}
      </div>
      {err && <p className="rt-q__err" id={`${id}-err`}>{err.text}</p>}
      <div className="rt-fpop__foot">
        {(min || max) ? <button type="button" className="rt-cd__link" onClick={() => onApply("", "")}>{words.clear}</button> : <span />}
        <button type="submit" className="button -sm -purple-1 text-white">{words.apply}</button>
      </div>
    </form>
  );
}

// ---- a range of UK days (the booking day): quick choices, or two days from the calendar ----------------------------------------
const DAY_MS = 86400000;
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (day, n) => iso(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS));
export const londonToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
// the quick choices, each a first and last day (in UK days, worked out today)
export function dayPresets() {
  const today = londonToday();
  const firstOfMonth = `${today.slice(0, 8)}01`;
  const lastOfPrev = addDays(firstOfMonth, -1);
  return {
    today: [today, today],
    week: [addDays(today, -6), today],
    month: [firstOfMonth, today],
    lastMonth: [`${lastOfPrev.slice(0, 8)}01`, lastOfPrev],
  };
}
const shortDay = (day) => {
  const d = new Date(`${day}T12:00:00Z`);
  const sameYear = day.slice(0, 4) === londonToday().slice(0, 4);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
};
export function dayText(from, to, words) {
  if (!from && !to) return words.any;
  const preset = Object.entries(dayPresets()).find(([, [a, b]]) => a === from && b === to);
  if (preset) return words.presetsShown[preset[0]];
  if (from && to) return words.between.replace("{from}", shortDay(from)).replace("{to}", shortDay(to));
  return from ? words.since.replace("{day}", shortDay(from)) : words.until.replace("{day}", shortDay(to));
}

export function DayRange({ id, from, to, onApply, words }) {
  return (
    <FilterPop id={id} label={words.label} text={dayText(from, to, words)}>
      {(close) => <DayForm id={id} from={from} to={to} words={words} onApply={(a, b) => { onApply(a, b); close(); }} />}
    </FilterPop>
  );
}
function DayForm({ id, from, to, words, onApply }) {
  const [v, setV] = useState({ from, to });
  const presets = dayPresets();
  const today = londonToday();
  const chosen = !from && !to ? "any" : Object.entries(presets).find(([, [a, b]]) => a === from && b === to)?.[0];
  const option = (key, a, b) => (
    <li key={key}>
      <button type="button" className={`rt-cat-dd__option${chosen === key ? " is-active" : ""}`} aria-pressed={chosen === key} onClick={() => onApply(a, b)}>
        <span>{key === "any" ? words.anyOption : words.presets[key]}</span>
        {chosen === key && <i className="icon-check text-10 rt-cat-dd__check" aria-hidden="true"></i>}
      </button>
    </li>
  );
  return (
    <div className="rt-fpop__body">
      <ul className="rt-fpop__presets">
        {option("any", "", "")}
        {Object.entries(presets).map(([k, [a, b]]) => option(k, a, b))}
      </ul>
      <form className="rt-fpop__custom" noValidate onSubmit={(e) => { e.preventDefault(); onApply(v.from, v.to); }}>
        <p className="rt-fpop__sub">{words.custom}</p>
        <div className="rt-fpop__field">
          <label htmlFor={`${id}-from`}>{words.from}</label>
          <DateField id={`${id}-from`} compact clearable placeholder={words.anyDay} max={v.to || today} value={v.from} onChange={(d) => setV((x) => ({ ...x, from: d || "" }))} />
        </div>
        <div className="rt-fpop__field">
          <label htmlFor={`${id}-to`}>{words.to}</label>
          <DateField id={`${id}-to`} compact clearable placeholder={words.anyDay} min={v.from || undefined} max={today} value={v.to} onChange={(d) => setV((x) => ({ ...x, to: d || "" }))} />
        </div>
        <div className="rt-fpop__foot">
          <span />
          <button type="submit" className="button -sm -purple-1 text-white" disabled={!v.from && !v.to}>{words.apply}</button>
        </div>
      </form>
    </div>
  );
}
