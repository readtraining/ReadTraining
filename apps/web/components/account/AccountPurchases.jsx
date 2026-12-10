"use client";

import React from "react";
import Link from "next/link";
import { account } from "@/data/account";
import { api } from "@/lib/trpc/react";
import { formatDay } from "@/lib/format";
import { METHOD, PURCHASE_STATUS, pounds } from "@/lib/myBookings";
import { PrintIcon } from "@/components/businessAccount/BizCertificate";
import { EmptyState, ErrorState } from "@/components/states/States";

const copy = account.purchases;
const ukDay = (at) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(at));

// Purchase history (the client's "Purchase history", M4-42): every booking the person paid for (API me.bookings.purchases; never one
// they are only a learner on), newest first, as a table (cards on phones): the reference, when it was paid, its courses, what was paid
// and how, and its status (Paid, Part refunded, Refunded, Cancelled) with what was given back. Its reference opens its page (as in the
// admin's tables; phones, with no hover, also get View booking on the card); an online booking also has its receipt (a staff booking,
// made by our team, has none: ask us for its paperwork).
export default function AccountPurchases() {
  const list = api.me.bookings.purchases.useQuery(undefined, { staleTime: 30_000 });
  if (list.isLoading) return <p className="rt-acc__note" role="status">{copy.loading}</p>;
  if (list.error) return <ErrorState title={copy.failed} onRetry={() => list.refetch()} />;
  const purchases = list.data.purchases;
  if (!purchases.length) {
    return <EmptyState large icon="icon-document" headingLevel={2} title={copy.empty.title} text={copy.empty.text} action={{ href: account.dashboard.next.cta.href, label: account.dashboard.next.cta.label }} />;
  }
  const paidWith = (o) => (o.method === "free" ? METHOD.free : [METHOD[o.method], o.walletPence > 0 && o.method !== "wallet" ? METHOD.wallet.toLowerCase() : null].filter(Boolean).join(" and "));

  return (
    <div className="rt-acc__card rt-biz__tablecard">
      <table className="rt-biz__table rt-acc__purch">
        <thead><tr>{copy.columns.map((c) => <th key={c} scope="col">{c}</th>)}<th scope="col"><span className="rt-sr">Actions</span></th></tr></thead>
        <tbody>
          {purchases.map((o) => {
            const [tone, words] = PURCHASE_STATUS[o.status] || PURCHASE_STATUS.paid;
            return (
              <tr key={o.ref}>
                <td data-label={copy.columns[0]}><Link href={`/account/bookings/${o.ref}`} className="rt-biz__name">{o.ref}</Link>{!o.online && <small>{copy.staff}</small>}</td>
                <td data-label={copy.columns[1]}>{formatDay(ukDay(o.at))}</td>
                <td data-label={copy.columns[2]}>{o.titles[0]}{o.titles.length > 1 && <small>+ {o.titles.length - 1} more</small>}</td>
                <td data-label={copy.columns[3]}><b>{pounds(o.paidPence)}</b><small>{paidWith(o)}{o.givenPence > 0 ? ` · ${pounds(o.givenPence)} refunded` : ""}</small></td>
                <td data-label={copy.columns[4]}><span className={`rt-pill rt-acc__status -${tone}`}>{words}</span></td>
                <td className="rt-biz__act">
                  <span className="rt-biz__rowacts">
                    <Link href={`/account/bookings/${o.ref}`} className="fb-textlink rt-acc__phoneonly" tabIndex={-1} aria-hidden="true">{copy.view}</Link>
                    {o.receipt && <Link href={`/account/bookings/${o.ref}/receipt`} className="fb-textlink rt-biz__print"><PrintIcon />{copy.receipt}<span className="rt-sr"> for booking {o.ref}</span></Link>}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
