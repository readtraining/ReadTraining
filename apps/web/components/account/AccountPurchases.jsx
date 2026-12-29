"use client";

import React, { useState } from "react";
import Link from "next/link";
import { account } from "@/data/account";
import { api } from "@/lib/trpc/react";
import { formatDay, ukDay } from "@/lib/format";
import { METHOD, pounds, purchaseStatus } from "@/lib/myBookings";
import { PrintIcon } from "@/components/businessAccount/BizCertificate";
import { EmptyState, ErrorState } from "@/components/states/States";
import { RefundDialog } from "./RefundRequest";

const copy = account.purchases;

// Purchase history (the client's "Purchase history", M4-42): every booking the person paid for (API me.bookings.purchases; never one
// they are only a learner on), newest first, as a table (cards on phones): the reference, when it was paid, its courses, what was paid
// and how, and its status (Paid, Part refunded, Refunded, Cancelled) with what was given back. Its reference opens its page (as in the
// admin's tables; phones, with no hover, also get View booking on the card); an online booking also has its receipt (a staff booking,
// made by our team, has none: ask us for its paperwork). Request a refund (M5-12) on a row while any of its courses can be asked for
// (the server says so: `refunds`), with the courses whose request is open counted under its status.
export default function AccountPurchases() {
  const list = api.me.bookings.purchases.useQuery(undefined, { staleTime: 30_000 });
  const [asking, setAsking] = useState(null); // the purchase's reference the refund pop-up is for
  const [said, setSaid] = useState("");
  if (list.isLoading) return <p className="rt-acc__note" role="status">{copy.loading}</p>;
  if (list.error) return <ErrorState title={copy.failed} onRetry={() => list.refetch()} />;
  const purchases = list.data.purchases;
  if (!purchases.length) {
    return <EmptyState large icon="icon-document" headingLevel={2} title={copy.empty.title} text={copy.empty.text} action={{ href: account.dashboard.next.cta.href, label: account.dashboard.next.cta.label }} />;
  }
  const paidWith = (o) => (o.method === "free" ? METHOD.free : [METHOD[o.method], o.walletPence > 0 && o.method !== "wallet" ? METHOD.wallet.toLowerCase() : null].filter(Boolean).join(" and "));

  const openCount = (o) => o.refunds.filter((r) => r.state === "requested" || r.state === "accepted").length;

  return (
    <>
    {said && <p className="rt-acc__notice -ok" role="status">{said}</p>}
    <RefundDialog open={Boolean(asking)} onClose={() => setAsking(null)} bookingRef={asking ?? ""} onDone={setSaid} />
    <div className="rt-acc__card rt-biz__tablecard">
      <table className="rt-biz__table rt-acc__purch">
        <thead><tr>{copy.columns.map((c) => <th key={c} scope="col">{c}</th>)}<th scope="col"><span className="rt-sr">Actions</span></th></tr></thead>
        <tbody>
          {purchases.map((o) => {
            const [tone, words] = purchaseStatus(o);
            return (
              <tr key={o.ref}>
                <td data-label={copy.columns[0]}><Link href={`/account/bookings/${o.ref}`} className="rt-biz__name">{o.ref}</Link>{o.staff && <small>{copy.staff}</small>}{o.bookedWith && <small>{copy.bookedWith.replace("{name}", o.bookedWith)}</small>}</td>
                <td data-label={copy.columns[1]}>{formatDay(ukDay(o.at))}</td>
                <td data-label={copy.columns[2]}>{o.titles[0]}{o.titles.length > 1 && <small>+ {o.titles.length - 1} more</small>}</td>
                <td data-label={copy.columns[3]}><b>{pounds(o.paidPence)}</b><small>{paidWith(o)}{o.givenPence > 0 ? ` · ${(o.failedRefund ? copy.givenPending : copy.given).replace("{amount}", pounds(o.givenPence))}` : ""}</small></td>
                <td data-label={copy.columns[4]}>
                  <span className={`rt-pill rt-acc__status -${tone}`}>{words}</span>
                  {openCount(o) > 0 && <small>{account.refund.open.replace("{n}", openCount(o)).replace("{courses}", openCount(o) === 1 ? "course" : "courses")}</small>}
                </td>
                <td className="rt-biz__act">
                  <span className="rt-biz__rowacts">
                    <Link href={`/account/bookings/${o.ref}`} className="fb-textlink rt-acc__phoneonly" tabIndex={-1} aria-hidden="true">{copy.view}</Link>
                    {o.receipt && <Link href={`/account/bookings/${o.ref}/receipt`} className="fb-textlink rt-biz__print"><PrintIcon />{copy.receipt}<span className="rt-sr"> for booking {o.ref}</span></Link>}
                    {/* always after Receipt, in Receipt's own text style, so every row's Receipt sits in the same place (the brief's
                        Step 4: the student asks from Purchase History; the pop-up goes straight to the one course, or asks which) */}
                    {o.refunds.some((r) => r.canAsk) && <button type="button" className="fb-textlink rt-biz__linkbtn" onClick={() => setAsking(o.ref)}>{account.refund.button}<span className="rt-sr"> for booking {o.ref}</span></button>}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </>
  );
}
