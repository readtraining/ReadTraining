"use client";

import React from "react";
import Link from "next/link";
import { NavIcon } from "@/components/header/navIcons";
import AdminIcon from "@/components/admin/navIcons";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { DetailSkeleton, Pill, TableSkeleton } from "@/components/admin/adminParts";
import { useProviderAccess } from "@/lib/providerAccess";
import { awaitingApproval } from "@readtraining/permissions";
import { pw } from "@/data/providerWorkspace";

// Shared bits of the provider workspace. The pills, tabs, search, address helpers and date-time format are the admin's
// (components/admin/adminParts.jsx), so both work layouts look and behave the same. Added here: the status tones, the loading
// skeleton, the empty state, a toggle switch and a labelled select for toolbars.
// Empty: a list's "nothing here" panel with the page's menu icon (ProviderShell passes it, as AdminShell does), the search icon
// (`icon="search"`) when filters or a search find nothing
export { Empty, FirstAidMark, Pill, Tabs, Search, Stats, RowMenu, setQuery, getQuery, formatWhen } from "@/components/admin/adminParts";

// The status tones, as the admin's (components/admin/AdminStatus.jsx), seen by the provider: ok green (done), info blue (waiting on
// someone else), warn amber (the provider must act), late red (at risk), muted grey (closed or not started).
export const COURSE_TONE = { draft: "muted", pending: "info", changes: "warn", live: "ok", paused: "muted" };
export const COHORT_TONE = { upcoming: "muted", progress: "info", completed: "muted", partial: "warn", certificated: "ok", cancelled: "muted" };
export const ORDER_TONE = { paid: "ok", incomplete: "warn", cancelled: "muted", refunded: "muted", partial: "muted", dispute: "late", lost: "muted" };


// While the records load: grey blocks in the shape of the page (a strip of stats, then cards), not a spinner.
// Loading, in the shape of what is coming (DESIGN-SYSTEM.md section 7): a list's table rows (TableSkeleton), or a record page's head
// card and two cards (`detail`, DetailSkeleton), with Performance's number strip (`stats`) above. The page is marked busy.
export function Loading({ rows = 3, stats = false, detail = false }) {
  return (
    <div className="rt-acc__stack" aria-busy="true" aria-label="Loading">
      {stats && <div className="rt-pws-skel__stats" aria-hidden="true">{[0, 1, 2, 3].map((i) => <span key={i} className="rt-pws-skel__block -stat"></span>)}</div>}
      {detail ? <DetailSkeleton /> : <TableSkeleton rows={Math.max(4, rows * 2)} />}
    </div>
  );
}

// An on/off switch with its label (a real checkbox, so it works with the keyboard and screen readers).
export function Toggle({ id, checked, onChange, label, hint, disabled = false }) {
  return (
    <div className="rt-pws-toggle">
      <input id={id} type="checkbox" role="switch" className="rt-pws-toggle__input" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} aria-describedby={hint ? `${id}-h` : undefined} />
      <label htmlFor={id} className="rt-pws-toggle__label">
        <span className="rt-pws-toggle__track" aria-hidden="true"><span></span></span>
        <span>{label}</span>
      </label>
      {hint && <p className="rt-acc__note rt-pws-toggle__hint" id={`${id}-h`}>{hint}</p>}
    </div>
  );
}

// A select for a toolbar (course, status, date range), labelled for screen readers.
// `named`: once something other than the first ("All…") choice is picked, the button says the filter's name before it
// ("Booked by: Online", "Payment method: Card"), so a short choice still says what it filters
export function ToolSelect({ id, label, value, onChange, options, named = false }) {
  return (
    <div className="rt-field rt-adm-select -inline">
      <label htmlFor={id} className="rt-sr">{label}</label>
      <FieldSelect id={id} label={label} value={value} onChange={onChange} options={options} compact prefix={named && value ? `${label}:` : undefined} />
    </div>
  );
}

// Yes / No (or any two to four choices) as the catalogue's radio style.
// `quietLegend`: the legend is read by screen readers only, where a heading just above already names the choice.
// The ways a course is taught, as cards with their icon (New course and the course editor's main learning option): `options`
// are { value, label, text, disabled }; one is chosen. The fieldset, legend and any error are the caller's.
const WAY_ICON = { classroom: "town", "live-online": "screen", "self-paced": "clock" };
export function WayCards({ name, value, onChange, options, invalid = false }) {
  return (
    <div className="rt-pws-ways">
      {options.map((o) => (
        // the label is the click area and never moves; its face (border, fill, icon, words) shrinks when pressed, so a press on the
        // border or a corner still ends inside the label and selects the card
        <label key={o.value} className={`rt-pws-way${value === o.value ? " is-on" : ""}${o.disabled ? " is-off" : ""}`}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} disabled={o.disabled} onChange={() => onChange(o.value)} aria-invalid={invalid || undefined} />
          <span className="rt-pws-way__face">
            <span className="rt-pws-way__icon" aria-hidden="true"><NavIcon name={WAY_ICON[o.value]} size={20} /></span>
            <b>{o.label}</b>
            {o.text && <small>{o.text}</small>}
          </span>
        </label>
      ))}
    </div>
  );
}

// A button's label that says `working` while busy, the button keeping the width of the longer of the two (so the buttons beside
// it don't move)
export function KeepWidth({ label, busy, working }) {
  return (
    <span className="rt-keepw" data-w={label.length >= working.length ? label : working}>
      <span>{busy ? working : label}</span>
    </span>
  );
}

export function Choice({ name, legend, value, onChange, options, error, hint, quietLegend = false, disabled = false }) {
  const errId = `${name}-e`;
  const hintId = `${name}-h`;
  return (
    <fieldset className="rt-field rt-pws-choice" aria-describedby={[hint && hintId, error && errId].filter(Boolean).join(" ") || undefined}>
      <legend className={quietLegend ? "rt-sr" : undefined}>{legend}</legend>
      {hint && <p className="rt-acc__note" id={hintId}>{hint}</p>}
      {error && <p className="rt-q__err" id={errId}><span className="rt-sr">Error: </span>{error}</p>}
      <div className="rt-pws-choice__row">
        {options.map((o) => (
          <label key={o.value} className="rt-fp__opt rt-pws-choice__opt">
            <input type="radio" className="rt-fp__radio" name={name} value={o.value} checked={value === o.value} disabled={disabled} onChange={() => onChange(o.value)} aria-invalid={error ? true : undefined} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// One of two to four choices as a segmented control (a pill toggle): a light track holding one button per choice, the chosen one
// raised in white (`aria-pressed`). `options` are { value, label, icon } (an icon from the work layouts' set, admin/navIcons.jsx).
// `legend` names the group on screen and to screen readers; `hint` is a line under it (it may change with the choice). onChange
// gets the value, as Choice's does, so a radio group can become one without touching its state. `quietLegend`: the legend is read by
// screen readers only, where a heading just above already names the choice.
export function SegmentedControl({ id, legend, value, onChange, options, hint, disabled = false, quietLegend = false }) {
  return (
    <div className="rt-field rt-seg-field">
      <p className={quietLegend ? "rt-sr" : "rt-seg-field__legend"} id={`${id}-l`}>{legend}</p>
      <div className="rt-seg" role="group" aria-labelledby={`${id}-l`} aria-describedby={hint ? `${id}-h` : undefined}>
        {options.map((o) => (
          <button key={o.value} type="button" className="rt-seg__opt" aria-pressed={value === o.value} disabled={disabled} onClick={() => value !== o.value && onChange(o.value)}>
            {o.icon && <AdminIcon name={o.icon} className="rt-seg__icon" />}
            <span>{o.label}</span>
          </button>
        ))}
      </div>
      {hint && <p className="rt-seg-field__hint" id={`${id}-h`}>{hint}</p>}
    </div>
  );
}

// Two or three larger choices, each a card with a line of explanation (and optional points), for questions that need it
// (course type, performance model, learning option). An option not offered yet carries a `tag` ("Coming later") and is disabled.
export function CardChoice({ name, legend, value, onChange, options, error, hideLegend = false }) {
  const errId = `${name}-e`;
  return (
    <fieldset className="rt-field rt-pws-optcards" aria-describedby={error ? errId : undefined}>
      <legend className={hideLegend ? "rt-sr" : undefined}>{legend}</legend>
      {error && <p className="rt-q__err" id={errId}><span className="rt-sr">Error: </span>{error}</p>}
      <div className="rt-pws-optcards__row">
        {options.map((o) => (
          <label key={o.value} className={`rt-pws-optcard${value === o.value ? " is-on" : ""}${o.disabled ? " is-off" : ""}`}>
            <input type="radio" className="rt-fp__radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} disabled={o.disabled} aria-invalid={error ? true : undefined} />
            <span>
              <b>{o.label}{o.tag && <> <Pill tone="muted">{o.tag}</Pill></>}</b>
              {o.text && <small>{o.text}</small>}
              {o.points && <ul>{o.points.map((p) => <li key={p}><i className="icon-check text-10" aria-hidden="true"></i>{p}</li>)}</ul>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// "Tue 20 Oct" from an ISO day, with its year when it isn't this year ("Wed 20 Oct 2027", as Courses does), so a date years ahead
// never reads as a past one (QA UI-24); and a range from a date-time in ms
const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const dayYearFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const shortDay = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return (d.getUTCFullYear() === new Date().getFullYear() ? dayFmt : dayYearFmt).format(d).replace(",", ""); // the year adds a comma
};
const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
export const formatDay = (ms) => dateFmt.format(new Date(ms));

// The one note for a provider our team hasn't approved yet, on each page where it builds drafts (courses, the editor, New course,
// cohorts, a course's overview, the calendar, venues, price plans; the dashboard's status bar and checklist say it in their own words): what it makes stays private until the approval, and where the
// application is. Not shown to ReadTraining staff, or once the account is approved. `short`: the first sentence only (a pop-up).
export function DraftsPrivateNote({ short = false, className = "" }) {
  const { status, staff } = useProviderAccess();
  if (staff || !awaitingApproval(status)) return null;
  const n = pw.notApproved;
  return (
    <p className={`rt-acc__notice${className ? ` ${className}` : ""}`} role="status">
      <b>{n.note}</b>{!short && <> {n.text} <Link href={n.action.href} className="rt-cd__link">{n.action.label}</Link></>}
    </p>
  );
}

// A link for an action only some roles have (`need`, a permission): shown to them alone, so a page built on the server (a page's
// header button) hides it as the client-side buttons do
export function CanLink({ need, ...props }) {
  const { can } = useProviderAccess();
  return can(need) ? <Link {...props} /> : null;
}
