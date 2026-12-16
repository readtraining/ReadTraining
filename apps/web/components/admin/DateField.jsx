"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import Calendar from "react-calendar";

// The site's date field, used instead of the browser's own date box (which follows the browser's language, so it can show
// 10/19/2026): it shows the date the UK way ("Mon 19 Oct 2026") and opens a calendar that starts on Monday. `value` and
// onChange use ISO days ("2026-10-19"); `min`/`max` limit the choice; `clearable` adds "Clear" for optional dates.
// Esc or a click outside closes it, and focus goes back to the field. The calendar floats over the page and any pop-up (placed
// from the field), so a pop-up's scrolling body never cuts it off and nothing beside or under the field moves.
const shown = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const toDate = (iso) => (iso ? new Date(`${iso}T00:00:00Z`) : null);
const toIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const local = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

const Chevron = ({ d }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

// `startView` "decade" opens on the years around 30 years ago (a date of birth), when no date is chosen yet.
export default function DateField({ id, value, onChange, min, max, invalid = false, describedBy, disabled = false, clearable = false, placeholder = "Choose a date", compact = false, startView, prefix }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const btn = useRef(null);
  const pop = useRef(null);
  useEffect(() => {
    if (!open) return;
    const out = (e) => wrap.current && !wrap.current.contains(e.target) && setOpen(false);
    // Esc closes the calendar only (caught first and marked as handled), not the pop-up it sits in: a second Esc does that
    const key = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener("pointerdown", out);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", out);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);

  // placed from the field, inside the pop-up it sits in (and the window): below it when the calendar fits there, otherwise above
  // when it fits there or has more room; lined up with the field's left edge, or its right edge near the right side. It follows the field when anything scrolls or the window changes size,
  // and closes once the field has scrolled out of the window or its pop-up's body.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = pop.current;
      const field = btn.current;
      if (!el || !field) return;
      const r = field.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      if (r.bottom < 0 || r.top > vh) return setOpen(false);
      for (let box = wrap.current?.parentElement; box && box !== document.body; box = box.parentElement) {
        if (getComputedStyle(box).overflowY === "visible") continue;
        const b = box.getBoundingClientRect();
        if (r.bottom < b.top || r.top > b.bottom) return setOpen(false); // scrolled out of its pop-up's body
      }
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      // the edges it stays inside: the pop-up's panel (role dialog) when the field is in one, and always the window
      const panel = wrap.current?.parentElement?.closest('[role="dialog"]')?.getBoundingClientRect();
      const edge = { left: Math.max(8, panel ? panel.left + 8 : 8), right: Math.min(vw - 8, panel ? panel.right - 8 : vw), top: Math.max(8, panel ? panel.top + 8 : 8), bottom: Math.min(vh - 8, panel ? panel.bottom - 8 : vh) };
      const below = edge.bottom - r.bottom - 6;
      const above = r.top - 6 - edge.top;
      const top = h <= below || (h > above && below >= above) ? r.bottom + 6 : r.top - 6 - h;
      // lined up with the field's left edge, or with its right edge when that would cross the right edge (the coupon's Last day)
      const left = Math.max(edge.left, r.left + w <= edge.right ? r.left : Math.min(r.right, edge.right) - w);
      el.style.top = `${Math.max(8, top)}px`;
      el.style.left = `${left}px`;
      // a box with a transform around the field would move a fixed calendar with it: correct by where it really landed
      const got = el.getBoundingClientRect();
      if (Math.abs(got.left - left) > 0.5 || Math.abs(got.top - Math.max(8, top)) > 0.5) {
        el.style.left = `${left - (got.left - left)}px`;
        el.style.top = `${Math.max(8, top) - (got.top - Math.max(8, top))}px`;
      }
    };
    place();
    let frame = 0;
    const follow = (e) => {
      if (e?.target && pop.current?.contains(e.target)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    // the calendar's height changes with its view (a month of six weeks, the year and decade grids)
    const sized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => follow());
    if (sized && pop.current) sized.observe(pop.current);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      sized?.disconnect();
    };
  }, [open]);
  const pick = (d) => {
    onChange(toIso(d));
    setOpen(false);
    btn.current?.focus();
  };

  return (
    <div className={`rt-datefield${compact ? " -compact" : ""}${open ? " is-open" : ""}`} ref={wrap}>
      <button type="button" id={id} ref={btn} className="rt-datefield__btn" onClick={() => setOpen((o) => !o)} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-invalid={invalid || undefined} aria-describedby={describedBy}>
        <span className={value ? "" : "rt-datefield__placeholder"}>{prefix && <b className="rt-datefield__prefix">{prefix}: </b>}{value ? shown.format(toDate(value)).replace(",", "") : placeholder}</span>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
      </button>
      {open && (
        <div className="rt-datefield__pop" role="dialog" aria-label="Choose a date" ref={pop}>
          <Calendar
            locale="en-GB"
            value={value ? local(value) : null}
            onChange={pick}
            minDate={min ? local(min) : undefined}
            maxDate={max ? local(max) : undefined}
            minDetail="decade"
            defaultView={!value && startView ? startView : undefined}
            defaultActiveStartDate={!value && startView ? new Date(new Date().getFullYear() - 30, 0, 1) : undefined}
            next2Label={null}
            prev2Label={null}
            prevLabel={<Chevron d="M15 6l-6 6 6 6" />}
            nextLabel={<Chevron d="M9 6l6 6-6 6" />}
            prevAriaLabel="Previous"
            nextAriaLabel="Next"
            navigationAriaLabel="Change the month or year"
            navigationAriaLive="polite"
          />
          {clearable && value && (
            <button type="button" className="rt-cd__link rt-datefield__clear" onClick={() => { onChange(""); setOpen(false); btn.current?.focus(); }}>Clear</button>
          )}
        </div>
      )}
    </div>
  );
}
