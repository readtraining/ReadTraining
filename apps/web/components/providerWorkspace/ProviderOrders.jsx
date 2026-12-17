"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { formatPrice } from "@/lib/format";
import CataloguePagination from "@/components/courses/CataloguePagination";
import { Empty, Loading, Pill, RowMenu, Search, ToolSelect, getQuery, setQuery } from "./providerParts";
import { ColWidths } from "@/components/admin/adminParts";
import { ErrorState } from "@/components/states/States";
import { formatOrderDay } from "./moneyParts";
import { useProviderAccess } from "@/lib/providerAccess";
import { useFromLink } from "@/lib/backLink";

const copy = pw.orders;
const STATUSES = [{ value: "", label: "All statuses" }, ...Object.entries(copy.statuses).map(([value, label]) => ({ value, label }))];
const CHANNELS = [{ value: "", label: "Anyone" }, { value: "online", label: copy.bookedBy.online }, { value: "staff", label: copy.bookedBy.staff }];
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
// customer name or email) and filters by status and who booked it, kept in the address. Columns: order and date, customer, course
// and its first day, who booked it (M5-07) with how it was paid, the price, status (and a refund asked for or a dispute open). Pending and failed checkouts are never
// listed. `courseId` (the course overview's Orders tab): that course's orders, with the filters kept on the page only.
export default function ProviderOrders({ courseId = null }) {
  const { organisationId } = useProviderAccess();
  const link = useFromLink();
  const inPage = !courseId;
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [channel, setChannel] = useState("");
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false); // phones: the filters fold behind one button, as on Cohorts
  useEffect(() => {
    if (!inPage) return;
    setQ(getQuery("q") || "");
    if (copy.statuses[getQuery("status")]) setStatus(getQuery("status"));
    if (CHANNELS.some((c) => c.value && c.value === getQuery("channel"))) setChannel(getQuery("channel"));
    const n = Number(getQuery("page"));
    if (n > 1) setPage(Math.floor(n));
  }, [inPage]);
  const term = useSettled(q.trim());
  const query = api.provider.orders.list.useQuery(
    { organisationId, q: term || undefined, status: status || undefined, channel: channel || undefined, courseId: courseId || undefined, page },
    { enabled: Boolean(organisationId), placeholderData: (prev) => prev },
  );
  const keep = (k, v) => inPage && setQuery(k, v);
  const goTo = (n) => { setPage(n); keep("page", n > 1 ? String(n) : ""); };
  const search = (v) => { setQ(v); keep("q", v.trim()); goTo(1); };
  const clear = () => {
    setQ("");
    setStatus("");
    setChannel("");
    ["q", "status", "channel"].forEach((k) => keep(k, ""));
    goTo(1);
  };

  if (query.isLoading) return <Loading rows={2} />;
  if (query.error) return <ErrorState onRetry={() => query.refetch()} />;
  const { orders, total, perPage, any } = query.data;
  if (!any) return <Empty title={copy.none.title} text={courseId ? "Orders for this course appear here once learners book." : copy.none.text} />;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const filtered = Boolean(term || status || channel);
  const filterCount = (status ? 1 : 0) + (channel ? 1 : 0);

  return (
    <div className="rt-acc__stack">
      <div className="rt-cx" role="search" aria-label="Find orders">
        <div className={`rt-cx__bar${showFilters ? " is-open" : ""}`}>
          <Search value={q} onChange={search} label="Order number, name or email" />
          <button type="button" className="rt-cx__filters" aria-expanded={showFilters} onClick={() => setShowFilters((o) => !o)}>
            Filters{filterCount > 0 && <span className="rt-tr__filter-n">{filterCount}</span>}
          </button>
          <ToolSelect id={`rt-ord-status${courseId ? "-c" : ""}`} label="Status" value={status} onChange={(v) => { setStatus(v); keep("status", v); goTo(1); }} options={STATUSES} />
          <ToolSelect id={`rt-ord-channel${courseId ? "-c" : ""}`} label="Booked by" value={channel} onChange={(v) => { setChannel(v); keep("channel", v); goTo(1); }} options={CHANNELS} />
          {filtered && <button type="button" className="rt-cd__link" onClick={clear}>Clear filters</button>}
        </div>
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
