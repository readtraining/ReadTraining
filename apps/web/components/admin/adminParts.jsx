"use client";

import React from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Toast from "@/components/courses/Toast";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { EmptyState } from "@/components/states/States";
import NavIcon from "./navIcons";
import { admin as A } from "@/data/admin";
import { useFromLink } from "@/lib/backLink";
import { useFitBelow } from "@/lib/fitBelow";
import { useAdminAccess } from "@/lib/adminContext";

// a red * after a required field's label (read out as "required"); optional fields say nothing
export { Req } from "@/components/providerWorkspace/settingsForm";

// Shared bits of the admin pages, all from the site's design system: the account's status pills (.rt-pill .rt-acc__status), the
// filter chips with counts (.rt-tr__filter), the stats strip, the account card (.rt-acc__card) and the business account's table
// (.rt-biz__table). The account, business, admin and provider pages all use these.

// Stats strip, the account and admin dashboards': icon, number, label. `items` is [{ icon, value, label }]; `iconSize` is the
// icon's text size (16, or 18 on the learner and business dashboards). An icon "nav:<name>" is one of the admin's drawn icons.
// An item may have `hint` (a short line under the label, as "Ready to assign") and `href` (the whole card links to that section).
export function Stats({ items, label, iconSize = 16 }) {
  return (
    <ul className="rt-tps__keyfacts rt-acc__stats" aria-label={label}>
      {items.map((s) => {
        const body = (
          <>
            <span className="rt-benefit__icon" aria-hidden="true">{s.icon.startsWith("nav:") ? <NavIcon name={s.icon.slice(4)} /> : <i className={`${s.icon} text-${iconSize}`}></i>}</span>
            <span className="rt-tps__keyfact-text"><strong>{s.value}</strong><span className="rt-sr">, </span><span>{s.label}</span>{s.hint && <small className="rt-acc__stathint">{s.hint}</small>}</span>
          </>
        );
        return (
          <li key={s.label} className={`rt-tps__keyfact${s.href ? " -link" : ""}`}>
            {s.href ? <Link href={s.href} className="rt-acc__statlink">{body}</Link> : body}
          </li>
        );
      })}
    </ul>
  );
}

// A status as the account's pill. Tones: info (purple), ok (green), warn (orange), muted (grey), late (red outline).
const TONE = { info: "confirmed", ok: "completed", warn: "requested", muted: "cancelled", late: "late" };
export const Pill = ({ tone = "info", children }) => <span className={`rt-pill rt-acc__status -${TONE[tone]}`}>{children}</span>;
// A learner's answer to the SIA first aid question (order_delegates.first_aid, decided 12 Dec 2026): their own declaration; the
// provider checks the certificate. Nothing when it wasn't asked (not an SIA classroom course, a package with first aid, an older booking).
// a learner's first aid answer; `booked`: the first aid they bought with the booking (its reference: the provider arranges its date)
export const FirstAidMark = ({ value, booked = null }) => (value === "need" ? <Pill tone="warn">{booked ? `First aid booked · ${booked}` : "Needs first aid"}</Pill> : value === "have" ? <Pill tone="ok">Has a certificate</Pill> : null);

// An action's confirmation ("Credit saved", "Approved: …"): read out by screen readers and shown as the site's toast for a few
// seconds, so a change made from a menu or a sheet is never silent.
export function Said({ text }) {
  // `text`: the words, or { message, error, focus } from an action whose button has gone (a decided refund leaves its list): `error`
  // shows a refusal as one (no tick, longer), `focus` moves the keyboard focus here, so it never falls to the page itself. A new
  // object each time, so the same words twice are said twice.
  const said = text && typeof text === "object" ? text : { message: text || "" };
  const [toast, setToast] = React.useState(null);
  const here = React.useRef(null);
  const done = React.useCallback(() => setToast(null), []);
  React.useEffect(() => {
    if (!said.message) return;
    setToast({ message: said.message, error: Boolean(said.error) });
    if (said.focus) here.current?.focus();
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps -- `said` is made from `text`
  return (
    <>
      {/* focused, it is read out as the focus lands, so it isn't also a live region then (said once, not twice) */}
      <p className="rt-sr" ref={here} tabIndex={-1} aria-live={said.focus ? undefined : "polite"}>{said.message}</p>
      <Toast toast={toast} onDone={done} quiet />
    </>
  );
}

// Sortable tables: `useSort(first)` keeps which column sorts a table and which way (call it with the page's other hooks);
// `sorter.apply(rows, columns)` sorts the rows, where `columns` maps a column key to the value to sort by (a number, a date in
// ms, or text). <SortTh> is that column's header: a button that sorts by it, a second click turns it round, and aria-sort tells
// screen readers. Only for tables that hold every row; paged lists keep the server's order (newest first).
const collator = new Intl.Collator("en-GB", { sensitivity: "base", numeric: true });
export function useSort(first = null) {
  const [sort, setSort] = React.useState(first); // { key, dir: 1 | -1 } or null for the list's own order
  const apply = (rows, columns) => {
    if (!sort || !columns[sort.key]) return rows;
    const value = columns[sort.key];
    return [...rows].sort((a, b) => {
      const x = value(a), y = value(b);
      if (x == null || x === "") return 1;
      if (y == null || y === "") return -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y))) * sort.dir;
    });
  };
  // a number column starts biggest first, a text column A to Z
  const by = (key, numeric = false) => setSort((s) => (s?.key === key ? { key, dir: -s.dir } : { key, dir: numeric ? -1 : 1 }));
  return { sort, by, apply };
}
// A table's column widths, as its first child (a <colgroup>; the header cells stay as they are): each column's usual content plus
// one even gap, so the space between columns comes out the same (set per table from its real content, measured in the browser).
// `null` leaves a column to take what is left (the last one, or the row menu). Phones show the rows as cards, where it does nothing.
export function ColWidths({ widths }) {
  return <colgroup>{widths.map((w, i) => <col key={i} style={w ? { width: w } : undefined} />)}</colgroup>;
}

// `numeric`: sorts largest first (numbers, prices, dates); `right`: a number or price column, header and cells on the right.
export function SortTh({ label, col, sorter, numeric = false, right = false }) {
  const on = sorter.sort?.key === col;
  return (
    <th scope="col" className={right ? "rt-adm-num" : undefined} aria-sort={on ? (sorter.sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" className={`rt-adm-sort${on ? " is-on" : ""}`} onClick={() => sorter.by(col, numeric)}>
        {label}
        <span className="rt-adm-sort__arrow" aria-hidden="true">{on ? (sorter.sort.dir === 1 ? "↑" : "↓") : "↕"}</span>
      </button>
    </th>
  );
}

// Numbered pages for the long lists the server pages and sorts (orders, learners, providers, the activity log). `usePaging(sort)`
// keeps the page, rows a page and the sort (whose `sorter` drives <SortTh>, like useSort's) and mirrors them in the address
// (?page=&size=&sort=&dir=), so a view can be shared and the back button returns to it; `input` is what the list query takes.
// A new sort or page size starts again at page 1; a list whose filters change calls `restart()`.
const SIZES = [25, 50, 100];
export function usePaging(first) {
  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(50);
  const [sort, setSort] = React.useState(first); // { key, dir: 1 | -1 }
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    const n = Number(getQuery("page"));
    const size = Number(getQuery("size"));
    const key = getQuery("sort");
    if (n > 1) setPage(Math.floor(n));
    if (SIZES.includes(size)) setLimit(size);
    if (key) setSort({ key, dir: getQuery("dir") === "asc" ? 1 : -1 });
    setReady(true);
  }, []);
  React.useEffect(() => {
    if (!ready) return;
    setQuery("page", page > 1 ? String(page) : "");
    setQuery("size", limit !== 50 ? String(limit) : "");
    const changed = sort.key !== first.key || sort.dir !== first.dir;
    setQuery("sort", changed ? sort.key : "");
    setQuery("dir", changed ? (sort.dir === 1 ? "asc" : "desc") : "");
  }, [ready, page, limit, sort]); // eslint-disable-line react-hooks/exhaustive-deps -- `first` is a constant
  const by = (key, numeric = false) => {
    setSort((s) => (s.key === key ? { key, dir: -s.dir } : { key, dir: numeric ? -1 : 1 }));
    setPage(1);
  };
  return {
    ready,
    page,
    limit,
    setPage,
    setLimit: (n) => { setLimit(n); setPage(1); },
    restart: () => setPage(1),
    sorter: { sort, by },
    input: { page, limit, sort: sort.key, dir: sort.dir === 1 ? "asc" : "desc" },
  };
}
const count = new Intl.NumberFormat("en-GB");
export function Pager({ paging, total, label = "results" }) {
  if (!total) return null;
  const pages = Math.max(1, Math.ceil(total / paging.limit));
  const from = (paging.page - 1) * paging.limit + 1;
  const to = Math.min(total, paging.page * paging.limit);
  return (
    <nav className="rt-adm-pager" aria-label={`Pages of ${label}`}>
      <p className="rt-adm-pager__count" aria-live="polite">{from > total ? `Page ${paging.page} is empty` : `${count.format(from)} to ${count.format(to)} of ${count.format(total)}`}</p>
      <div className="rt-adm-pager__size">
        <label htmlFor={`rt-pg-${label}`}>Rows</label>
        <FieldSelect id={`rt-pg-${label}`} label="Rows a page" value={String(paging.limit)} onChange={(v) => paging.setLimit(Number(v))} options={SIZES.map((n) => ({ value: String(n), label: String(n) }))} compact />
      </div>
      <div className="rt-adm-pager__nav">
        <button type="button" onClick={() => paging.setPage(1)} disabled={paging.page <= 1} aria-label="First page">«</button>
        <button type="button" onClick={() => paging.setPage(paging.page - 1)} disabled={paging.page <= 1}>Previous</button>
        <span className="rt-adm-pager__where">Page {count.format(Math.min(paging.page, pages))} of {count.format(pages)}</span>
        <button type="button" onClick={() => paging.setPage(paging.page + 1)} disabled={paging.page >= pages}>Next</button>
        <button type="button" onClick={() => paging.setPage(pages)} disabled={paging.page >= pages} aria-label="Last page">»</button>
      </div>
    </nav>
  );
}

// The admin's one empty state: the shared EmptyState, always with an icon and a line saying what to do or what will show
// here. `kind`: "empty" (nothing yet: the page's own menu icon, AdminShell's AdminPage; give `text`), "none" (filters or a
// search found nothing: a magnifier, "Try a different search or filter."), "missing" (a record that isn't there).
export const AdminPage = React.createContext(null);
const EMPTY_TEXT = { none: "Try a different search or filter.", missing: "It may have been deleted, or the link may be wrong." };
export function Empty({ kind = "empty", icon, text, ...rest }) {
  const page = React.useContext(AdminPage);
  const name = icon || (kind === "none" ? "search" : page);
  return <EmptyState {...rest} text={text ?? EMPTY_TEXT[kind]} icon={name ? <NavIcon name={name} /> : undefined} />;
}

// Whether this admin can open an admin page (the menu's page whose address starts the link, data/admin.js nav `permission`), and
// a link to one that is plain text when they can't: a learner's name on an order, say, for Finance, who has no Learners page.
const NAV_ITEMS = A.nav.flatMap((g) => g.items);
export function useOpensPage() {
  const me = useAdminAccess();
  return (href) => {
    const path = href.split(/[?#]/)[0];
    const item = NAV_ITEMS.filter((x) => x.href !== "/admin" && (path === x.href || path.startsWith(`${x.href}/`))).sort((a, b) => b.href.length - a.href.length)[0];
    const need = item?.permission;
    return !need || (Array.isArray(need) ? need : [need]).some((p) => me?.permissions?.includes(p));
  };
}
export function PageLink({ href, className, children, ...rest }) {
  const opens = useOpensPage();
  const link = useFromLink();
  return opens(href) ? <Link href={link(href)} className={className} {...rest}>{children}</Link> : <span className={className}>{children}</span>;
}

// A page's main action (Book for a customer, Create coupon, Invite an admin…), shown at the top right of the page header, in
// line with the title (AdminShell's #rt-adm-actions), wherever in the page it is built, so it keeps the page's own state.
export function HeaderAction({ children }) {
  const [slot, setSlot] = React.useState(null);
  // a provider's staff page has its own slot beside the provider's name (AdminStaffPages' heading); otherwise the page head's
  React.useEffect(() => setSlot(document.getElementById("rt-staff-actions") || document.getElementById("rt-adm-actions")), []);
  return slot ? createPortal(children, slot) : null;
}

// Loading placeholders in the shape of what is coming (never a spinner): a table card's rows, or a record's page (its head card
// and two cards). Hidden from screen readers; the page is marked busy instead.
const bar = (w, h = 14) => <span className="rt-skel rt-skel--line" style={{ width: w, height: h }}></span>;
export function TableSkeleton({ rows = 6 }) {
  return (
    <div className="rt-acc__card rt-adm-skel" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="rt-adm-skel__row">{bar("22%")}{bar("30%")}{bar("16%")}{bar("12%", 22)}</div>
      ))}
    </div>
  );
}
export function DetailSkeleton() {
  return (
    <div className="rt-acc__stack" aria-hidden="true">
      <div className="rt-acc__card rt-adm-skel">{bar(90, 22)}{bar("40%", 28)}{bar("55%")}</div>
      <div className="rt-adm-grid2">
        {[0, 1].map((i) => <div key={i} className="rt-acc__card rt-adm-skel">{bar("35%", 20)}{bar("90%")}{bar("80%")}{bar("70%")}</div>)}
      </div>
    </div>
  );
}

// Tabs as the account's filter chips, each with its count; the chosen tab is pressed. `sections`: the parts of one page
// (Catalogue's Courses / Categories, Site content's tabs) as an underline tab bar, so they never look like a status filter.
export function Tabs({ tabs, value, onChange, label, sections = false }) {
  return (
    <div className={`rt-acc__tabs${sections ? " rt-adm-sections" : ""}`} role="group" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.key} type="button" className={`rt-tr__filter${value === t.key ? " is-on" : ""}`} aria-pressed={value === t.key} onClick={() => onChange(t.key)}>
          {t.label}
          {t.count !== undefined && <span className="rt-tr__filter-n" data-n={t.count}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

// A search box in the site's field style, with a label for screen readers.
export function Search({ value, onChange, label, inputRef }) {
  return (
    <div className="rt-adm-search">
      <i className="icon-search text-14" aria-hidden="true"></i>
      <input type="search" name="search" ref={inputRef} value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} />
    </div>
  );
}

// A row's "…" menu (row actions: View / Move / Edit / Trash, Edit Details / Reschedule / Resit / Notes / Timeline).
// `items`: [{ label, onClick } | { label, href }], `danger` for a destructive item. A real menu: arrow keys move between items,
// Esc closes it and puts focus back on the button, a click outside closes it. Looks like the site's dropdown panel.
// The provider's account menu uses it too: `trigger` replaces the dots, `head` goes above the items, and { group } items label
// the ones after them (`title`: the button's hover name, for an icon-only trigger). An item's `icon` (an icon class) goes before its label. `phone` items show only below 576px (for actions that have their own buttons on wider screens).
export function RowMenu({ label, items, trigger = null, triggerClass = "", head = null, title }) {
  const link = useFromLink(); // a page opened from the menu goes back here (lib/backLink.js)
  const [open, setOpen] = React.useState(false);
  // where the list opens. A ⋯ button (a table row, a card or a list, everywhere alike): beside it, its top in line with the
  // button's, sliding up just enough to stay on screen near the bottom, so it always stays next to its own row (the way desktop
  // and Figma menus open). A named button (the avatar, an "Edit" menu), or a ⋯ with no room on its left: below the button.
  const [place, setPlace] = React.useState({ side: false, shift: 0 });
  const wrap = React.useRef(null);
  const btn = React.useRef(null);
  const list = React.useRef(null);
  const id = React.useId();
  // measured before it is painted, so it never shows in one place and then moves
  React.useLayoutEffect(() => {
    if (!open || !list.current || !btn.current) return;
    const b = btn.current.getBoundingClientRect();
    const w = list.current.offsetWidth;
    const h = list.current.offsetHeight;
    // a ⋯ button (in a table row, a card or a list) opens its menu beside it, the same everywhere; a named button (the avatar,
    // an "Edit" menu) drops its menu below it
    const side = !trigger && b.left - w - 8 >= 8;
    if (!side) return setPlace({ side: false, shift: 0 });
    const barBottom = Math.max(document.querySelector(".rt-adm__top")?.getBoundingClientRect().bottom ?? 0, 0);
    const over = b.top + h - (window.innerHeight - 12); // how far it would run past the bottom of the screen
    setPlace({ side: true, shift: over > 0 ? Math.max(0, Math.min(over, b.top - barBottom - 12)) : 0 });
  }, [open]);
  useFitBelow(list, open, ".rt-adm__top"); // the avatar's menu in the top bar: on a short screen it stops at the screen's bottom and scrolls inside itself (lib/fitBelow.js)
  // the items on show (a `phone` item is hidden on wider screens)
  const shownItems = () => [...(wrap.current?.querySelectorAll('[role="menuitem"]') ?? [])].filter((el) => el.offsetParent !== null);
  React.useEffect(() => {
    if (!open) return;
    shownItems()[0]?.focus({ preventScroll: true }); // the list is placed to be in view; focusing must not scroll the page
    const out = (e) => wrap.current && !wrap.current.contains(e.target) && setOpen(false);
    // Esc closes it wherever focus is (a menu opened with the mouse may not have it inside), and focus goes back to the button
    const esc = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener("pointerdown", out);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", out);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const onKey = (e) => {
    const all = shownItems();
    const i = all.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); all[(i + 1) % all.length]?.focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); all[(i - 1 + all.length) % all.length]?.focus(); }
    if (e.key === "Home") { e.preventDefault(); all[0]?.focus(); }
    if (e.key === "End") { e.preventDefault(); all[all.length - 1]?.focus(); }
    if (e.key === "Tab") setOpen(false);
  };
  const pick = (item) => {
    setOpen(false);
    btn.current?.focus(); // the item's pop-up (Delete, Pause…) returns focus here when it closes
    item.onClick?.();
  };
  return (
    <div className={`rt-rowmenu${open ? " is-open" : ""}`} ref={wrap} onKeyDown={open ? onKey : undefined}>
      <button type="button" ref={btn} className={trigger ? triggerClass : "rt-rowmenu__btn"} title={title} aria-haspopup="menu" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {trigger || <span aria-hidden="true">•••</span>}<span className="rt-sr">{label}</span>
      </button>
      {open && (
        <ul ref={list} className={`rt-rowmenu__list${place.side ? " -side" : ""}`} style={place.shift ? { top: -place.shift } : undefined} role="menu" id={id} aria-label={label}>
          {head && <li role="none" className="rt-rowmenu__head">{head}</li>}
          {items.map((item) => (
            <li key={item.key || item.group || item.label} role="none" className={item.group ? "rt-rowmenu__group" : item.phone ? "rt-rowmenu__phone" : undefined}>
              {item.group ? item.group : item.href
                ? <Link role="menuitem" href={item.newTab ? item.href : link(item.href)} className={item.danger ? "-danger" : undefined} tabIndex={-1} onClick={() => setOpen(false)} {...(item.newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{item.svg}{item.icon && <i className={`${item.icon} text-14`} aria-hidden="true"></i>}{item.label}</Link>
                : <button type="button" role="menuitem" className={item.danger ? "-danger" : undefined} tabIndex={-1} onClick={() => pick(item)}>{item.svg}{item.icon && <i className={`${item.icon} text-14`} aria-hidden="true"></i>}{item.label}</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Keeps a page's tab in the address (?tab=) so a view can be shared and the back button returns to it.
export const setQuery = (key, value) => {
  try {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url);
  } catch {}
};
export const getQuery = (key) => {
  try {
    return new URLSearchParams(window.location.search).get(key);
  } catch {
    return null;
  }
};

// A short date and time, en-GB: "12 Oct, 14:05"
const dt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
export const formatWhen = (ms) => dt.format(new Date(ms));

// What an activity log entry did, in words (data/admin.js); a code without wording yet still reads as words, never as a code
export const actionLabel = (code) => {
  const words = A.activity.actions[code];
  if (words) return words;
  const text = String(code).replace(/[._]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
