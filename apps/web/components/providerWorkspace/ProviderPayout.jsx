"use client";

import React from "react";
import Link from "next/link";
import { ErrorState } from "@/components/states/States";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { useProviderAccess } from "@/lib/providerAccess";
import { useFromLink } from "@/lib/backLink";
import { Empty, Loading } from "./providerParts";
import { formatOrderDay } from "./moneyParts";
import { pence } from "./ProviderOrders";

// One sent payout (M5-24; API provider.money.payout): its amount, reference, day, how it was sent and the period, then the lines
// inside it (each booking's sale, refund, fee or adjustment), adding up to the amount. Not sent, or another provider's: not found.
const copy = pw.payoutsPage;
const day = (ymd) => formatOrderDay(`${ymd}T12:00:00Z`);

export default function ProviderPayout({ payoutRef }) {
  const { organisationId } = useProviderAccess();
  const link = useFromLink();
  const query = api.provider.money.payout.useQuery({ organisationId, ref: payoutRef }, { enabled: Boolean(organisationId), retry: false });
  if (query.isLoading) return <Loading rows={3} />;
  if (query.error) return query.error.data?.code === "NOT_FOUND" ? <Empty title={copy.notFound} text={copy.notFoundText} /> : <ErrorState title={copy.failed} onRetry={() => query.refetch()} />;
  const w = query.data;
  return (
    <div className="rt-acc__stack">
      <section className="rt-acc__card">
        <dl className="rt-adm-dl">
          <div><dt>{copy.head.amount}</dt><dd><b>{pence(w.amountPence)}</b></dd></div>
          <div><dt>{copy.head.sent}</dt><dd>{formatOrderDay(w.sentAt)}</dd></div>
          <div><dt>{copy.head.how}</dt><dd>{copy.how[w.kind]}</dd></div>
          <div><dt>{copy.head.period}</dt><dd>{copy.upTo.replace("{date}", day(w.periodEnd))}</dd></div>
        </dl>
      </section>
      <div className="rt-acc__card rt-biz__tablecard">
        <table className="rt-biz__table rt-adm-table">
          <thead>
            <tr>
              <th scope="col">{pw.transactions.head.date}</th>
              <th scope="col">{copy.head.booking}</th>
              <th scope="col">{pw.transactions.head.type}</th>
              <th scope="col" className="rt-adm-num-cell">{pw.transactions.head.earning}</th>
            </tr>
          </thead>
          <tbody>
            {w.lines.map((l) => (
              <tr key={l.id}>
                <td data-label={pw.transactions.head.date}>{day(l.day)}</td>
                <td data-label={copy.head.booking}>{l.ref ? <><Link href={link(`/provider/orders/${encodeURIComponent(l.ref)}`)} className="rt-adm-strong">{l.ref}</Link><small>{l.course}</small></> : "—"}</td>
                <td data-label={pw.transactions.head.type}>{pw.transactions.typesOne[l.type] || l.type}</td>
                <td data-label={pw.transactions.head.earning} className="rt-adm-num-cell">{pence(l.earningPence)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row" colSpan={3}>{copy.total}</th><td className="rt-adm-num-cell"><b>{pence(w.totalPence)}</b></td></tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
