"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { formatPrice } from "@/lib/format";
import CataloguePagination from "@/components/courses/CataloguePagination";
import { Empty, Loading, Pill, RowMenu, Search, ToolSelect, getQuery, setQuery } from "./providerParts";
import { ColWidths } from "@/components/admin/adminParts";
import DateField from "@/components/admin/DateField";
import { ErrorState } from "@/components/states/States";
import { formatOrderDay } from "./moneyParts";
import { useProviderAccess } from "@/lib/providerAccess";
import { useFromLink } from "@/lib/backLink";

const copy = pw.orders;
const STATUSES = [{ value: "", label: "All statuses" }, ...Object.entries(copy.statuses).map(([value, label]) => ({ value, label }))];
// the filters (M5-08), each kept in the address under its name; booked: a channel or one of the provider's own members (their id)
const NONE = { status: "", booked: "", method: "", min: "", max: "", from: "", to: "" };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// a day that exists: the pattern and the same day back from the calendar (2026-02-30 is no day, QA F-1)
const realDay = (v) => DAY.test(v || "") && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
// a price typed in pounds ("£85", "85.50", "1,200") as pence; anything else is no price
const toPence = (v) => {
  const t = String(v ?? "").replace(/[£,\s]/g, "");
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : undefined;
};
// what an address may hold for each filter (anything else is ignored)
const fromAddress = () => ({
  status: copy.statuses[getQuery("status")] ? getQuery("status") : "",
  booked: ["online", "staff", "provider"].includes(getQuery("booked")) || ID.test(getQuery("booked") || "") ? getQuery("booked") : "",
  method: copy.methods[getQuery("method")] ? getQuery("method") : "",
  min: toPence(getQuery("min")) != null ? getQuery("min") : "",
  max: toPence(getQuery("max")) != null ? getQuery("max") : "",
  from: realDay(getQuery("from")) ? getQuery("from") : "",
  to: realDay(getQuery("to")) ? getQuery("to") : "",
});
// who booked an order, as the list and the order page say it
export const bookedByOf = (o) => (o.channel === "provider" ? o.bookedByName || copy.bookedBy.former : copy.bookedBy[o.channel]);
export const pence = (n) => formatPrice((Number(n) || 0) / 100);

// what was typed, once the typing has paused (each search is a request)
export function useSettled(value, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

// Orders (M4-35; API provider.orders.list): the provider's real orders, newest first, 10 a page. One search box (order number,
// customer name or email) and filters by status, who booked it, payment, price and booking day (M5-08), kept in the address. Columns: order and date, customer, course
// and its first day, who booked it (M5-07) with how it was paid, the price, status (and a refund asked for or a dispute open). Pending and failed checkouts are never
// listed. `courseId` (the course overview's Orders tab): that course's orders, with the filters kept on the page only.
export default function ProviderOrders({ courseId = null }) {
  const { organisationId } = useProviderAccess();
  const link = useFromLink();
  const inPage = !courseId;
  const [q, setQ] = useState("");
  const [f, setF] = useState(NONE);
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false); // phones: the filters fold behind one button, as on Cohorts
  useEffect(() => {
    if (!inPage) return;
    setQ(getQuery("q") || "");
    setF(fromAddress());
    const n = Number(getQuery("page"));
    if (n > 1) setPage(Math.floor(n));
  }, [inPage]);
  const term = useSettled(q.trim());
  // prices once typing pauses; "from" more than "to" is said under the bar and sends neither
  const minPence = toPence(useSettled(f.min));
  const maxPence = toPence(useSettled(f.max));
  const priceWrong = minPence != null && maxPence != null && minPence > maxPence;
  // a first day after the last (an edited address; the calendars themselves don't allow it): said under the bar, neither sent
  const dayWrong = Boolean(f.from && f.to && f.from > f.to);
  const query = api.provider.orders.list.useQuery(
    {
      organisationId, q: term || undefined, status: f.status || undefined, bookedBy: f.booked || undefined, method: f.method || undefined,
      minPence: priceWrong ? undefined : minPence, maxPence: priceWrong ? undefined : maxPence, from: dayWrong ? undefined : f.from || undefined, to: dayWrong ? undefined : f.to || undefined,
      courseId: courseId || undefined, page,
    },
    { enabled: Boolean(organisationId), placeholderData: (prev) => prev },
  );
  const keep = (k, v) => inPage && setQuery(k, v);
  const goTo = (n) => { setPage(n); keep("page", n > 1 ? String(n) : ""); };
  const search = (v) => { setQ(v); keep("q", v.trim()); goTo(1); };
  const pick = (k, v) => { setF((x) => ({ ...x, [k]: v })); keep(k, v); goTo(1); };
  const clear = () => {
    setQ("");
    setF(NONE);
    ["q", ...Object.keys(NONE)].forEach((k) => keep(k, ""));
    goTo(1);
  };

  if (query.isLoading) return <Loading rows={2} />;
  if (query.error) return <ErrorState onRetry={() => query.refetch()} />;
  const { orders, total, perPage, any } = query.data;
  if (!any) return <Empty title={copy.none.title} text={courseId ? "Orders for this course appear here once learners book." : copy.none.text} />;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const filterCount = Object.values(f).filter(Boolean).length;
  const filtered = Boolean(term || filterCount);
  // only what this provider's orders have (the API's `filters`), and whatever is chosen now
  const offer = query.data.filters;
  // the provider's own members read as part of "Your team" ("Your team: Sam Lee"), so the list never mixes a group with people
  const bookedOptions = [
    { value: "", label: copy.filters.bookedAny },
    ...["online", "staff", "provider"].filter((c) => offer.channels.includes(c) || f.booked === c).map((c) => ({ value: c, label: c === "provider" ? copy.filters.teamAll : copy.bookedBy[c] })),
    ...offer.members.map((m) => ({ value: m.id, label: copy.filters.teamMember.replace("{name}", m.name) })),
  ];
  const methodOptions = [{ value: "", label: copy.filters.paymentAny }, ...Object.keys(copy.methods).filter((m) => offer.methods.includes(m) || f.method === m).map((m) => ({ value: m, label: copy.methods[m] }))];
  const id = (name) => `rt-ord-${name}${courseId ? "-c" : ""}`;
  // phones: a wrong range keeps the folded filters open, and Filters then takes you to the box to change
  const wrongAt = priceWrong ? id("min") : dayWrong ? id("from") : null;
  const open = showFilters || Boolean(wrongAt);
  const toggle = () => (wrongAt ? document.getElementById(wrongAt)?.focus() : setShowFilters((o) => !o));
  const errIds = (on, e) => (on ? id(e) : undefined);
  // a price box: its name stays in the box ("Price from: £85", "Price from: Any" when empty), as the day fields' does
  const priceBox = (k, name) => (
    <label className={`rt-pws-ord__price${priceWrong ? " is-invalid" : ""}`}>
      <b className="rt-pws-ord__pre">{name}:</b>
      {f[k] && <span aria-hidden="true">£</span>}
      <span className="rt-sr"> in pounds</span>
      <input id={id(k)} inputMode="decimal" autoComplete="off" placeholder={copy.filters.any} value={f[k]} onChange={(e) => pick(k, e.target.value.replace(/[£\s]/g, ""))} aria-invalid={priceWrong || undefined} aria-describedby={errIds(priceWrong, "price-e")} />
    </label>
  );

  return (
    <div className="rt-acc__stack">
      <div className="rt-cx" role="search" aria-label="Find orders">
        {/* two rows at every computer width: the search and the three choices, then the two ranges, each pair kept together */}
        <div className={`rt-cx__bar rt-pws-ord__bar${open ? " is-open" : ""}`}>
          <div className="rt-pws-ord__row">
            <Search value={q} onChange={search} label="Order number, name or email" />
            <button type="button" className="rt-cx__filters" aria-expanded={open} onClick={toggle}>
              Filters{filterCount > 0 && <span className="rt-tr__filter-n">{filterCount}</span>}
            </button>
            <ToolSelect id={id("status")} label="Status" value={f.status} onChange={(v) => pick("status", v)} options={STATUSES} />
            <ToolSelect id={id("booked")} label="Booked by" value={f.booked} onChange={(v) => pick("booked", v)} options={bookedOptions} />
            <ToolSelect id={id("method")} label="Payment" value={f.method} onChange={(v) => pick("method", v)} options={methodOptions} />
            {filtered && <button type="button" className="rt-cd__link rt-pws-ord__clear" onClick={clear}>Clear filters</button>}
          </div>
          <div className="rt-pws-ord__row -ranges">
            <div className="rt-pws-ord__range -price" role="group" aria-label="Price">
              {priceBox("min", copy.filters.priceFrom)}
              {priceBox("max", copy.filters.priceTo)}
            </div>
            <div className="rt-pws-ord__range -days" role="group" aria-label="Booking day">
              <div className="rt-field rt-adm-select -inline">
                <label htmlFor={id("from")} className="rt-sr">{copy.filters.bookedFrom}</label>
                <DateField id={id("from")} compact clearable prefix={copy.filters.bookedFrom} placeholder={copy.filters.anyDay} max={f.to || today()} value={f.from} onChange={(v) => pick("from", v || "")} invalid={dayWrong} describedBy={errIds(dayWrong, "day-e")} />
              </div>
              <div className="rt-field rt-adm-select -inline">
                <label htmlFor={id("to")} className="rt-sr">{copy.filters.bookedTo}</label>
                <DateField id={id("to")} compact clearable prefix={copy.filters.bookedTo} placeholder={copy.filters.anyDay} min={f.from || undefined} max={today()} value={f.to} onChange={(v) => pick("to", v || "")} invalid={dayWrong} describedBy={errIds(dayWrong, "day-e")} />
              </div>
            </div>
          </div>
        </div>
        {priceWrong && <p className="rt-q__err rt-pws-ord__err" id={id("price-e")}>{copy.filters.priceWrong}</p>}
        {dayWrong && <p className="rt-q__err rt-pws-ord__err" id={id("day-e")}>{copy.filters.dayWrong}</p>}
      </div>

      <p className="rt-sr" aria-live="polite">{`${total} ${total === 1 ? "order" : "orders"}`}</p>
      {orders.length ? (
        <div className="rt-acc__card rt-biz__tablecard">
          <table className="rt-biz__table rt-adm-table rt-pws-ord__table">
            <ColWidths widths={["15%", "22%", "24%", "15%", "10%", null, "64px"]} />
            <thead>
              <tr>
                <th scope="col">Order</th>
                <th scope="col">Customer</th>
                <th scope="col">Course</th>
                <th scope="col">Booked by</th>
                <th scope="col" className="rt-adm-num">Price</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="rt-sr">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.ref}>
                  <td data-label="Order"><Link href={link(`/provider/orders/${o.ref}`)} className="rt-adm-strong">{o.ref}</Link><small>{formatOrderDay(o.at)}</small></td>
                  <td data-label="Customer">{o.customer.name}<small>{o.customer.company || o.customer.email}</small></td>
                  <td data-label="Course">{o.course.title}<small>{o.startsOn ? `Starts ${formatOrderDay(`${o.startsOn}T12:00:00Z`)}` : "No date"} · {o.quantity} {o.quantity === 1 ? "place" : "places"}</small></td>
                  <td data-label="Booked by">{bookedByOf(o)}<small>{copy.methods[o.method] || ""}</small></td>
                  <td data-label="Price" className="rt-adm-num-cell"><span className="rt-pws-money__num">{pence(o.pricePence)}</span></td>
                  <td data-label="Status">
                    <Pill tone={copy.tones[o.status]}>{copy.statuses[o.status]}</Pill>
                    {o.openRefund && <small className="rt-pws-ord__flag">Refund asked for</small>}
                    {o.openDispute && <small className="rt-pws-ord__flag">Payment disputed</small>}
                  </td>
                  <td data-label="Actions">
                    <RowMenu label={`Actions for order ${o.ref}`} items={[
                      { label: "Order details", href: `/provider/orders/${o.ref}` },
                      ...(o.cohortId ? [{ label: "View cohort", href: `/provider/cohorts/${o.cohortId}` }] : []),
                    ]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && <div className="rt-pws-coh__pages"><CataloguePagination page={Math.min(page, pages)} totalPages={pages} hrefFor={(p) => `?page=${p}`} onNavigate={goTo} /></div>}
        </div>
      ) : (
        <Empty icon="search" title="No orders match these filters" action={{ label: "Clear filters", onClick: clear }} />
      )}
    </div>
  );
}
