"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import CataloguePagination from "@/components/courses/CataloguePagination";
import { ErrorState } from "@/components/states/States";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { useProviderAccess } from "@/lib/providerAccess";
import { useFromLink } from "@/lib/backLink";
import { Empty, Loading, Pill, Tabs, getQuery, setQuery } from "./providerParts";
import { formatOrderDay } from "./moneyParts";
import { pence } from "./ProviderOrders";

// Disputes (M5-21; API provider.disputes.list; the plan §5): the finance roles read their provider's disputes, newest first, 10 a page,
// by status. Read only: evidence goes to our team by email (Q3). Every figure and word is the server's: the money words (disputeMoneyOf,
// the emails' and the order history's too), our evidence date and whether it is close (`dueSoon`, red), the bank's reason and Stripe's
// step (one words map, lib/disputeWords.test.mjs). Stripe's fee shows only when it was charged to this provider.
const copy = pw.disputes;
const H = pw.orders.history;
const STATUSES = ["all", "open", "won", "lost"];
const statusOf = (v) => (STATUSES.includes(v) ? v : "all");
const day = (ymd) => formatOrderDay(`${ymd}T12:00:00Z`);
const fill = (s, v) => Object.entries(v).reduce((t, [k, x]) => t.replace(`{${k}}`, x), s);

export default function ProviderDisputes() {
  const { organisationId } = useProviderAccess();
  const link = useFromLink();
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  useEffect(() => {
    setStatus(statusOf(getQuery("status")));
    const n = Number(getQuery("page"));
    if (n > 1) setPage(Math.floor(n));
  }, []);
  const query = api.provider.disputes.list.useQuery({ organisationId, status, page }, { enabled: Boolean(organisationId), placeholderData: (prev) => prev });
  const pick = (s) => { setStatus(s); setQuery("status", s === "all" ? "" : s); setPage(1); setQuery("page", ""); };
  const goTo = (n) => { setPage(n); setQuery("page", n > 1 ? String(n) : ""); };

  if (query.isLoading) return <Loading rows={3} />;
  if (query.error) return <ErrorState title={copy.failed} onRetry={() => query.refetch()} />;
  const { disputes, counts, perPage } = query.data;
  const pages = Math.max(1, Math.ceil((counts[status] || 0) / perPage));

  return (
    <div className="rt-acc__stack">
      <Tabs tabs={STATUSES.map((s) => ({ key: s, label: copy.statuses[s], count: counts[s] }))} value={status} onChange={pick} label={copy.statusesLabel} />
      <p className="rt-rq-sum">{copy.evidenceNote}</p>
      {!disputes.length ? (
        <Empty text={copy.empty[status]} />
      ) : (
        <div className="rt-acc__card rt-biz__tablecard rt-rq">
          <table className="rt-biz__table rt-adm-table rt-rq-table">
            <thead>
              <tr>
                <th scope="col">{copy.head.order}</th>
                <th scope="col">{copy.head.course}</th>
                <th scope="col" className="rt-adm-num-cell">{copy.head.amount}</th>
                <th scope="col">{copy.head.reason}</th>
                <th scope="col">{copy.head.evidence}</th>
                <th scope="col">{copy.head.status}</th>
              </tr>
            </thead>
            <tbody>
              {disputes.map((d) => (
                <tr key={d.id}>
                  <td data-label={copy.head.order}>
                    <Link href={link(`/provider/orders/${encodeURIComponent(d.ref)}`)} className="rt-adm-strong">{d.ref}</Link>
                    {d.paymentRef && <small>{d.paymentRef}</small>}
                    <small>{fill(H.openedOn, { date: formatOrderDay(d.openedAt) })}</small>
                  </td>
                  <td data-label={copy.head.course}>{d.course}<small>{d.customer}</small></td>
                  <td data-label={copy.head.amount} className="rt-adm-num-cell">
                    <b className="rt-rq-amt">{d.amountPence === 0 ? H.disputeZero : pence(d.amountPence)}</b>
                    {d.feeChargedPence && <small>{fill(copy.fee, { amount: pence(d.feeChargedPence) })}</small>}
                  </td>
                  <td data-label={copy.head.reason}>{d.reason || copy.byHand}</td>
                  <td data-label={copy.head.evidence}>
                    {!d.evidenceBy ? <span className="rt-adm-muted">{copy.noEvidence}</span>
                      : d.evidenceLate ? <b className="rt-rq-late">{copy.evidenceLate}</b>
                        : d.dueSoon ? <b className="rt-rq-late">{fill(copy.evidenceBy, { date: day(d.evidenceBy) })}</b>
                          : <span>{fill(copy.evidenceBy, { date: day(d.evidenceBy) })}</span>}
                  </td>
                  <td data-label={copy.head.status}>
                    <Pill tone={H.disputeTones[d.status]}>{H.disputeStates[d.status] || d.status}</Pill>
                    {d.fromStripe && d.stripeStep && d.status === "open" && <small className="rt-rq-sub">{fill(copy.step, { step: copy.steps[d.stripeStep] || d.stripeStep.replace(/_/g, " ") })}</small>}
                    <small className="rt-rq-note">{d.money}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && <div className="rt-pws-coh__pages"><CataloguePagination page={Math.min(query.data.page ?? page, pages)} totalPages={pages} hrefFor={(p) => `?view=disputes&${status === "all" ? "" : `status=${status}&`}page=${p}`} onNavigate={goTo} /></div>}
        </div>
      )}
    </div>
  );
}
