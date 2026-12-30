"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { account } from "@/data/account";
import { topBar } from "@/data/home";
import { api } from "@/lib/trpc/react";
import { formatDay, formatWeekdayDate, ukDay } from "@/lib/format";
import { METHOD, bookingQuery, calendarFile, courseDays, directionsHref, goingAhead, pounds, purchaseStatus, refundInProgress, statusOf, timeText, venueAddress, whenText, whereText } from "@/lib/myBookings";
import { EmptyState, ErrorState } from "@/components/states/States";
import { contactHref } from "@/lib/forms";
import { includedList } from "@/lib/packages";
import LearnersTable from "./LearnersTable";
import { RefundDialog, RefundState, WithdrawDialog } from "./RefundRequest";

const copy = account.detail;
const rcopy = account.receipt;

// One booking (/account/bookings/<reference>, M4-41/M4-42; API me.bookings.get). The buyer sees the whole booking: its status, each
// course with when, where (directions), the provider, the package, who attends, the joining link and Add to calendar, what was paid
// and how, and the receipt. A learner who didn't buy it sees only their own place on each course, never the price or the others.
// Changing a date goes through us (the contact form with the reference filled in). The buyer asks for a refund on each course (M5-12:
// RefundRequest.jsx; whether they can, and where a request stands, come from the server); `refund` (?refund=) opens it for one course.
// The page (the user, 29 Dec): the booking's summary, a card per course (its refund at the bottom of its own card), one Payment card
// for the whole booking, then Manage your booking with the booking's own actions.
export default function BookingDetail({ reference, from, page = null, refund = null }) {
  const [asking, setAsking] = useState(null); // the course reference the pop-up is for ("all": its course choice)
  const [withdrawing, setWithdrawing] = useState(null);
  const [said, setSaid] = useState("");
  const booking = api.me.bookings.get.useQuery({ ref: reference }, { retry: (n, e) => e?.data?.code !== "NOT_FOUND" && e?.data?.code !== "BAD_REQUEST" && n < 1 });
  // ?refund= opens the pop-up once the booking has loaded, only for its buyer and one of its own courses ("all": the course choice);
  // anyone else's or an unknown reference opens nothing. It opens once: the address loses ?refund= (its other parts kept), so the
  // states read again after sending never reopen it (OR-11)
  const router = useRouter();
  const opened = useRef(false);
  const ownRefunds = booking.data?.money?.refunds;
  useEffect(() => {
    if (opened.current || !refund || !ownRefunds || !(refund === "all" || ownRefunds.some((r) => r.ref === refund))) return;
    opened.current = true;
    setAsking(refund);
    const params = new URLSearchParams(window.location.search);
    params.delete("refund");
    const rest = params.toString();
    router.replace(`${window.location.pathname}${rest ? `?${rest}` : ""}`, { scroll: false });
  }, [refund, ownRefunds, router]);
  if (booking.isLoading) return <p className="rt-acc__note" role="status">{copy.loading}</p>;
  const missing = booking.error && ["NOT_FOUND", "BAD_REQUEST"].includes(booking.error.data?.code);
  if (missing) return <EmptyState large icon="icon-calendar" headingLevel={2} title={copy.notFound.title} text={copy.notFound.text} action={{ href: copy.notFound.cta.href, label: copy.notFound.cta.label }} />;
  if (booking.error) return <ErrorState onRetry={() => booking.refetch()} />;

  const b = booking.data;
  const money = b.money;
  const refundOf = new Map((money?.refunds || []).map((r) => [r.ref, r]));
  const lineOf = new Map((money?.lines || []).map((l) => [l.ref, l]));
  const toCome = b.places.some(goingAhead);
  // back where it was opened from: My learning or Notifications (?from=), a learner who didn't buy it My learning, otherwise
  // Purchase history, on the page it was opened from (?page=)
  const back = from === "notifications" ? ["/account/notifications", copy.backNotifications] : from === "learning" || !money ? ["/account/learning", copy.backLearning] : [`/account/purchases${bookingQuery({ page })}`, copy.back];
  const change = contactHref("booking", { reference: b.ref });
  const tel = topBar.phone.replace(/\s+/g, "");
  const [tone, words] = money ? purchaseStatus(money) : statusOf(b.places[0]);

  return (
    <div className="rt-acc__stack">
      <Link href={back[0]} className="rt-pws__back rt-acc__back"><i className="icon-arrow-left text-10" aria-hidden="true"></i>{back[1]}</Link>

      {said && <p className="rt-acc__notice -ok" role="status">{said}</p>}
      {money && <RefundDialog open={Boolean(asking)} onClose={() => setAsking(null)} bookingRef={b.ref} courseRef={asking === "all" ? null : asking} onDone={setSaid} />}
      <WithdrawDialog refund={withdrawing} onClose={() => setWithdrawing(null)} onDone={setSaid} />

      <section className="rt-acc__card rt-acc__summary" aria-label="Booking summary">
        <div className="rt-acc__sumtop">
          <p className="rt-acc__ref">{copy.booked.replace("{date}", formatDay(ukDay(money ? money.paidAt : b.places[0].bookedAt)))}{money?.buyer.company ? ` · ${money.buyer.company}` : ""}</p>
          <span className={`rt-pill rt-acc__status -${tone}`}>{words}</span>
        </div>
        {!money && <p className="rt-acc__note">{copy.asLearner}</p>}
        {money?.status === "late_refunded" && <p className="rt-acc__note">{money.refundReason ? `${money.refundReason} ${copy.lateRefunded}` : copy.lateRefunded}</p>}
        {money?.givenPence > 0 && <p className="rt-acc__banner -cancelled">{refundNote(money)}</p>}
      </section>

      {b.places.map((p) => <PlaceLine key={p.ref} place={p} line={lineOf.get(p.ref)} refund={refundOf.get(p.ref)} onAsk={() => setAsking(p.ref)} onWithdraw={setWithdrawing} />)}

      {/* what was paid for the whole booking: its own card after the courses (only its buyer sees money) */}
      {money && (
        <section className="rt-acc__card" aria-labelledby="rt-acc-pay-h">
          <h2 className="rt-acc__h2" id="rt-acc-pay-h">{copy.payTitle}</h2>
          <PaymentSummary money={money} />
        </section>
      )}

      <section className="rt-acc__card" aria-labelledby="rt-acc-manage-h">
        <h2 className="rt-acc__h2" id="rt-acc-manage-h">{copy.manage}</h2>
        <div className="rt-acc__actions">
          {/* the booking's own actions, information first: [View receipt] [Request a date change] (a refund is asked on its course) */}
          {money?.receipt && <Link href={`/account/bookings/${b.ref}/receipt${bookingQuery({ from, page })}`} className="button -md -outline-purple-1 text-purple-1">{copy.actions.receipt}</Link>}
          {toCome && <Link href={change} className="button -md -outline-purple-1 text-purple-1">{copy.actions.change}</Link>}
        </div>
        {/* our team's booking with no receipt (a free place; an invoice booking has one, QA STF-2) */}
        {money && money.staff && !money.receipt && <p className="rt-acc__note">{copy.staffBooking}</p>}
        {/* taken by the provider by phone (M5-37): who it was with, and why a free place has no receipt */}
        {money?.bookedWith && <p className="rt-acc__note">{(money.receipt ? copy.providerBooking : copy.providerFree).replace("{name}", money.bookedWith)}</p>}
        <p className="rt-acc__note">
          {copy.help.text} <a href={`tel:${tel}`}>{topBar.phone}</a> {copy.help.or} <Link href={change}>{copy.help.message}</Link>.
        </p>
      </section>
    </div>
  );
}

// one course of the booking, as its own card: its date as it stands, where, who attends, for the buyer what was paid for it, and at
// the bottom its refund (the button while the server says it can be asked, otherwise where its request stands, as a notice)
function PlaceLine({ place: p, line, refund, onAsk, onWithdraw }) {
  const [tone, words] = statusOf(p);
  const time = timeText(p);
  const days = courseDays(p);
  const toCome = goingAhead(p);
  const ics = toCome ? calendarFile(p) : null;
  const map = toCome ? directionsHref(p.venue) : null;
  return (
    <section className="rt-acc__card" aria-labelledby={`rt-acc-c-${p.ref}`}>
      <div className="rt-acc__linetop">
        <h2 className="rt-acc__h3" id={`rt-acc-c-${p.ref}`}>{p.href ? <Link href={p.href}>{p.title}</Link> : p.title}</h2>
        {/* the buyer sees what they paid, and a cancelled or refunded course (or one whose refund is still in progress) says so beside it */}
        {line ? (
          <span className="rt-acc__linestatus">
            {(tone === "cancelled" || refundInProgress(p)) && <span className={`rt-pill rt-acc__status -${tone}`}>{words}</span>}
            <strong>{pounds(line.paidPence)}</strong>
          </span>
        ) : <span className={`rt-pill rt-acc__status -${tone}`}>{words}</span>}
      </div>
      <ul className="rt-bk__facts">
        <li><i className="icon-calendar" aria-hidden="true"></i><span>{whenText(p)}{time && time !== "Times vary by day" ? ` · ${time}` : ""}</span></li>
        <li><i className="icon-location" aria-hidden="true"></i><span>{p.venue ? venueAddress(p.venue) : whereText(p)}</span></li>
        <li><i className="icon-person-3" aria-hidden="true"></i><span>Provided by {p.providerHref ? <Link href={p.providerHref}>{p.provider}</Link> : p.provider}{p.packageName ? ` · ${p.packageName}` : ""}{p.packageIncludes?.length ? ` · Includes ${includedList(p.packageIncludes)}` : ""}</span></li>
      </ul>
      {time === "Times vary by day" && (
        <ul className="rt-acc__days">{days.map((d) => <li key={d.date}>{formatWeekdayDate(d.date)}: {d.from} to {d.to}</li>)}</ul>
      )}
      {/* everyone on the place as a small table with their first aid, under a count (decided 15 Dec 2026: a group booking can hold
          hundreds, so the first 5 and "Show more"; no reference codes here, the receipt has them) */}
      {p.learners.length > 0 && (
        <div className="rt-acc__attending">
          <p className="rt-acc__whohead"><b>{copy.whoAttending.replace("{n}", p.learners.length)}</b>{line ? <span>{line.quantity} × {pounds(line.unitPence)}</span> : null}</p>
          <LearnersTable learners={p.learners} />
          {(() => {
            const booked = (line?.extras ?? []).filter((x) => !x.refunded);
            return booked.length > 0 && <p className="rt-acc__whonote">{copy.firstAidNote.replace("{n}", booked.length).replace("{price}", pounds(booked[0].pricePence)).replace("{provider}", p.provider)}</p>;
          })()}
        </div>
      )}
      {line && line.status !== "paid" && line.givenPence > 0 && <p className="rt-acc__note">{(line.failedRefund ? copy.lineRefundPending : copy.lineRefunded).replace("{amount}", pounds(line.givenPence))}</p>}
      {p.dateCancelled && !refund?.choicePath && <p className="rt-acc__note">{account.learning.dateCancelled}</p>}
      {/* the terms this course was booked under: the provider's own (their profile's terms), or ours */}
      {line?.seller && (
        <p className="rt-acc__note">{rcopy.termsLink.before}{" "}
          {line.seller.ownTerms && p.providerHref
            ? <Link href={`${p.providerHref}#terms`} className="fb-textlink">{rcopy.termsLink.own.replace("{seller}", line.seller.name)}</Link>
            : <Link href="/terms-and-conditions" className="fb-textlink">{rcopy.termsLink.ours}</Link>}.
        </p>
      )}
      {p.details && toCome && <p className="rt-acc__note rt-acc__details">{p.details}</p>}
      {toCome && p.joinUrl && (
        <p className="rt-acc__note">{account.learning.join.text} <a href={p.joinUrl} target="_blank" rel="noopener noreferrer" className="fb-textlink">{account.learning.join.link}<span className="rt-sr"> for {p.title}</span></a></p>
      )}
      {toCome && <p className="rt-acc__note">{p.mode === "self-paced" ? account.learning.selfPaced.replace("{provider}", p.provider) : copy.joining}</p>}
      {(ics || map) && (
        <div className="rt-acc__lineactions">
          {ics && <a href={ics} download={`${p.ref}.ics`} className="fb-textlink">{copy.actions.calendar}<span className="rt-sr"> for {p.title}</span></a>}
          {map && <a href={map} target="_blank" rel="noopener" className="fb-textlink">{copy.actions.map}<span className="rt-sr"> to {p.venue.name}</span></a>}
        </div>
      )}
      {/* the buyer's refund for this course (M5-12), last in its card: "Request a refund" while the server says it can be asked (the
          pop-up opens on this course), otherwise where its request stands as the site's notice */}
      {refund?.canAsk && (
        <div className="rt-acc__actions rt-acc__refundask">
          <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={onAsk}>{account.refund.button}<span className="rt-sr"> for {p.title}</span></button>
        </div>
      )}
      {refund && <RefundState refund={refund} reference={p.ref} onWithdraw={onWithdraw} notice />}
    </section>
  );
}

// what was given back and where it goes, from how the booking was paid
function refundNote(m) {
  if (m.failedRefund) return copy.refundedPending.replace("{amount}", pounds(m.givenPence));
  const r = copy.refunded;
  const kind = !m.online ? "staff" : m.chargedPence > 0 ? (m.walletPence > 0 ? "mixed" : "card") : "wallet";
  return r[kind].replace("{amount}", pounds(m.givenPence)).replace("{way}", r.way[m.method] || r.way.card);
}

// what the buyer paid, in the receipt's order: the full price and the discounts Read Training gave, the total, then how it was paid
// (wallet credit, then the card or Klarna part) under the total, so those never read as more money on top (QA UI-16)
function PaymentSummary({ money: m }) {
  const rows = [
    m.saverPence > 0 || m.couponPence > 0 ? [copy.pay.subtotal, pounds(m.grossPence)] : null,
    m.saverPence > 0 ? [copy.pay.saver, `−${pounds(m.saverPence)}`] : null,
    m.couponPence > 0 ? [copy.pay.discount, `−${pounds(m.couponPence)}`] : null,
  ].filter(Boolean);
  const paidWith = [
    m.walletPence > 0 ? [copy.pay.wallet, pounds(m.walletPence)] : null,
    m.chargedPence > 0 ? [m.method === "bnpl" ? copy.pay.klarna : copy.pay.card, pounds(m.chargedPence)] : null,
  ].filter(Boolean);
  return (
    <>
      {rows.length > 0 && (
        <dl className="rt-acc__paylines">
          {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      )}
      <div className="rt-bk__total">
        <span>{m.paidPence === 0 ? METHOD.free : m.online ? copy.pay.total : `${copy.pay.total} (${METHOD[m.method] || m.method})`}</span>
        <strong>{pounds(m.paidPence)}</strong>
      </div>
      {paidWith.length > 0 && (
        <dl className="rt-acc__paylines -paidwith" aria-label={copy.pay.how}>
          {paidWith.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      )}
    </>
  );
}
