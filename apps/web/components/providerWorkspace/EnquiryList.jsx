"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import CataloguePagination from "@/components/courses/CataloguePagination";
import DateField from "@/components/admin/DateField";
import { ColWidths, Empty, Pill, RowMenu, Search } from "@/components/admin/adminParts";
import { Loading, ToolSelect, getQuery, setQuery } from "./providerParts";
import { formatOrderDay } from "./moneyParts";
import { useSettled } from "./ProviderOrders";
import { ErrorState } from "@/components/states/States";
import { enquiryWords as w } from "@/data/enquiries";
import { useFromLink } from "@/lib/backLink";

// Team training enquiries, newest first, 10 a page: one list for the provider's page and our team's (M5-30, M5-32). `useList(input)` is
// the page's own query (each side's API gives only what it may see) and `base` its address; `none`: the words for a list with nothing
// in it yet. `views`: our team's extra choice (its own enquiries, or the ones passed on), and `showProvider` names who holds each. One
// search box and filters by status, kind, course and day, kept in the address.
const NONE = { status: "", kind: "", course: "", from: "", to: "" };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const realDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "") && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const fromAddress = () => ({
  status: w.statuses[getQuery("status")] ? getQuery("status") : "",
  kind: w.kinds[getQuery("kind")] ? getQuery("kind") : "",
  course: /^\d{1,9}$/.test(getQuery("course") || "") ? getQuery("course") : "",
  from: realDay(getQuery("from")) ? getQuery("from") : "",
  to: realDay(getQuery("to")) ? getQuery("to") : "",
});
const options = (all, map) => [{ value: "", label: all }, ...Object.entries(map).map(([value, label]) => ({ value, label }))];

export default function EnquiryList({ useList, base, none, views = null, showProvider = false }) {
  const link = useFromLink();
  const [q, setQ] = useState("");
  const [f, setF] = useState(NONE);
  const [view, setView] = useState("");
  const [page, setPage] = useState(1);
  const [ready, setReady] = useState(false); // the address is read first, so an address with filters asks once
  const [open, setOpen] = useState(false); // phones: the filters fold behind one button
  useEffect(() => {
    setQ(getQuery("q") || "");
    setF(fromAddress());
    if (views?.some((v) => v.value && v.value === getQuery("view"))) setView(getQuery("view"));
    const n = Number(getQuery("page"));
    if (n > 1) setPage(Math.floor(n));
    setReady(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, from the address
  const term = useSettled(q.trim());
  const dayWrong = Boolean(f.from && f.to && f.from > f.to);
  const query = useList(
    { q: term || undefined, status: f.status || undefined, kind: f.kind || undefined, courseId: f.course ? Number(f.course) : undefined, from: dayWrong ? undefined : f.from || undefined, to: dayWrong ? undefined : f.to || undefined, page, ...(view ? { view } : {}) },
    { enabled: ready, placeholderData: (prev) => prev },
  );
  const goTo = (n) => { setPage(n); setQuery("page", n > 1 ? String(n) : ""); };
  const search = (v) => { setQ(v); setQuery("q", v.trim()); goTo(1); };
  const pick = (k, v) => { setF((x) => ({ ...x, [k]: v })); setQuery(k, v); goTo(1); };
  const pickView = (v) => { setView(v); setQuery("view", v); goTo(1); };
  const clear = () => {
    setQ("");
    setF(NONE);
    ["q", ...Object.keys(NONE)].forEach((k) => setQuery(k, ""));
    goTo(1);
  };

  if (query.error) return <ErrorState onRetry={() => query.refetch()} />;
  if (!query.data) return <Loading rows={2} />;
  const { enquiries, total, any, courses, perPage } = query.data;
  if (!any) return <Empty title={none.title} text={none.text} />;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const count = Object.values(f).filter(Boolean).length;
  const filtered = Boolean(term || count);

  return (
    <div className="rt-acc__stack">
      <div className="rt-cx" role="search" aria-label="Find enquiries">
        <div className={`rt-cx__bar rt-pws-ord__bar${open || dayWrong ? " is-open" : ""}`}>
          <div className="rt-pws-ord__row">
            <Search value={q} onChange={search} label={w.search} />
            <button type="button" className="rt-cx__filters" aria-expanded={open || dayWrong} onClick={() => setOpen((o) => !o)}>
              Filters{count > 0 && <span className="rt-tr__filter-n">{count}</span>}
            </button>
            {views && <ToolSelect id="rt-eq-view" label="Whose" value={view} onChange={pickView} options={views} />}
            <ToolSelect id="rt-eq-status" label="Status" value={f.status} onChange={(v) => pick("status", v)} options={options(w.filters.status, w.statuses)} />
            <ToolSelect id="rt-eq-kind" label="Kind" value={f.kind} onChange={(v) => pick("kind", v)} options={options(w.filters.kind, w.kinds)} />
            {(courses.length > 0 || f.course) && <ToolSelect id="rt-eq-course" label="Course" value={f.course} onChange={(v) => pick("course", v)} options={[{ value: "", label: w.filters.course }, ...courses.map((c) => ({ value: String(c.id), label: c.title }))]} />}
            {filtered && <button type="button" className="rt-cd__link rt-pws-ord__clear" onClick={clear}>Clear filters</button>}
          </div>
          <div className="rt-pws-ord__row -ranges">
            <div className="rt-pws-ord__range -days" role="group" aria-label="Day sent">
              {["from", "to"].map((k) => (
                <div key={k} className="rt-field rt-adm-select -inline">
                  <label htmlFor={`rt-eq-${k}`} className="rt-sr">{w.filters[k]}</label>
                  <DateField id={`rt-eq-${k}`} compact clearable prefix={w.filters[k]} placeholder={w.filters.anyDay} min={k === "to" ? f.from || undefined : undefined} max={k === "from" ? f.to || today() : today()} value={f[k]} onChange={(v) => pick(k, v || "")} invalid={dayWrong} describedBy={dayWrong ? "rt-eq-day-e" : undefined} />
                </div>
              ))}
            </div>
          </div>
        </div>
        {dayWrong && <p className="rt-q__err rt-pws-ord__err" id="rt-eq-day-e">{w.filters.dayWrong}</p>}
      </div>

      <p className="rt-sr" aria-live="polite">{`${total} ${total === 1 ? "enquiry" : "enquiries"}`}</p>
      {enquiries.length ? (
        <div className="rt-acc__card rt-biz__tablecard">
          <table className="rt-biz__table rt-adm-table rt-pws-ord__table">
            <ColWidths widths={["16%", "27%", "26%", "17%", null, "64px"]} />
            <thead>
              <tr>
                <th scope="col">Enquiry</th>
                <th scope="col">From</th>
                <th scope="col">Course</th>
                <th scope="col">Kind</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="rt-sr">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {enquiries.map((e) => (
                <tr key={e.ref}>
                  <td data-label="Enquiry"><Link href={link(`${base}/${e.ref}`)} className="rt-adm-strong">{e.ref}</Link><small>{formatOrderDay(e.at)}</small></td>
                  <td data-label="From">{e.name}{e.company ? `, ${e.company}` : ""}<small>{e.email}</small>{e.phone && <small>{e.phone}</small>}</td>
                  <td data-label="Course">{e.about}</td>
                  <td data-label="Kind">{w.kinds[e.kind]}<small>{e.people ? w.people(e.people) : ""}</small></td>
                  <td data-label="Status"><Pill tone={w.tones[e.status]}>{w.statuses[e.status]}</Pill>{showProvider && e.provider && <small>Passed to {e.provider.name}</small>}</td>
                  <td data-label="Actions">
                    <RowMenu label={`Actions for enquiry ${e.ref}`} items={[
                      { label: "Open enquiry", href: `${base}/${e.ref}` },
                      { label: w.detail.reply, href: replyHref(e) },
                    ]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && <div className="rt-pws-coh__pages"><CataloguePagination page={Math.min(page, pages)} totalPages={pages} hrefFor={(p) => `?page=${p}`} onNavigate={goTo} /></div>}
        </div>
      ) : (
        filtered || !views ? <Empty icon="search" title={w.noMatch} action={filtered ? { label: "Clear filters", onClick: clear } : undefined} /> : <Empty {...views.find((v) => v.value === view)?.none} />
      )}
    </div>
  );
}

/** A reply in the person's own email program, its subject naming the enquiry */
export const replyHref = (e) => `mailto:${encodeURIComponent(e.email).replace("%40", "@")}?subject=${encodeURIComponent(w.detail.subject.replace("{ref}", e.ref).replace("{about}", e.about))}`;
