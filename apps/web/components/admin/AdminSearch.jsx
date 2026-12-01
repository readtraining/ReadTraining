"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { admin as A } from "@/data/admin";
import { api } from "@/lib/trpc/react";
import { formatPrice } from "@/lib/format";
import { useFromLink } from "@/lib/backLink";
import NavIcon from "./navIcons";

const copy = A.search;
const RECENT_KEY = "rt-adm-recent";
const PER_GROUP = 5;

// The admin's one search, in the home page header's look (HomeSearch): the top bar's search icon, Ctrl+K (⌘K on a Mac) or "/"
// opens it into a rounded box, and a panel under it shows live results as you type: learners, orders, providers, courses and
// coupons first (real records, API admin.students / orders / providers / courses / coupons; each kind only for an admin who can
// open its page), up to five each with "See all" opening its list filtered by the same words, then at most three of the menu's
// pages. Opened with nothing typed it shows the last records opened from it (kept in this browser only). Arrow keys move
// through the results, Enter opens one, Esc closes. `pages` is the sidebar's list.
const readRecent = () => {
  try {
    const v = JSON.parse(window.localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const keepRecent = (r) => {
  try {
    const list = [{ key: r.key, label: r.label, sub: r.sub, href: r.href, icon: r.icon }, ...readRecent().filter((x) => x.key !== r.key)].slice(0, PER_GROUP);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // a browser that keeps nothing just has no recent list
  }
};

// the typed words marked in a result, as the home search does
function marked(text, q) {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return text;
  return <>{text.slice(0, i)}<span className="rt-adm-topfind__hit">{text.slice(i, i + q.length)}</span>{text.slice(i + q.length)}</>;
}

export default function AdminSearch({ pages }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [at, setAt] = useState(0);
  const [recent, setRecent] = useState([]);
  const wrap = useRef(null);
  const input = useRef(null);
  const openBtn = useRef(null);
  const router = useRouter();
  const link = useFromLink();
  const id = useId();

  const close = () => setOpen(false);
  // Escape or the box's own button closes it and puts focus back on the search icon
  const closeToButton = () => {
    setOpen(false);
    requestAnimationFrame(() => openBtn.current?.focus());
  };

  // Ctrl+K / ⌘K anywhere; "/" when not typing in a field
  useEffect(() => {
    const onKey = (e) => {
      const typing = e.target.closest?.("input, textarea, select, [contenteditable=true]");
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") || (e.key === "/" && !typing)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (open) {
      setRecent(readRecent());
      setTimeout(() => input.current?.focus(), 0);
      return;
    }
    setQ("");
    setTerm("");
  }, [open]);
  // a click outside closes it; Escape closes it back to the icon
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => wrap.current && !wrap.current.contains(e.target) && close();
    const onKey = (e) => e.key === "Escape" && closeToButton();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  // the records are looked up once typing pauses
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const look = term.length >= 2;
  // each kind of record only for an admin who can open its page (`pages`: the menu's pages they may open)
  const opens = (key) => pages.some((p) => p.key === key);
  const pageLabel = (key) => pages.find((p) => p.key === key)?.label ?? "";
  const learners = api.admin.students.list.useQuery({ q: term, limit: PER_GROUP }, { enabled: open && look && opens("learners"), staleTime: 30000 });
  const providers = api.admin.providers.list.useQuery({ q: term, limit: PER_GROUP }, { enabled: open && look && opens("providers"), staleTime: 30000 });
  const orders = api.admin.orders.list.useQuery({ q: term, limit: PER_GROUP }, { enabled: open && look && opens("orders"), staleTime: 30000 });
  const coupons = api.admin.coupons.list.useQuery({ q: term }, { enabled: open && look && opens("coupons"), staleTime: 30000 });
  // courses by title, address, number or provider (the catalogue's own search)
  const courses = api.admin.courses.list.useQuery({ q: term }, { enabled: open && look && opens("catalogue"), staleTime: 30000 });

  const needle = q.trim();
  // one kind's results, up to five, then "See all" (its list, filtered by the same words) when there may be more
  const group = (kind, name, rows, more) => {
    if (!look || !opens(kind) || !rows.length) return [];
    const shown = rows.slice(0, PER_GROUP).map((r) => ({ ...r, group: name, icon: kind }));
    return more || rows.length > PER_GROUP
      ? [...shown, { group: name, key: `all-${kind}`, label: copy.seeAll(pageLabel(kind)), href: `${pages.find((p) => p.key === kind).href}?q=${encodeURIComponent(term)}`, all: true }]
      : shown;
  };
  const records = [
    ...group("learners", copy.learners, (learners.data?.students ?? []).map((s) => ({ key: `l-${s.id}`, label: s.name, sub: s.email, href: `/admin/learners/${s.id}` })), (learners.data?.students ?? []).length >= PER_GROUP),
    ...group("orders", copy.orders, (orders.data?.orders ?? []).map((o) => ({ key: `r-${o.id}`, label: `${o.ref} · ${o.buyer.name}`, sub: `${o.course} · ${formatPrice(o.gross)}`, href: `/admin/orders/${o.ref}` })), (orders.data?.orders ?? []).length >= PER_GROUP),
    ...group("providers", copy.providers, (providers.data?.providers ?? []).map((p) => ({ key: `o-${p.id}`, label: p.name, sub: p.owner?.email || A.providers.statuses[p.status], href: `/admin/providers/${p.slug}` })), (providers.data?.providers ?? []).length >= PER_GROUP),
    ...group("catalogue", copy.courses, (courses.data ?? []).map((c) => ({ key: `k-${c.id}`, label: c.title, sub: [c.provider || A.catalogue.kind[c.kind], A.catalogue.statuses[c.status]].filter(Boolean).join(" · "), href: `/admin/catalogue/${c.id}` }))),
    ...group("coupons", copy.coupons, (coupons.data?.coupons ?? []).map((c) => ({ key: `c-${c.id}`, label: c.code, sub: A.coupons.statuses[c.status], href: `/admin/coupons?q=${encodeURIComponent(c.code)}` }))),
  ];
  // the menu's pages last, at most three, for someone typing a page's name
  const pageHits = needle ? pages.filter((p) => p.label.toLowerCase().includes(needle.toLowerCase())).slice(0, 3).map((p) => ({ group: copy.pages, key: `p-${p.key}`, label: p.label, href: p.href, icon: p.key, page: true })) : [];
  const results = needle ? [...records, ...pageHits] : recent.filter((r) => opens(r.icon)).map((r) => ({ ...r, group: copy.recent }));
  const busy = look && (learners.isFetching || providers.isFetching || orders.isFetching || coupons.isFetching || courses.isFetching);
  useEffect(() => setAt(0), [q, results.length]);

  const go = (r) => {
    if (!r.all && !r.page) keepRecent(r);
    setOpen(false);
    router.push(r.page ? r.href : link(r.href));
  };
  const onKey = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, results.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    if (e.key === "Enter" && results[at]) { e.preventDefault(); go(results[at]); }
  };
  useEffect(() => {
    wrap.current?.querySelector(`#${CSS.escape(`${id}-${at}`)}`)?.scrollIntoView({ block: "nearest" });
  }, [at, id]);

  // the panel: results (or the recent ones) while there are any, a line while looking or when nothing matched
  const foot = needle && (busy ? copy.searching : !results.length ? (needle.length === 1 ? copy.more : copy.none(needle)) : "");
  const panel = open && (results.length > 0 || foot);

  return (
    <div className="rt-adm-topfind" ref={wrap}>
      <form className={`rt-adm-topfind__box${open ? " is-open" : ""}`} role="search" onSubmit={(e) => { e.preventDefault(); if (results[at]) go(results[at]); }}>
        <input name="q"
          ref={input}
          type="text"
          role="combobox"
          aria-expanded={Boolean(panel)}
          aria-controls={`${id}-list`}
          aria-activedescendant={panel && results[at] ? `${id}-${at}` : undefined}
          aria-autocomplete="list"
          aria-label={copy.title}
          placeholder={copy.placeholder}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          autoComplete="off"
          spellCheck={false}
          tabIndex={open ? 0 : -1}
        />
        {/* the search icon moves inside the box while it is open; pressing it closes the box */}
        <button type="button" className="rt-adm-topfind__close" onMouseDown={(e) => e.preventDefault()} onClick={closeToButton} aria-label="Close search" tabIndex={open ? 0 : -1}>
          <i className="icon-search text-12" aria-hidden="true"></i>
        </button>
      </form>
      <button ref={openBtn} type="button" className={`rt-hicon text-white rt-adm-topfind__open${open ? " is-hidden" : ""}`} onClick={() => setOpen(true)} aria-label={`${copy.title} (Ctrl K)`} aria-keyshortcuts="Control+K" aria-hidden={open} tabIndex={open ? -1 : 0}>
        <i className="icon-search text-20" aria-hidden="true"></i>
      </button>
      {panel && (
        <div className="rt-adm-topfind__panel" onMouseDown={(e) => e.preventDefault()}>
          <ul className="rt-adm-topfind__list" role="listbox" id={`${id}-list`} aria-label={copy.title}>
            {results.map((r, i) => (
              <React.Fragment key={r.key}>
                {(i === 0 || results[i - 1].group !== r.group) && <li role="presentation" className="rt-adm-topfind__group">{r.group}</li>}
                {r.all ? (
                  <li id={`${id}-${i}`} role="option" aria-selected={i === at} className={`rt-adm-topfind__all${i === at ? " is-on" : ""}`} onMouseMove={() => setAt(i)} onClick={() => go(r)}>
                    {r.label} <i className="icon-arrow-right text-11" aria-hidden="true"></i>
                  </li>
                ) : (
                  <li id={`${id}-${i}`} role="option" aria-selected={i === at} className={`rt-adm-topfind__item${i === at ? " is-on" : ""}`} onMouseMove={() => setAt(i)} onClick={() => go(r)}>
                    <span className="rt-adm-topfind__icon"><NavIcon name={r.icon} /></span>
                    <span className="rt-adm-topfind__text">
                      <span>{marked(r.label, needle)}</span>
                      {r.sub && <small>{marked(r.sub, needle)}</small>}
                    </span>
                  </li>
                )}
              </React.Fragment>
            ))}
          </ul>
          {foot && <p className="rt-adm-topfind__foot" role="status">{foot}</p>}
        </div>
      )}
    </div>
  );
}
