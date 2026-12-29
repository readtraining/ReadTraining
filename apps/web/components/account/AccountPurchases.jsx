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
// made by our team, has none: ask us for its paperwork). The Refund column (M5-12; the brief: the student asks from Purchase History
// with a reason) is about the whole booking, from the server's answer per course (`refunds`): see RefundCell.
export default function AccountPurchases() {
  const list = api.me.bookings.purchases.useQuery(undefined, { staleTime: 30_000 });
  const [asking, setAsking] = useState(null); // { booking, course }: the refund pop-up (course null: its choice of course)
  const [said, setSaid] = useState("");
  if (list.isLoading) return <p className="rt-acc__note" role="status">{copy.loading}</p>;
  if (list.error) return <ErrorState title={copy.failed} onRetry={() => list.refetch()} />;
  const purchases = list.data.purchases;
  if (!purchases.length) {
    return <EmptyState large icon="icon-document" headingLevel={2} title={copy.empty.title} text={copy.empty.text} action={{ href: account.dashboard.next.cta.href, label: account.dashboard.next.cta.label }} />;
  }
  const paidWith = (o) => (o.method === "free" ? METHOD.free : [METHOD[o.method], o.walletPence > 0 && o.method !== "wallet" ? METHOD.wallet.toLowerCase() : null].filter(Boolean).join(" and "));

  return (
    <div className="rt-acc__stack">
    {said && <p className="rt-acc__notice -ok" role="status">{said}</p>}
    <RefundDialog open={Boolean(asking)} onClose={() => setAsking(null)} bookingRef={asking?.booking ?? ""} courseRef={asking?.course ?? null} onDone={setSaid} />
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
                <td data-label={copy.columns[2]} className="rt-acc__pc">{o.titles[0]}{o.titles.length > 1 && <small>+ {o.titles.length - 1} more</small>}</td>
                <td data-label={copy.columns[3]}><b>{pounds(o.paidPence)}</b><small>{paidWith(o)}{o.givenPence > 0 ? ` · ${(o.failedRefund ? copy.givenPending : copy.given).replace("{amount}", pounds(o.givenPence))}` : ""}</small></td>
                <td data-label={copy.columns[4]}><span className={`rt-pill rt-acc__status -${tone}`}>{words}</span></td>
                <td data-label={copy.columns[5]}><RefundCell o={o} onAsk={setAsking} /></td>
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
    </div>
  );
}

// A booking's Refund cell, about the whole booking (each course's own state is on its page and in the pop-up's choice): a date the
// provider cancelled waits for the buyer's choice (the user, 29 Dec: its link); "Request a refund" while any course can be asked for
// (one: the pop-up opens on it; several: its choice of course); requests still being decided, counted; otherwise "—" (what was given
// back is under Paid, said once)
function RefundCell({ o, onAsk }) {
  const choosing = o.refunds.find((r) => r.why === "choosing" && r.choicePath);
  if (choosing) return <Link href={choosing.choicePath} className="fb-textlink">{account.refund.chooseDate}<span className="rt-sr"> for {choosing.title}</span></Link>;
  const askable = o.refunds.filter((r) => r.canAsk);
  if (askable.length) {
    return <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => onAsk({ booking: o.ref, course: askable.length === 1 ? askable[0].ref : null })}>{account.refund.button}<span className="rt-sr"> for booking {o.ref}</span></button>;
  }
  const open = o.refunds.filter((r) => r.state === "requested" || r.state === "accepted").length;
  if (open) return open === 1 ? copy.requested.one : copy.requested.many.replace("{n}", open);
  return <><span aria-hidden="true">—</span><span className="rt-sr">{copy.noRefund}</span></>;
}
