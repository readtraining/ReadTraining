"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import CataloguePagination from "@/components/courses/CataloguePagination";
import { ErrorState } from "@/components/states/States";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { useProviderAccess } from "@/lib/providerAccess";
import { useFromLink } from "@/lib/backLink";
import { Empty, Loading, getQuery, setQuery } from "./providerParts";
import { formatOrderDay } from "./moneyParts";
import { pence } from "./ProviderOrders";
import NextPayout from "./NextPayout";

// Payouts (M5-24; API provider.money.payouts): the provider's sent payouts, newest first, 10 a page, each with its amount, reference,
// the day it was sent, how (a Stripe transfer to their Stripe account, or a bank transfer from ReadTraining) and the period it covers,
// opening its own page with the bookings inside it. A payout not sent yet is one "Being prepared" line (T4), its amount once approved;
// never our team's reasons. The payout account's words come from its stored state. For the finance roles.
const copy = pw.payoutsPage;
const day = (ymd) => formatOrderDay(`${ymd}T12:00:00Z`);

export default function ProviderPayouts() {
  const { organisationId } = useProviderAccess();
  const link = useFromLink();
  const [page, setPage] = useState(1);
  useEffect(() => { const n = Number(getQuery("page")); if (n > 1) setPage(Math.floor(n)); }, []);
  const query = api.provider.money.payouts.useQuery({ organisationId, page }, { enabled: Boolean(organisationId), placeholderData: (prev) => prev });
  const goTo = (n) => { setPage(n); setQuery("page", n > 1 ? String(n) : ""); };

  if (query.isLoading) return <Loading rows={3} />;
  if (query.error) return <ErrorState title={copy.failed} onRetry={() => query.refetch()} />;
  const { payouts, total, perPage, preparing, accountNeeded } = query.data;
  const pages = Math.max(1, Math.ceil(total / perPage));

  return (
    <div className="rt-acc__stack">
      {/* how much, when and why (M5-25) */}
      <NextPayout />
      {preparing && (
        <div className="rt-acc__notice" role="status">
          <p className="rt-adm-strong">{copy.preparing}</p>
          <p className="rt-acc__note">{preparing.approvedPence ? copy.preparingAmount.replace("{amount}", pence(preparing.approvedPence)) : copy.preparingNote}</p>
          {accountNeeded && <p className="rt-acc__note">{copy.accountNeeded} <Link href={pw.payouts.connect}>{copy.finishSetup}</Link></p>}
        </div>
      )}
      {!payouts.length ? (
        <Empty text={copy.none} />
      ) : (
        <div className="rt-acc__card rt-biz__tablecard">
          <table className="rt-biz__table rt-adm-table">
            <thead>
              <tr>
                <th scope="col">{copy.head.ref}</th>
                <th scope="col">{copy.head.sent}</th>
                <th scope="col">{copy.head.how}</th>
                <th scope="col">{copy.head.period}</th>
                <th scope="col" className="rt-adm-num-cell">{copy.head.amount}</th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((w) => (
                <tr key={w.ref}>
                  <td data-label={copy.head.ref}><Link href={link(`/provider/payouts/${encodeURIComponent(w.ref)}`)} className="rt-adm-strong">{w.ref}</Link><small>{copy.lines.replace("{n}", String(w.lines))}</small></td>
                  <td data-label={copy.head.sent}>{formatOrderDay(w.sentAt)}</td>
                  <td data-label={copy.head.how}>{copy.how[w.kind]}</td>
                  <td data-label={copy.head.period}>{copy.upTo.replace("{date}", day(w.periodEnd))}</td>
                  <td data-label={copy.head.amount} className="rt-adm-num-cell"><b>{pence(w.amountPence)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && <div className="rt-pws-coh__pages"><CataloguePagination page={Math.min(query.data.page ?? page, pages)} totalPages={pages} hrefFor={(p) => `?page=${p}`} onNavigate={goTo} /></div>}
        </div>
      )}
    </div>
  );
}
