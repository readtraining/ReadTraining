"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import CataloguePagination from "@/components/courses/CataloguePagination";
import { ErrorState } from "@/components/states/States";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { useProviderAccess } from "@/lib/providerAccess";
import { useFromLink } from "@/lib/backLink";
import { DayRange } from "./FilterPop";
import { Empty, Loading, Pill, ToolSelect, getQuery, setQuery } from "./providerParts";
import { formatOrderDay } from "./moneyParts";
import { pence } from "./ProviderOrders";

// All refunds (M5-22; API provider.money.refunds): every refund, cancellation and lost dispute on the provider's bookings, from the
// ledger, one line each, for the finance roles. What each gave back to the customer (at the full price) and what it took off the
// earning (more than its share: the card fee isn't given back). Filters by kind, status and day, kept in the address; totals for the
// filter. Every figure is the server's.
const copy = pw.allRefunds;
const KINDS = ["all", "refund", "cancel", "dispute"];
const STATUSES = ["all", "in_progress", "done"];
const pick1 = (v, list) => (list.includes(v) ? v : "all");
const day = (ymd) => formatOrderDay(`${ymd}T12:00:00Z`);

export default function ProviderAllRefunds() {
  const { organisationId } = useProviderAccess();
  const link = useFromLink();
  const [f, setF] = useState({ kind: "all", status: "all", from: "", to: "" });
  const [page, setPage] = useState(1);
  useEffect(() => {
    setF({ kind: pick1(getQuery("kind"), KINDS), status: pick1(getQuery("status"), STATUSES), from: getQuery("from") || "", to: getQuery("to") || "" });
    const n = Number(getQuery("page"));
    if (n > 1) setPage(Math.floor(n));
  }, []);
  const query = api.provider.money.refunds.useQuery({ organisationId, ...f, page }, { enabled: Boolean(organisationId), placeholderData: (prev) => prev });
  const set = (k, v) => { setF((x) => ({ ...x, [k]: v })); setQuery(k, v === "all" ? "" : v); setPage(1); setQuery("page", ""); };
  const setDays = (a, b) => { setF((x) => ({ ...x, from: a, to: b })); setQuery("from", a); setQuery("to", b); setPage(1); setQuery("page", ""); };
  const goTo = (n) => { setPage(n); setQuery("page", n > 1 ? String(n) : ""); };

  if (query.isLoading) return <Loading rows={3} />;
  if (query.error) return <ErrorState title={copy.failed} onRetry={() => query.refetch()} />;
  const { refunds, total, totals, perPage } = query.data;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const filtered = f.kind !== "all" || f.status !== "all" || f.from || f.to;

  return (
    <div className="rt-acc__stack">
      <p className="rt-rq-sum">{copy.lead}</p>
      <div className="rt-pws-ord__filters">
        <ToolSelect named id="rt-ar-kind" label={copy.kindLabel} value={f.kind} onChange={(v) => set("kind", v)} options={KINDS.map((k) => ({ value: k, label: copy.kinds[k] }))} />
        <ToolSelect named id="rt-ar-status" label={copy.statusLabel} value={f.status} onChange={(v) => set("status", v)} options={STATUSES.map((s) => ({ value: s, label: copy.statusFilter[s] }))} />
        <div className="rt-field rt-adm-select -inline">
          <DayRange id="rt-ar-days" from={f.from} to={f.to} words={copy.days} onApply={setDays} />
        </div>
      </div>
      {!refunds.length ? (
        <Empty text={filtered ? copy.noneFiltered : copy.none} />
      ) : (
        <div className="rt-acc__card rt-biz__tablecard rt-rq">
          <p className="rt-acc__note">{copy.totals.replace("{n}", String(total)).replace("{back}", pence(totals.backPence)).replace("{off}", pence(totals.earningOffPence))}</p>
          <table className="rt-biz__table rt-adm-table rt-rq-table">
            <thead>
              <tr>
                <th scope="col">{copy.head.day}</th>
                <th scope="col">{copy.head.order}</th>
                <th scope="col">{copy.head.kind}</th>
                <th scope="col" className="rt-adm-num-cell">{copy.head.back}</th>
                <th scope="col" className="rt-adm-num-cell">{copy.head.off}</th>
                <th scope="col">{copy.head.status}</th>
              </tr>
            </thead>
            <tbody>
              {refunds.map((r) => (
                <tr key={r.id}>
                  <td data-label={copy.head.day}>{day(r.day)}</td>
                  <td data-label={copy.head.order}><Link href={link(`/provider/orders/${encodeURIComponent(r.ref)}`)} className="rt-adm-strong">{r.ref}</Link><small>{r.course}</small></td>
                  <td data-label={copy.head.kind}>{copy.kindsOne[r.kind]}<small>{copy.by[r.by]}</small></td>
                  <td data-label={copy.head.back} className="rt-adm-num-cell">{pence(r.backPence)}</td>
                  <td data-label={copy.head.off} className="rt-adm-num-cell">−{pence(r.earningOffPence)}</td>
                  <td data-label={copy.head.status}><Pill tone={copy.tones[r.status]}>{copy.statuses[r.status]}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && <div className="rt-pws-coh__pages"><CataloguePagination page={Math.min(query.data.page ?? page, pages)} totalPages={pages} hrefFor={(p) => `?view=refunds&page=${p}`} onNavigate={goTo} /></div>}
        </div>
      )}
    </div>
  );
}
