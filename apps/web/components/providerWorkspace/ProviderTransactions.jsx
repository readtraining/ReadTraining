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
import { Empty, Loading, ToolSelect, getQuery, setQuery } from "./providerParts";
import { formatOrderDay } from "./moneyParts";
import { pence } from "./ProviderOrders";

// All transactions (M5-23; API provider.money.transactions; lib/providerMoney.mts): every line of the provider's ledger once, in the
// brief's nine columns: type, gross, card fee, net, marketplace fee, your earning, description, booking reference, date. Sales at the
// full price (a ReadTraining discount never lowers the earning); the card fee isn't given back on a refund. 20 a page, newest first,
// by type and day, with the filter's totals. Every figure is the server's; "—" where a line has none (a charge, an adjustment, a payout).
const copy = pw.transactions;
const TYPES = ["all", "purchase", "refund", "cancel", "dispute", "charge", "adjust", "payout"];
const typeOf = (v) => (TYPES.includes(v) ? v : "all");
const day = (ymd) => formatOrderDay(`${ymd}T12:00:00Z`);
const money = (n) => (n === null || n === undefined ? "—" : pence(n));

export default function ProviderTransactions() {
  const { organisationId } = useProviderAccess();
  const link = useFromLink();
  const [f, setF] = useState({ type: "all", from: "", to: "" });
  const [page, setPage] = useState(1);
  useEffect(() => {
    setF({ type: typeOf(getQuery("type")), from: getQuery("from") || "", to: getQuery("to") || "" });
    const n = Number(getQuery("page"));
    if (n > 1) setPage(Math.floor(n));
  }, []);
  const query = api.provider.money.transactions.useQuery({ organisationId, ...f, page }, { enabled: Boolean(organisationId), placeholderData: (prev) => prev });
  const setType = (v) => { setF((x) => ({ ...x, type: v })); setQuery("type", v === "all" ? "" : v); setPage(1); setQuery("page", ""); };
  const setDays = (a, b) => { setF((x) => ({ ...x, from: a, to: b })); setQuery("from", a); setQuery("to", b); setPage(1); setQuery("page", ""); };
  const goTo = (n) => { setPage(n); setQuery("page", n > 1 ? String(n) : ""); };

  if (query.isLoading) return <Loading rows={4} />;
  if (query.error) return <ErrorState title={copy.failed} onRetry={() => query.refetch()} />;
  const { transactions, total, totals, perPage } = query.data;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const filtered = f.type !== "all" || f.from || f.to;

  return (
    <div className="rt-acc__stack">
      <p className="rt-rq-sum">{copy.lead}</p>
      <div className="rt-pws-ord__filters">
        <ToolSelect named id="rt-tx-type" label={copy.typeLabel} value={f.type} onChange={setType} options={TYPES.map((t) => ({ value: t, label: copy.types[t] }))} />
        <div className="rt-field rt-adm-select -inline">
          <DayRange id="rt-tx-days" from={f.from} to={f.to} words={pw.allRefunds.days} onApply={setDays} />
        </div>
      </div>
      {!transactions.length ? (
        <Empty text={filtered ? copy.noneFiltered : copy.none} />
      ) : (
        <div className="rt-acc__card rt-biz__tablecard">
          <table className="rt-biz__table rt-adm-table">
            <thead>
              <tr>
                <th scope="col">{copy.head.type}</th>
                <th scope="col" className="rt-adm-num-cell">{copy.head.gross}</th>
                <th scope="col" className="rt-adm-num-cell">{copy.head.fee}</th>
                <th scope="col" className="rt-adm-num-cell">{copy.head.net}</th>
                <th scope="col" className="rt-adm-num-cell">{copy.head.marketplace}</th>
                <th scope="col" className="rt-adm-num-cell">{copy.head.earning}</th>
                <th scope="col">{copy.head.description}</th>
                <th scope="col">{copy.head.reference}</th>
                <th scope="col">{copy.head.date}</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((t) => (
                <tr key={t.id}>
                  <td data-label={copy.head.type}>{copy.typesOne[t.type]}</td>
                  <td data-label={copy.head.gross} className="rt-adm-num-cell">{money(t.grossPence)}</td>
                  <td data-label={copy.head.fee} className="rt-adm-num-cell">{money(t.feePence)}</td>
                  <td data-label={copy.head.net} className="rt-adm-num-cell">{money(t.netPence)}</td>
                  <td data-label={copy.head.marketplace} className="rt-adm-num-cell">{money(t.marketplaceFeePence)}</td>
                  <td data-label={copy.head.earning} className="rt-adm-num-cell"><b>{money(t.earningPence)}</b></td>
                  <td data-label={copy.head.description}>{t.description}</td>
                  <td data-label={copy.head.reference}>{t.reference && t.type !== "payout" ? <Link href={link(`/provider/orders/${encodeURIComponent(t.reference)}`)}>{t.reference}</Link> : t.reference || "—"}</td>
                  <td data-label={copy.head.date}>{day(t.day)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{copy.totals.replace("{n}", String(total))}</th>
                <td className="rt-adm-num-cell">{pence(totals.grossPence)}</td>
                <td className="rt-adm-num-cell">{pence(totals.feePence)}</td>
                <td className="rt-adm-num-cell">{pence(totals.netPence)}</td>
                <td className="rt-adm-num-cell">{pence(totals.marketplaceFeePence)}</td>
                <td className="rt-adm-num-cell"><b>{pence(totals.earningPence)}</b></td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          </table>
          {pages > 1 && <div className="rt-pws-coh__pages"><CataloguePagination page={Math.min(query.data.page ?? page, pages)} totalPages={pages} hrefFor={(p) => `?page=${p}`} onNavigate={goTo} /></div>}
        </div>
      )}
    </div>
  );
}
