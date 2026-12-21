"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { basket as basketCopy } from "@/data/basket";
import { checkout as copy } from "@/data/checkout";
import { formatDateRange, formatPrice } from "@/lib/format";
import { bookingSteps, isSelected } from "@/lib/basket";
import { methodName } from "@/lib/taxonomy";
import { forgetAttempt, forgetDetails, openAttempt } from "@/lib/checkoutAttempt";
import { includesNote } from "@/lib/packages";
import { useContextElement } from "@/context/Context";
import { api } from "@/lib/trpc/react";
import BasketSteps from "@/components/basket/BasketSteps";
import { EmptyState } from "@/components/states/States";
import FormGate from "@/components/forms/FormGate";
import LearnersTable from "@/components/account/LearnersTable";

const POLL_MS = 3000; // while Stripe's word is on its way
// a booking still confirming over an hour after its hold (F5): the server settles it with Stripe once when the page opens it, then
// once a minute while it still confirms (checkout.settle; never from the 3-second read)
const SETTLE_MS = 60_000;
const ACCOUNT_WAIT_MS = 30_000; // a guest's account, made just after the payment is recorded (M4-55)
const SLOW_MS = 120_000; // after this the page says it is taking longer than usual (and checks less often)

// The booking's own page (M4-33 and M4-34): /checkout/confirmation?payment=<ref>&v=<view code>, read from the server (API
// checkout.booking), never from the browser's memory, so a reload, a bank's check returning here (Stripe's return_url) or the link
// opened later shows the same booking. Only the buyer signed in, or a browser with its view code, may read it.
//   - Confirming: Pay went through on the card but Stripe's word (the webhook, M4-28) isn't here yet: "Confirming your payment…",
//     asked again every few seconds; after two minutes, that it is taking longer, with the reference.
//   - Confirmed: the reference, each course with its learners and price, the total, what happens next.
//   - Not completed (M4-34): the payment didn't go through (a bank's check failed and Stripe sent the learner back here, or the
//     booking ended): nothing booked, nothing charged, the basket kept, Try again.
//   - Refunded: paid after the places had gone (plan M15): refunded in full.
// A bank's check that left the page comes back here with the basket still holding the booked courses: once the booking is
// confirmed they leave it (only this tab's own open attempt, so a link opened later never empties a basket).
function OrderConfirmation() {
  const c = copy.confirmation;
  const headRef = useRef(null);
  const { setCartCourses } = useContextElement();
  const [params, setParams] = useState(undefined); // undefined while reading the address
  const [slow, setSlow] = useState(false);
  // when this page first saw the booking confirmed (QA 49-1): a guest's account is made just after the payment is recorded, so for a
  // short while the page keeps asking until "Set your password" can be offered
  const confirmedAt = useRef(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setParams({ ref: q.get("payment"), view: q.get("v"), returnedFailed: q.get("redirect_status") === "failed" });
  }, []);
  const ref = params?.ref && /^BK-\d{4}-\d{6}$/.test(params.ref) ? params.ref : null;
  const view = params?.view && /^[0-9a-f]{64}$/.test(params.view) ? params.view : null;
  const booking = api.checkout.booking.useQuery(
    { ref: ref ?? "", ...(view ? { view } : {}) },
    {
      enabled: Boolean(ref),
      retry: (n, e) => e?.data?.code !== "NOT_FOUND" && n < 2,
      refetchInterval: (q) => {
        const d = q.state.data;
        if (d?.state === "confirming" && !params?.returnedFailed) return slow ? POLL_MS * 4 : POLL_MS;
        if (d?.state !== "confirmed" || d.yours || d.setPassword) return false;
        confirmedAt.current ??= Date.now();
        return Date.now() - confirmedAt.current < ACCOUNT_WAIT_MS ? POLL_MS : false;
      },
    },
  );
  const data = booking.data;
  // Stripe sent the learner back after a bank's check that failed: the booking is still open for another try (M4-34)
  const state = data ? (data.state === "confirming" && params?.returnedFailed ? "not_completed" : data.state) : null;
  const settle = api.checkout.settle.useMutation();
  const lapsed = Boolean(data?.lapsed && state === "confirming" && view);
  useEffect(() => {
    if (!lapsed) return;
    const ask = () => settle.mutate({ ref, view }, { onSettled: () => booking.refetch() });
    ask();
    const t = setInterval(ask, SETTLE_MS);
    return () => clearInterval(t);
  }, [lapsed, ref, view]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (state !== "confirming") return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [state]);
  // confirmed after a bank's check returned here: this tab's own attempt ends, its courses leave the basket
  useEffect(() => {
    if (state !== "confirmed" || !view) return;
    const open = openAttempt();
    if (open?.view !== view) return;
    forgetAttempt();
    forgetDetails(); // the next checkout in this tab starts empty (QA F1)
    try {
      window.sessionStorage.removeItem("rt-promo");
    } catch {}
    setCartCourses((list) => list.filter((i) => !isSelected(i)));
  }, [state, view, setCartCourses]);
  useEffect(() => {
    if (state && state !== "confirming") headRef.current?.focus({ preventScroll: true });
  }, [state]);

  const steps = (done) => (
    <section className="rt-bk__head">
      <div className="container">
        <BasketSteps steps={bookingSteps(Boolean(data?.lines.some((l) => l.packageName)))} current={done ? basketCopy.steps.length : basketCopy.steps.length - 1} />
      </div>
    </section>
  );
  const actions = (list) => (
    <div className="rt-ck__actions -center">
      {list.map((a) => (
        <Link key={a.href} href={a.href.replace("{ref}", ref ?? "")} className={a.primary ? "button -md -purple-1 text-white" : "button -md -outline-purple-1 text-purple-1"}>{a.label}</Link>
      ))}
    </div>
  );

  // the address is read in the browser, then the booking: until then the page still has its heading (for screen readers and checks)
  if (params === undefined || (ref && booking.isPending)) {
    return (
      <section className="rt-bk layout-pt-lg layout-pb-lg" aria-busy="true">
        <div className="container">
          <h1 className="rt-bk__h1">{c.checking}</h1>
        </div>
      </section>
    );
  }
  if (!ref || booking.error) {
    const none = !ref ? c.none : { ...c.notFound, text: booking.error?.data?.code === "NOT_FOUND" ? c.notFound.text : c.notFound.failed };
    return (
      <section className="rt-bk layout-pt-lg layout-pb-lg">
        <title>{`${none.title} | ReadTraining`}</title>
        <div className="container">
          <EmptyState large icon="icon-calendar" headingLevel={1} title={none.title} text={none.text} action={{ href: none.cta.href, label: none.cta.label }} />
        </div>
      </section>
    );
  }

  if (state === "confirming") {
    return (
      <>
        <title>{`${c.confirming.title} | ReadTraining`}</title>
        {steps(false)}
        <section className="rt-bk layout-pt-md layout-pb-lg">
          <div className="container">
            <div className="rt-ck__done">
              <div className="rt-ck__card rt-ck__donehead" role="status" aria-live="polite">
                <span className="rt-ck__tick -waiting" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2" /></svg>
                </span>
                <h1 className="rt-bk__h1" tabIndex={-1} ref={headRef}>{c.confirming.title}</h1>
                <p className="rt-ck__ref">{c.reference}: <strong>{data.ref}</strong></p>
                <p className="rt-ck__lead">{slow ? c.confirming.slow : c.confirming.text}</p>
              </div>
            </div>
          </div>
        </section>
      </>
    );
  }

  if (state === "not_completed" || state === "refunded" || state === "refund_in_progress") {
    const words = state === "refunded" ? (data.refundedByHand ? { ...c.refunded, text: c.refundedByHand } : c.refunded) : state === "refund_in_progress" ? c.refundInProgress : c.failed;
    return (
      <>
        <title>{`${words.title} | ReadTraining`}</title>
        {steps(false)}
        <section className="rt-bk layout-pt-md layout-pb-lg">
          <div className="container">
            <div className="rt-ck__done">
              <div className="rt-ck__card rt-ck__donehead" role="alert">
                <span className="rt-ck__tick -failed" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 7v6" /><path d="M12 17h.01" /></svg>
                </span>
                <h1 className="rt-bk__h1" tabIndex={-1} ref={headRef}>{words.title}</h1>
                <p className="rt-ck__ref">{c.reference}: <strong>{data.ref}</strong></p>
                <p className="rt-ck__lead rt-ck__failtext">{state !== "not_completed" && data.refundReason ? `${data.refundReason} ${words.text}` : words.text}</p>
                {actions(words.actions)}
              </div>
            </div>
          </div>
        </section>
      </>
    );
  }

  const total = (data.paidPence + data.walletPence) / 100;
  return (
    <>
      <title>{`${c.title} | ReadTraining`}</title>
      {steps(true)}
      <section className="rt-bk layout-pt-md layout-pb-lg">
        <div className="container">
          <div className="rt-ck__done">
            <div className="rt-ck__card rt-ck__donehead">
              <span className="rt-ck__tick" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L20 7" /></svg>
              </span>
              <h1 className="rt-bk__h1" tabIndex={-1} ref={headRef}>{c.title}</h1>
              <p className="rt-ck__ref">{c.reference}: <strong>{data.ref}</strong></p>
              <p className="rt-ck__lead">{c.keep}</p>
            </div>

            <section className="rt-ck__card" aria-labelledby="rt-ck-booked-h">
              <h2 className="rt-ck__h2" id="rt-ck-booked-h">Your courses</h2>
              <ul className="rt-ck__booked">
                {data.lines.map((l, i) => (
                  <li key={`${l.title}${l.startsOn}${i}`}>
                    <div className="rt-ck__itemtop"><b>{l.title}{l.packageName ? ` (${l.packageName})` : ""}</b><span>{formatPrice(l.paidPence / 100)}</span></div>
                    <p>{[l.startsOn && l.method !== "self-paced" ? formatDateRange(l.startsOn, l.endsOn) : null, l.place ?? (l.method ? methodName(l.method) : null), l.provider ? `Provided by ${l.provider}` : null].filter(Boolean).join(" · ")}</p>
                    {l.learners.length > 0 && <LearnersTable learners={l.learners} />}
                    {(() => {
                      const booked = (l.extras ?? []).filter((x) => !x.refunded);
                      return booked.length > 0 && <p className="rt-ck__fanote">First aid: {booked.length} × {formatPrice(booked[0].pricePence / 100)}. {l.provider || "The provider"} will contact each learner to arrange the date.</p>;
                    })()}
                    {includesNote(l.packageIncludes, l.provider) && <p>{includesNote(l.packageIncludes, l.provider)}</p>}
                  </li>
                ))}
              </ul>
              {/* how it was paid (QA 44-1): the wallet's part and the card's (or Klarna's) each named when both paid, then the total */}
              {data.paidPence > 0 && data.walletPence > 0 && (
                <dl className="rt-bk__sums">
                  <div><dt>{c.paid.wallet}</dt><dd>{formatPrice(data.walletPence / 100)}</dd></div>
                  <div><dt>{data.klarna ? c.paid.klarna : c.paid.card}</dt><dd>{formatPrice(data.paidPence / 100)}</dd></div>
                </dl>
              )}
              <div className="rt-bk__total">
                <span>{data.paidPence > 0 ? (data.walletPence > 0 ? c.paid.total : data.klarna ? c.paid.klarna : c.paid.card) : data.walletPence > 0 ? c.paid.wallet : c.paid.nothing}</span>
                <strong>{formatPrice(total)}</strong>
              </div>
            </section>

            {data.setPassword && <SetPasswordCard booking={{ ref, ...(view ? { view } : {}) }} />}

            <section className="rt-ck__card" aria-labelledby="rt-ck-next-h">
              <h2 className="rt-ck__h2" id="rt-ck-next-h">{c.next.title}</h2>
              <ol className="rt-ck__next">
                {c.next.steps.map((s) => <li key={s}>{s}</li>)}
              </ol>
              {actions(c.actions)}
            </section>
          </div>
        </div>
      </section>
    </>
  );
}

// Booked without signing in (M4-55): the booking is in an account made for its email; a one-use link to set that account's password
// is emailed to that address only (API checkout.passwordLink), never shown here, since anyone with this page's link can open it.
function SetPasswordCard({ booking }) {
  const a = copy.confirmation.account;
  const send = api.checkout.passwordLink.useMutation();
  return (
    <section className="rt-ck__card" aria-labelledby="rt-ck-account-h">
      <h2 className="rt-ck__h2" id="rt-ck-account-h">{a.title}</h2>
      <p className="rt-ck__lead">{a.text}</p>
      {send.data ? (
        <p className="rt-acc__notice -ok" role="status">{a.sent.replace("{email}", send.data.sentTo)}</p>
      ) : (
        <>
          {send.error && <p className="rt-acc__notice -critical" role="alert">{send.error.message}</p>}
          <button type="button" className="button -md -outline-purple-1 text-purple-1" disabled={send.isPending} aria-busy={send.isPending} onClick={() => send.mutate(booking)}>{send.isPending ? a.sending : a.button}</button>
        </>
      )}
    </section>
  );
}

// shown only where checkout really places orders (its switch in lib/forms.js)

export default function Confirmation() {
  return (
    <FormGate form="checkout" headingLevel={1}>
      <OrderConfirmation />
    </FormGate>
  );
}
