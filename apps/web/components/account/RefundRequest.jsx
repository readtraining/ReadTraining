"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { account } from "@/data/account";
import { api } from "@/lib/trpc/react";
import { contactHref } from "@/lib/forms";
import { pounds } from "@/lib/myBookings";
import { formatDay } from "@/lib/format";
import { isOpenRefund } from "@/lib/refunds";
import Sheet from "@/components/testPrep/runner/Sheet";
import TextArea from "@/components/forms/TextArea";
import FormattedText from "@/components/forms/FormattedText";

const copy = account.refund;
const fill = (text, vars) => Object.entries(vars).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v), text);
const MIN = 10;
const MAX = 1000;

// A learner's own refund request (M5-11, M5-12). Whether a course can be asked for, and where its request stands, come from the server
// (me.bookings `refund`, worked out by the same rules requestRefund uses: refundStanding.mts), never from this page; the server checks
// everything again when the request is sent.

/** One course's refund state: as the site's notice at the bottom of the booking page's course card (`notice`: info while it is
 * being decided or paid, green once refunded, amber when not accepted or a cancelled date waits for a choice), or as short lines in
 * the pop-up's course choice. `onWithdraw`: offer Withdraw. */
export function RefundState({ refund: r, reference, onWithdraw, notice = false }) {
  const vars = { provider: r.provider, amount: pounds(r.amountPence ?? 0) };
  const words = r.state === "approved" && copy.approvedBy[r.via] ? copy.approvedBy[r.via] : copy.states[r.state];
  // a withdrawn request leaves no trace on the learner's course (the user, 29 Dec): the course is back to normal, with "Request a
  // refund" while it can be asked; the provider and our team still see the withdrawal on their own pages
  const line = r.state !== "none" && r.state !== "withdrawn" && words ? fill(words, vars) : null;
  // nothing asked yet (or withdrawn): why there's no button, where saying so helps; and a refund our team started while their own
  // request isn't the open one (their earlier one is settled), so the button never just disappears
  // a date the provider cancelled (M5-41): always said, with the link to choose a full refund or another date
  const why = !r.canAsk && (r.why === "choosing" || r.state === "none" || r.state === "withdrawn" || (r.why === "open" && !isOpenRefund(r.state))) ? copy.why[r.why] : null;
  if (!line && !why) return null;
  const contact = contactHref("booking", { reference });
  const tone = ["refunded", "recorded"].includes(r.state) ? " -ok" : ["rejected", "declined"].includes(r.state) || (!line && r.why === "choosing") ? " -warn" : "";
  return (
    <div className={notice ? `rt-acc__notice${tone} rt-acc__refundstate` : "rt-acc__refundstate"} role={notice ? "status" : undefined}>
      {line && <p><b>{line}</b></p>}
      {r.state === "refunded" && copy.doneBy[r.done] && <p>{copy.doneBy[r.done]}</p>}
      {r.providerReply && <p>{fill(copy.reply, { provider: r.provider, text: r.providerReply })}</p>}
      {r.ourNote && <p>{fill(copy.ourNote, { text: r.ourNote })}</p>}
      {(r.state === "rejected" || r.state === "declined") && <p><Link href={contact} className="fb-textlink">{copy.disagree}</Link></p>}
      {why && <p>{why}{r.why === "ended" && <> <Link href={contact} className="fb-textlink">{copy.contact}</Link></>}{r.why === "choosing" && r.choicePath && <> <Link href={r.choicePath} className="fb-textlink">{copy.chooseDate}</Link></>}</p>}
      {r.canWithdraw && onWithdraw && <p><button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => onWithdraw(r)}>{copy.withdraw}<span className="rt-sr"> for {r.title}</span></button></p>}
    </div>
  );
}

/**
 * The pop-up. `bookingRef`: the purchase (BK-) or a staff booking (RT-), read with its terms when it opens; `courseRef`: one course of
 * it (the booking page's line, or /cancel); without it, a choice of course when more than one can be asked for. `onDone(message)`
 * after a request is sent; every state is read again from the server after sending, whatever the answer.
 */
export function RefundDialog({ open, onClose, bookingRef, courseRef = null, onDone }) {
  const utils = api.useUtils();
  const booking = api.me.bookings.get.useQuery({ ref: bookingRef }, { enabled: open, retry: false });
  const refunds = booking.data?.money?.refunds ?? [];
  const askable = refunds.filter((r) => r.canAsk);
  const [picked, setPicked] = useState(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const reasonRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    setPicked(courseRef);
    setReason("");
    setError("");
  }, [open, courseRef]);
  // one course to ask about, or a booking of one course (asked about or not: its state, never a choice of one): straight to it
  // (QA 30 Dec: "This booking has more than one course" on a booking of one)
  const only = askable.length === 1 ? askable[0] : refunds.length === 1 ? refunds[0] : null;
  const chosen = refunds.find((r) => r.ref === (picked ?? only?.ref)) ?? null;
  const send = api.me.bookings.requestRefund.useMutation({
    onSuccess: () => {
      utils.me.bookings.invalidate();
      onDone?.(fill(copy.sent, { provider: chosen.provider }));
      onClose();
    },
    onError: (e) => {
      // the server's own words (already waiting, ended, too many requests…), and the states read again
      setError(e.data?.zodError?.fieldErrors?.reason?.[0] || e.message);
      utils.me.bookings.invalidate();
      reasonRef.current?.focus();
    },
  });
  const submit = (e) => {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < MIN) {
      setError(fill(copy.tooShort, { provider: chosen.provider }));
      reasonRef.current?.focus();
      return;
    }
    setError("");
    send.mutate({ ref: chosen.ref, reason: text });
  };

  let body = null;
  if (booking.isLoading) body = <p className="rt-acc__note" role="status">{account.purchases.loading}</p>;
  else if (booking.error || !booking.data?.money) body = <p className="rt-q__err" role="alert">{account.purchases.failed}</p>;
  else if (!chosen) {
    // more than one course could be asked about: the ones that can be first, each picked with its button; then the rest under "Can't
    // be refunded now" with their state in a few words. Each line says what tells it apart: its provider and package, and its start
    // day (or, self-paced, its reference) when another line has the same title (the same course booked twice)
    const placeOf = new Map((booking.data.places ?? []).map((p) => [p.ref, p]));
    const titles = refunds.map((r) => r.title);
    const detail = (r) => {
      const p = placeOf.get(r.ref);
      const twice = titles.filter((t) => t === r.title).length > 1;
      return [r.provider, p?.packageName, twice ? (p?.startsOn ? formatDay(p.startsOn) : r.ref) : null].filter(Boolean).join(" · ");
    };
    const stateOf = (r) => (copy.short[r.state] ? fill(copy.short[r.state], { amount: pounds(r.amountPence ?? 0) }) : copy.whyShort[r.why] ?? null);
    const rest = refunds.filter((r) => !r.canAsk);
    body = (
      <>
        <p className="rt-acc__note">{copy.chooseLead}</p>
        <ul className="rt-acc__refundpick">
          {askable.map((r) => (
            <li key={r.ref}>
              <div><b>{r.title}</b><small>{detail(r)}</small></div>
              <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => setPicked(r.ref)}>{copy.pick}<span className="rt-sr">: {r.title}, {detail(r)}</span></button>
            </li>
          ))}
        </ul>
        {rest.length > 0 && (
          <>
            <h3 className="rt-acc__h3 rt-acc__refundpickh">{copy.cannot}</h3>
            <ul className="rt-acc__refundpick">
              {rest.map((r) => (
                <li key={r.ref}>
                  <div><b>{r.title}</b><small>{detail(r)}</small></div>
                  {stateOf(r) && <small className="rt-acc__refundpickstate">{stateOf(r)}</small>}
                </li>
              ))}
            </ul>
          </>
        )}
      </>
    );
  } else if (!chosen.canAsk) {
    body = <RefundState refund={chosen} reference={chosen.ref} />;
  } else {
    const hint = fill(copy.reasonHint, { provider: chosen.provider });
    body = (
      <form className="rt-q__form rt-biz__sheetform" onSubmit={submit} noValidate>
        <p className="rt-acc__note"><b>{chosen.title}</b> · {chosen.provider}</p>
        <p className="rt-acc__note">{fill(copy.intro, { amount: pounds(chosen.leftPence), provider: chosen.provider })}</p>
        {chosen.terms ? (
          <details className="rt-acc__refundterms">
            <summary>{copy.terms}</summary>
            {chosen.terms.cancellationPolicy && <><h3 className="rt-acc__h3">{copy.policy}</h3><FormattedText text={chosen.terms.cancellationPolicy} /></>}
            {chosen.terms.bookingTerms && <><h3 className="rt-acc__h3">{copy.bookingTerms}</h3><FormattedText text={chosen.terms.bookingTerms} /></>}
          </details>
        ) : (
          <p className="rt-acc__note">{copy.termsOurs} <Link href="/terms-and-conditions#refunds-and-cancellations" className="fb-textlink" target="_blank">{copy.termsOursLink}</Link></p>
        )}
        <div className="rt-field">
          <label htmlFor="rt-refund-reason">{copy.reason}</label>
          <small className="rt-field__hint" id="rt-refund-reason-h">{hint}</small>
          {error && <p className="rt-q__err" id="rt-refund-reason-e" role="alert"><span className="rt-sr">Error: </span>{error}</p>}
          <TextArea ref={reasonRef} id="rt-refund-reason" rows={4} maxLength={MAX} value={reason} onChange={(e) => setReason(e.target.value)}
            aria-invalid={error ? true : undefined} aria-describedby={["rt-refund-reason-h", error && "rt-refund-reason-e", "rt-refund-reason-c"].filter(Boolean).join(" ")} />
          <small className="rt-field__hint" id="rt-refund-reason-c" aria-live="polite">{fill(copy.count, { n: reason.length.toLocaleString("en-GB") })}</small>
        </div>
        <div className="rt-pws-set__actions">
          <button type="submit" className="button -md -purple-1 text-white" disabled={send.isPending} aria-busy={send.isPending}>{send.isPending ? copy.sending : copy.send}</button>
          <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={onClose} disabled={send.isPending}>{copy.cancel}</button>
        </div>
      </form>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} title={chosen || askable.length <= 1 ? copy.title : copy.choose} closeLabel="Close" fallbackFocus={reasonRef} busy={send.isPending} unsaved={reason.trim().length > 0}>
      {body}
    </Sheet>
  );
}

/** Withdraw, asked first ("Withdraw your refund request?"); every state is read again afterwards. */
export function WithdrawDialog({ refund, onClose, onDone }) {
  const utils = api.useUtils();
  const [error, setError] = useState("");
  const keepRef = useRef(null);
  const withdraw = api.me.bookings.withdrawRefund.useMutation({
    onSuccess: () => {
      utils.me.bookings.invalidate();
      onDone?.(copy.withdrawn);
      onClose();
    },
    onError: (e) => {
      setError(e.message);
      utils.me.bookings.invalidate();
    },
  });
  return (
    <Sheet open={Boolean(refund)} onClose={onClose} title={copy.withdrawTitle} closeLabel="Close" fallbackFocus={keepRef} busy={withdraw.isPending}>
      {refund && (
        <div className="rt-acc__stack">
          <p className="rt-acc__note">{fill(copy.withdrawText, { provider: refund.provider })}</p>
          {error && <p className="rt-q__err" role="alert">{error}</p>}
          <div className="rt-pws-set__actions">
            <button type="button" className="button -md -outline-red-3 text-red-3" disabled={withdraw.isPending} aria-busy={withdraw.isPending} onClick={() => withdraw.mutate({ ref: refund.ref })}>{withdraw.isPending ? copy.withdrawing : copy.withdrawYes}</button>
            <button type="button" ref={keepRef} className="button -md -outline-purple-1 text-purple-1" onClick={onClose} disabled={withdraw.isPending}>{copy.keep}</button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
