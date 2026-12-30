"use client";

import React from "react";
import Link from "next/link";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { useProviderAccess } from "@/lib/providerAccess";
import { useFromLink } from "@/lib/backLink";
import { formatOrderDay } from "./moneyParts";
import { pence } from "./ProviderOrders";

// The next payout (M5-25; API provider.money.next): how much, on which day, and why, from the server's figures (the run's own rule for
// this provider). `compact`: the Dashboard's one-line card with a link to Payouts; otherwise the top of the Payouts page with every
// reason: held back (an open request, a dispute, a refund being checked, money given back since the period ended), in a later payout (with the course's last day), carried,
// earlier payouts being prepared, held payouts, the payout account. For the finance roles only (the caller checks).
const copy = pw.nextPayout;
const day = (ymd) => formatOrderDay(`${ymd}T12:00:00Z`);
// a booking's lines netted: nothing or less to pay reads in words, never a bare minus (the carried line is the real minus)
const money = (p) => (p > 0 ? pence(p) : copy.refundedNothing);

export default function NextPayout({ compact = false }) {
  const { organisationId } = useProviderAccess();
  const link = useFromLink();
  const query = api.provider.money.next.useQuery({ organisationId }, { enabled: Boolean(organisationId) });
  if (query.isLoading || query.error || !query.data) return compact ? null : query.error ? <p className="rt-acc__note">{copy.failed}</p> : null;
  const n = query.data;
  const headline = n.suspended ? copy.suspended : n.willBePaidPence > 0 ? copy.headline.replace("{amount}", pence(n.willBePaidPence)).replace("{day}", day(n.day)) : copy.headlineNone.replace("{day}", day(n.day));
  if (compact) {
    return (
      <section className="rt-acc__card rt-dash__payout" aria-label={copy.title}>
        <p className="rt-adm-strong">{headline}</p>
        <Link href="/provider/payouts" className="fb-textlink">{copy.see}</Link>
      </section>
    );
  }
  return (
    <section className="rt-acc__card" aria-labelledby="rt-np-h">
      <h2 className="rt-acc__h2" id="rt-np-h">{copy.title}</h2>
      <p className="rt-adm-strong">{headline}</p>
      <p className="rt-acc__note">{copy.period.replace("{date}", day(n.periodEnd))}</p>
      {n.accountNeeded && <p className="rt-acc__notice -warn" role="status">{copy.account} <Link href={pw.payouts.connect}>{pw.payoutsPage.finishSetup}</Link></p>}
      {n.accountHeldPence > 0 && <p className="rt-acc__note">{copy.accountHeld.replace("{amount}", pence(n.accountHeldPence))}</p>}
      {n.carriedPence < 0 && <p className="rt-acc__note">{copy.carried.replace("{amount}", pence(-n.carriedPence))}</p>}
      {n.preparing && <p className="rt-acc__note">{n.preparing.approvedPence ? copy.preparingAmount.replace("{amount}", pence(n.preparing.approvedPence)) : copy.preparing}</p>}
      {n.heldPayouts.map((r) => <p key={r} className="rt-acc__note">{copy.heldPayout[r]}</p>)}
      {n.held.length > 0 && (
        <>
          <h3 className="rt-adm-strong rt-np__h">{copy.heldTitle}</h3>
          <ul className="rt-adm-list">
            {n.held.map((x) => (
              <li key={x.ref}><div><Link href={link(`/provider/orders/${encodeURIComponent(x.ref)}`)} className="rt-adm-strong">{x.ref}</Link> {x.course}<small>{x.reason === "changed" && x.day ? copy.heldReasons.changed.replace("{date}", day(x.day)) : copy.heldReasons[x.reason]}</small></div><div className="rt-adm-list__side">{money(x.pence)}</div></li>
            ))}
          </ul>
        </>
      )}
      {n.finishing.length > 0 && (
        <>
          <h3 className="rt-adm-strong rt-np__h">{copy.finishingTitle}</h3>
          <ul className="rt-adm-list">
            {n.finishing.map((x) => (
              <li key={x.ref}><div><Link href={link(`/provider/orders/${encodeURIComponent(x.ref)}`)} className="rt-adm-strong">{x.ref}</Link> {x.course}<small>{copy.finishes.replace("{date}", day(x.lastDay))}</small></div><div className="rt-adm-list__side">{money(x.pence)}</div></li>
            ))}
          </ul>
        </>
      )}
      {n.later.length > 0 && (
        <>
          <h3 className="rt-adm-strong rt-np__h">{copy.laterTitle}</h3>
          <ul className="rt-adm-list">
            {n.later.map((x) => (
              <li key={x.ref}><div><Link href={link(`/provider/orders/${encodeURIComponent(x.ref)}`)} className="rt-adm-strong">{x.ref}</Link> {x.course}<small>{x.lastDay ? copy.finishes.replace("{date}", day(x.lastDay)) : copy.noDate}</small></div><div className="rt-adm-list__side">{money(x.pence)}</div></li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
