"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { formatPrice } from "@/lib/format";
import CataloguePagination from "@/components/courses/CataloguePagination";
import { Empty, Loading, Pill, RowMenu, Search, ToolSelect, getQuery, setQuery } from "./providerParts";
import { ColWidths } from "@/components/admin/adminParts";
import { DayRange, PriceRange, toPence } from "./FilterPop";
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
// what an address may hold for each filter (anything else is ignored, a range the wrong way round too: the price and day panels
// never make one, so only an edited address can)
const fromAddress = () => {
  const min = toPence(getQuery("min")) != null ? getQuery("min") : "";
  const max = toPence(getQuery("max")) != null ? getQuery("max") : "";
  const from = realDay(getQuery("from")) ? getQuery("from") : "";
  const to = realDay(getQuery("to")) ? getQuery("to") : "";
  const priceOk = !(min && max && toPence(min) > toPence(max));
  const daysOk = !(from && to && from > to);
  return {
    status: copy.statuses[getQuery("status")] ? getQuery("status") : "",
    booked: ["online", "staff", "provider"].includes(getQuery("booked")) || ID.test(getQuery("booked") || "") ? getQuery("booked") : "",
    method: copy.methods[getQuery("method")] ? getQuery("method") : "",
    min: priceOk ? min : "",
    max: priceOk ? max : "",
    from: daysOk ? from : "",
    to: daysOk ? to : "",
  };
};
// who booked an order, as the list and the order page say it
export const bookedByOf = (o) => (o.channel === "provider" ? o.bookedByName || copy.bookedBy.former : copy.bookedBy[o.channel]);
export const pence = (n) => formatPrice((Number(n) || 0) / 100);
// an order's status pill, as the list and the order page show it: a refund Stripe couldn't make reads "Refund in progress" instead of
// Refunded or Part refunded until our team settles it (OR-9)
const inProgress = (o) => o.failedRefund && (o.status === "refunded" || o.status === "part_refunded");
export function OrderStatus({ order: o }) {
  // an order taken by phone with a payment link, still waiting for the customer (M5-38)
  if (o.waitingUntil) return <Pill tone={copy.waitingTone}>{copy.waiting}</Pill>;
  if (inProgress(o)) return <Pill tone={copy.inProgress.tone}>{copy.inProgress.label}</Pill>;
  return <Pill tone={copy.tones[o.status]}>{copy.statuses[o.status]}</Pill>;
}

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
// customer name or email) and filters by status, who booked it, payment, price and booking day (M5-08; the two ranges each a
// button with its own panel, FilterPop.jsx), kept in the address. Columns: order and date, customer, course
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
  const query = api.provider.orders.list.useQuery(
    {
      organisationId, q: term || undefined, status: f.status || undefined, bookedBy: f.booked || undefined, method: f.method || undefined,
      minPence: toPence(f.min), maxPence: toPence(f.max), from: f.from || undefined, to: f.to || undefined,
      courseId: courseId || undefined, page,
    },
    { enabled: Boolean(organisationId), placeholderData: (prev) => prev },
  );
  const keep = (k, v) => inPage && setQuery(k, v);
  const goTo = (n) => { setPage(n); keep("page", n > 1 ? String(n) : ""); };
  const search = (v) => { setQ(v); keep("q", v.trim()); goTo(1); };
  const pick = (k, v) => { setF((x) => ({ ...x, [k]: v })); keep(k, v); goTo(1); };
  // a range is set (or cleared) as one, from its panel's Apply
  const pickRange = (a, b, va, vb) => { setF((x) => ({ ...x, [a]: va, [b]: vb })); keep(a, va); keep(b, vb); goTo(1); };
  const clear = () => {
    setQ("");
    setF(NONE);
    ["q", ...Object.keys(NONE)].forEach((k) => keep(k, ""));
    goTo(1);
  };

  // the bar's layout (computers): one row when the search (at least 240px) and the five filters fit; otherwise the search on its
  // own row and the filters under it, every row filled edge to edge, never one left alone: five across, or three then two, or two
  // a row with the last full width. Each filter is at least as wide as the widest one's words (a chosen "Booked 1 Dec – 17 Dec"
  // widens them all), so they read as one set. Worked out again on every change and when the card changes size.
  const bar = useRef(null);
  const [fit, setFit] = useState({ one: true, cell: 160, cols: 5 });
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return undefined;
    const measure = () => {
      if (window.matchMedia("(max-width: 575px)").matches) return; // phones: folded behind Filters, one a line
      // each button's words (its name, when shown, and its value), measured as text so a stretched button never measures wider
      const textOf = (node) => {
        if (!node) return 0;
        const r = document.createRange();
        r.selectNodeContents(node);
        return r.getBoundingClientRect().width;
      };
      const words = [...el.querySelectorAll(".rt-pws-ord__filters .rt-cat-dd__trigger")].map((t) => {
        const pre = t.querySelector(".rt-cat-dd__prefix");
        return Math.ceil(textOf(t.querySelector(".rt-cat-dd__value")) + (pre ? textOf(pre) + 8 : 0));
      });
      const cell = Math.max(150, ...words.map((w) => w + 48)); // the trigger's padding, gap and chevron
      const s = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      const one = room >= 240 + 12 + cell * 5 + 12 * 4;
      const cols = room >= cell * 5 + 12 * 4 ? 5 : room >= cell * 3 + 12 * 2 ? 3 : 2;
      setFit((x) => (x.one === one && x.cell === cell && x.cols === cols ? x : { one, cell, cols }));
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  });

  if (query.isLoading) return <Loading rows={2} />;
  if (query.error) return <ErrorState onRetry={() => query.refetch()} />;
  const { orders, total, perPage, any } = query.data;
  if (!any) return <Empty title={copy.none.title} text={courseId ? "Orders for this course appear here once learners book." : copy.none.text} />;
  const pages = Math.max(1, Math.ceil(total / perPage));
  // a range counts once, however many of its ends are set
  const filterCount = [f.status, f.booked, f.method, f.min || f.max, f.from || f.to].filter(Boolean).length;
  const filtered = Boolean(term || filterCount);
  // only what this provider's orders have (the API's `filters`), and whatever is chosen now
  const offer = query.data.filters;
  // the provider's own members read as part of the team ("Sam Lee (your team)"), so the list never mixes a group with people
  const bookedOptions = [
    { value: "", label: copy.filters.bookedAny },
    ...["online", "staff", "provider"].filter((c) => offer.channels.includes(c) || f.booked === c).map((c) => ({ value: c, label: c === "provider" ? copy.filters.teamAll : copy.bookedBy[c] })),
    ...offer.members.map((m) => ({ value: m.id, label: copy.filters.teamMember.replace("{name}", m.name) })),
  ];
  const methodOptions = [{ value: "", label: copy.filters.paymentAny }, ...Object.keys(copy.methods).filter((m) => offer.methods.includes(m) || f.method === m).map((m) => ({ value: m, label: copy.methods[m] }))];
  const id = (name) => `rt-ord-${name}${courseId ? "-c" : ""}`;
  return (
    <div className="rt-acc__stack">
      {/* the search and five equal filter buttons (one row, or two where the card is narrower); with anything chosen, a line under
          them says how many orders match, with Clear filters; phones fold the filters behind Filters */}
      <div className="rt-cx" role="search" aria-label="Find orders">
        <div ref={bar} className={`rt-cx__bar rt-pws-ord__bar ${fit.one ? "-one" : `-two -c${fit.cols}`}${showFilters ? " is-open" : ""}`} style={{ "--rt-ord-cell": `${fit.cell}px` }}>
          <Search value={q} onChange={search} label="Order number, name or email" />
          <button type="button" className="rt-cx__filters" aria-expanded={showFilters} onClick={() => setShowFilters((o) => !o)}>
            Filters{filterCount > 0 && <span className="rt-tr__filter-n">{filterCount}</span>}
          </button>
          <div className="rt-pws-ord__filters">
            <ToolSelect named id={id("status")} label="Status" value={f.status} onChange={(v) => pick("status", v)} options={STATUSES} />
            <ToolSelect named id={id("booked")} label="Booked by" value={f.booked} onChange={(v) => pick("booked", v)} options={bookedOptions} />
            <ToolSelect named id={id("method")} label="Payment method" value={f.method} onChange={(v) => pick("method", v)} options={methodOptions} />
            <div className="rt-field rt-adm-select -inline">
              <PriceRange id={id("price")} min={f.min} max={f.max} words={copy.filters.price} onApply={(a, b) => pickRange("min", "max", a, b)} />
            </div>
            <div className="rt-field rt-adm-select -inline">
              <DayRange id={id("days")} from={f.from} to={f.to} words={copy.filters.days} onApply={(a, b) => pickRange("from", "to", a, b)} />
            </div>
          </div>
        </div>
        {filtered && (
          <div className="rt-pws-ord__result">
            <span>{copy.filters.matching.replace("{n}", total).replace("{orders}", total === 1 ? "order" : "orders")}</span>
            <button type="button" className="rt-cd__link" onClick={clear}>Clear filters</button>
          </div>
        )}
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
                    <OrderStatus order={o} />
                    {/* the customer's own request is the provider's to answer; our team's own refund only says it is in progress (OR-15). In the
                        status system's tones: amber, you must act; blue, waiting on someone else; red, money at risk */}
                    {(o.openRefund === "learner" || (o.openRefund === "ours" && !inProgress(o))) && <small className={`rt-pws-ord__flag ${o.openRefund === "learner" ? "-warning" : "-info"}`}>{o.openRefund === "learner" ? copy.flags.asked : copy.flags.ours}</small>}
                    {o.openDispute && <small className="rt-pws-ord__flag -danger">{copy.flags.disputed}</small>}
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
