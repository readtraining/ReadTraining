"use client";

import React, { useRef, useState } from "react";
import Sheet from "@/components/testPrep/runner/Sheet";
import { admin as A } from "@/data/admin";
import { useAdminAccess } from "@/lib/adminContext";
import { focusFirstError } from "@/lib/focusFirstError";
import { formatPrice } from "@/lib/format";
import { api } from "@/lib/trpc/react";
import { errorsFrom } from "@/lib/useMe";
import { describedBy, field } from "./contentParts";
import { Req } from "./adminParts";
import DateField from "./DateField";
import TextArea from "@/components/forms/TextArea";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { Confirm } from "@/components/providerWorkspace/settingsForm";
import { AdminStatus } from "./AdminStatus";

// Shared parts of the money screens (Part B, B4): the status tones, the refund decision (with the limit and own-request rules
// shown before anyone clicks), and the forms to ask for a refund and to record a dispute. All real (API admin.refunds /
// admin.disputes); every change reads the money lists again.


// pounds typed in a box → whole pence, or null
export const toPence = (v) => (/^\d+(\.\d{1,2})?$/.test(String(v).trim()) ? Math.round(Number(v) * 100) : null);

// after any money change: every list, the order, the badges and the activity log read again
export function useMoneyRefresh() {
  const utils = api.useUtils();
  return () => Promise.all([utils.admin.orders.invalidate(), utils.admin.refunds.invalidate(), utils.admin.disputes.invalidate(), utils.admin.payouts.invalidate(), utils.admin.ledger.invalidate(), utils.admin.activity.list.invalidate()]);
}

// What this admin may do with a refund request: decide it, or why not (their own request, above their limit, no switch).
export function useRefundRule() {
  const me = useAdminAccess();
  const can = me?.permissions?.includes("refunds");
  const full = me?.preset === "full";
  return (r, limitPence) => {
    if (!can) return { ok: false };
    // their own refund: only as the sole approver (no other admin can approve it), with a reason, as provider approvals
    if (r.mine) return r.sole ? { ok: true, own: true } : { ok: false, why: A.refunds.own };
    // deciding instead of the provider: the most it can be approved for; otherwise its own amount
    const pence = r.mostPence ?? Math.round(r.amount * 100);
    if (!full && limitPence !== null && limitPence !== undefined && pence > limitPence) return { ok: false, why: A.refunds.overLimit };
    return { ok: true };
  };
}

// How the money given back reaches the buyer (API howBack): the card's part back through Stripe by itself, a staff booking's by a bank
// transfer our team sends, the wallet's share straight back to the wallet. `back` is null when there is nothing to say.
const outsideStep = (back) => (back.outside > 0 && back.via !== "none" ? A.back[back.via].replace("{amount}", formatPrice(back.outside)) : null);
/** Before deciding: "When you approve, £40.00 goes back to their card through Stripe; £10.00 goes back to their wallet." */
export function HowBackNote({ back, kind }) {
  if (!back) return null;
  const steps = [outsideStep(back), back.wallet > 0 ? A.back.wallet.replace("{amount}", formatPrice(back.wallet)) : null].filter(Boolean);
  return steps.length ? <p className="rt-acc__note">{A.back[kind].replace("{steps}", steps.join("; "))}</p> : null;
}
/** After it is approved or cancelled (`kind`), what happens to the money, else `plain` */
export function howBackSaid(back, kind, plain) {
  if (!back) return plain;
  const outside = outsideStep(back);
  const wallet = back.wallet > 0 ? A.back.walletDone.replace("{amount}", formatPrice(back.wallet)) : null;
  if (outside) return A.back[kind].replace("{steps}", [outside, wallet].filter(Boolean).join("; "));
  return wallet ? A.back[`${kind}Wallet`].replace("{wallet}", wallet) : plain;
}

/** After approving or cancelling (M5-15b): what happens to the money, and what Stripe said when it was sent */
export function sentSaid(res, kind, plain) {
  const c = A.refunds;
  const steps = howBackSaid(res?.back, kind, plain);
  const s = res?.sent;
  if (!s || s.status === "skipped") return steps;
  if (s.status === "failed") return fill(c.sent.failed, { reason: reasonWords(s.reason) });
  if (s.status === "approved" && s.reason === "dispute_open") return c.sent.dispute_open;
  if (s.status === "approved" && s.reason === "unrecorded") return c.sent.unrecorded;
  if (s.status === "approved" && s.reason) return c.sent.later;
  return fill(s.status === "refunded" ? c.sent.refunded : c.sent.pending, { steps });
}
export const reasonWords = (code) => A.refunds.failureReasons[code] || code || A.refunds.failureReasons.unknown;

/** Our team's buttons on a refund's money (M5-15b, the refunds switch): Mark paid by transfer (a bank refund), Try again (one Stripe
 *  failed, or one never sent), Paid back another way (one that failed again after Try again: Q3). Each from the server's answer. */
export function RefundMoneyActions({ refund: r, onDone }) {
  const me = useAdminAccess();
  const retry = api.admin.refunds.retry.useMutation();
  const paid = api.admin.refunds.paidByTransfer.useMutation();
  const another = api.admin.refunds.paidAnotherWay.useMutation();
  const refresh = useMoneyRefresh();
  const [ask, setAsk] = useState(null); // "paid" | "another"
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  const ref = useRef(null);
  const c = A.refunds;
  if (!me?.permissions?.includes("refunds")) return null;
  const bank = r.status === "approved" && r.saved?.via === "bank";
  // P3F-1: the bank's dispute returned part of it, so Stripe can't send it (it would pay all of it): paid by hand only
  const partial = r.failureReason === "dispute_partial";
  // a lost hand dispute (the user 21 Dec): held for our team to check whether the bank's claim covered it; "Send it" once checked
  const check = r.failureReason === "dispute_check";
  const stripeWaiting = (r.status === "failed" && r.saved?.via === "stripe") || r.stuck;
  // J1: both wait while a dispute is open on the booking (the server refuses them too)
  if (r.disputeOpen && stripeWaiting && !bank) return <small className="rt-adm-refund__line">{c.disputeFirst}</small>;
  const canRetry = stripeWaiting && !partial && !check;
  const canAnother = r.status === "failed" && (r.retried || partial || check);
  if (!bank && !canRetry && !canAnother) return null;
  const busy = retry.isPending || paid.isPending || another.isPending;
  const sendChecked = async () => {
    try {
      const out = await retry.mutateAsync({ id: r.id, checked: true });
      setAsk(null);
      const said = out.status === "approved" && out.reason === "unrecorded" ? c.retryDone.unrecorded : out.status === "approved" && out.reason ? c.retryDone.later : c.retryDone[out.status] || c.retryDone.approved;
      onDone(fill(said, { reason: reasonWords(out.reason) }));
      refresh().catch(() => {});
    } catch (err) { setAsk(null); fail(err); }
  };
  const fail = (err) => { onDone(errorsFrom(err).general); refresh().catch(() => {}); };
  const again = async () => {
    try {
      const out = await retry.mutateAsync({ id: r.id });
      // worded from the answer, as sentSaid is: "approved" with a reason means Stripe wasn't reached (or had its own error), not processing
      const said = out.status === "approved" && out.reason === "dispute_open" ? c.disputeFirst : out.status === "approved" && out.reason === "unrecorded" ? c.retryDone.unrecorded : out.status === "approved" && out.reason ? c.retryDone.later : c.retryDone[out.status] || c.retryDone.approved;
      onDone(fill(said, { reason: reasonWords(out.reason) }));
      refresh().catch(() => {});
    } catch (err) { fail(err); }
  };
  const markPaid = async () => {
    try {
      await paid.mutateAsync({ id: r.id });
      setAsk(null);
      onDone(c.markedPaid);
      refresh().catch(() => {});
    } catch (err) { setAsk(null); fail(err); }
  };
  const sendAnother = async (e) => {
    e.preventDefault();
    if (note.trim().length < 10) { setErrors({ note: "Say how it was paid back, in at least 10 characters." }); return focusFirstError(ref.current); }
    try {
      await another.mutateAsync({ id: r.id, note: note.trim() });
      setAsk(null);
      onDone(c.anotherDone);
      refresh().catch(() => {});
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setErrors({ ...fields, form: general });
      focusFirstError(ref.current);
    }
  };
  const amount = formatPrice((r.saved?.outsidePence ?? Math.round(r.amount * 100)) / 100);
  return (
    <>
      {canAnother && <button type="button" className="rt-cd__link" onClick={() => { setNote(""); setErrors({}); setAsk("another"); }} disabled={busy}>{c.another}</button>}
      {canRetry && <button type="button" className="button -sm -purple-1 text-white" onClick={again} disabled={busy} aria-busy={retry.isPending || undefined}>{c.retry}</button>}
      {check && r.status === "failed" && <button type="button" className="button -sm -purple-1 text-white" onClick={() => setAsk("send")} disabled={busy}>{c.sendChecked}</button>}
      <Confirm open={ask === "send"} onClose={() => setAsk(null)} title={c.sendCheckedAsk.title} text={fill(c.sendCheckedAsk.text, { amount, ref: r.order.ref })} confirmLabel={c.sendChecked} onConfirm={sendChecked} busy={retry.isPending} />
      {bank && <button type="button" className="button -sm -purple-1 text-white" onClick={() => setAsk("paid")} disabled={busy}>{c.markPaid}</button>}
      <Confirm open={ask === "paid"} onClose={() => setAsk(null)} title={c.markPaidAsk.title} text={fill(c.markPaidAsk.text, { amount, name: r.order.buyer })} confirmLabel={c.markPaid} onConfirm={markPaid} busy={paid.isPending} />
      <Sheet open={ask === "another"} onClose={() => setAsk(null)} title={c.anotherTitle} closeLabel="Close" description={fill(c.anotherLead, { amount })} busy={another.isPending} unsaved={Boolean(note.trim())}>
        <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={sendAnother}>
          {field("rt-rf-another", <>{c.anotherLabel}<Req /></>, c.anotherHint, errors.note, <TextArea id="rt-rf-another" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={errors.note ? true : undefined} aria-describedby={describedBy("rt-rf-another", c.anotherHint, errors.note)} />)}
          {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
          <div className="rt-pws-set__actions">
            <button type="submit" className="button -md -purple-1 text-white" disabled={another.isPending}>{c.anotherTitle}</button>
            <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={() => setAsk(null)} disabled={another.isPending}>Cancel</button>
          </div>
        </form>
      </Sheet>
    </>
  );
}

/** An overdue refund's tag (M5-18): a customer's request past its provider's answer-by day, one the provider accepted that our team
 *  hasn't decided within 3 working days, or a bank refund not marked sent within 5 working days of its approval; "Overdue · N working
 *  days". From the server's answer (dueBy, overdue, daysOver). */
export function OverdueTag({ refund: r }) {
  if (!r.overdue) return null;
  const c = A.refunds.overdue;
  return <AdminStatus kind="due" status="late">{r.daysOver === 1 ? c.one : c.many.replace("{n}", r.daysOver)}</AdminStatus>;
}

/** The pill a refund shows: its state, except a customer's request still with its provider, which waits on them, not on us */
export const refundPill = (r) => (r.may === "wait" ? "waiting" : r.state);

// An order's status words: a payment link that ended unpaid says how it ended (the order page's `linkEnd`) or "Link ended" (the list),
// never "Payment failed", which is a card payment's
export const orderWords = (o, linkEnd) => (o.method === "payment_link" && o.status === "failed" ? (linkEnd ? A.orders.linkEnds[linkEnd] : A.orders.linkEnded) : A.orders.statuses[o.status]);

const fill = (s, v) => Object.entries(v).reduce((t, [k, x]) => t.replaceAll(`{${k}}`, x), s);
const day = (ymd) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${ymd}T12:00:00Z`));

/** The lines under a refund, the same on Admin › Refunds and the order page: who asked, where it stands with its provider, how its
 *  money goes back once approved, and the decision. Everything from the server's answer (admin.refunds.list / orders.get). */
export function RefundLines({ refund: r, when = true }) {
  const c = A.refunds;
  // a refund the rules made (M5-41/42: the provider cancelled the date, and the customer chose it, our team chose it for them, or 14 days
  // passed; or the difference on a cheaper date) is asked by the rules, never "an admin"
  const asker = r.askedBy === "learner" ? (r.recordedBy ? fill(c.byCustomerFor, { name: r.recordedBy }) : c.byCustomer) : r.askedBy === "system" ? c.byRules : fill(c.by, { name: r.requestedBy || "an admin" });
  const pounds = (p) => formatPrice(p / 100);
  return (
    <>
      <small className="rt-adm-refund__line">{asker}{when ? ` · ${formatWhenShort(r.at)}` : ""}{r.firstAidRef ? ` · First aid ${r.firstAidRef}` : ""}</small>
      {r.askedBy === "learner" && r.providerDecidedAt && r.status !== "rejected" && r.amountPence !== r.askedPence && <small className="rt-adm-refund__line">{fill(c.providerAccepted, { provider: r.provider, amount: pounds(r.amountPence), asked: pounds(r.askedPence) })}</small>}
      {r.providerReply && <small className="rt-adm-refund__line">{fill(c.providerReply, { provider: r.provider, text: r.providerReply })}</small>}
      {r.may === "wait" && <small className="rt-adm-refund__line">{fill(c.waiting, { provider: r.provider, date: day(r.answerBy) })}</small>}
      {r.may === "instead" && <small className="rt-adm-refund__line rt-adm-refund__flag">{fill(c.instead[r.why], { provider: r.provider, date: r.answerBy ? day(r.answerBy) : "" })}</small>}
      {r.saved && r.status === "approved" && <small className="rt-adm-refund__line">{fill(c.savedWay[r.saved.via], { amount: pounds(r.saved.outsidePence) })}</small>}
      {/* S2: an approved card refund held back while a refund made in Stripe's dashboard on its payment isn't recorded */}
      {r.unrecorded && r.status === "approved" && r.saved?.via === "stripe" && <small className="rt-adm-refund__line rt-adm-refund__flag">{c.unrecordedLine}</small>}
      {r.failureReason && <small className="rt-adm-refund__line">{fill(c.failedWhy, { reason: reasonWords(r.failureReason) })}</small>}
      {r.walletLost !== null && r.walletLost !== undefined && <small className="rt-adm-refund__line">{fill(c.walletLost, { amount: formatPrice(r.walletLost) })}</small>}
      {r.decidedBy && <small className="rt-adm-refund__line">{fill(c.decidedBy, { status: c.statuses[r.state] || c.statuses[r.status], name: r.decidedBy })}{r.decisionNote ? `: ${r.decisionNote}` : ""}</small>}
    </>
  );
}
const whenFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const formatWhenShort = (iso) => whenFmt.format(new Date(iso));

/** Our team's decision on one refund, by what the server allows (`may`, refundDecision.mts): our own refund or one the provider
 *  accepted, approve its amount or decline; a customer's request decided instead of its provider, approve all or part, or decline,
 *  with a reason the provider and the customer read (H1). Their own refund (or one they asked for on a customer's behalf) only as the
 *  sole approver, with a reason. Every card shows the same Decline and Approve (the user, 29 Dec); Approve always opens the pop-up,
 *  which says what is being approved and how the money goes back, before anything is sent (a refund can't be undone). */
export function RefundDecision({ refund: r, limitPence, onDone }) {
  const rule = useRefundRule()(r, limitPence);
  const decide = api.admin.refunds.decide.useMutation();
  const refresh = useMoneyRefresh();
  const [mode, setMode] = useState(null); // "approve" (always asked in the pop-up first) | "decline" | null
  const [v, setV] = useState({ amount: "", note: "", own: "" });
  const [errors, setErrors] = useState({});
  const ref = useRef(null);
  const c = A.refunds;
  if (!["ours", "accepted", "instead"].includes(r.may)) return null;
  if (!rule.ok) return rule.why ? <p className="rt-adm-item__hint">{rule.why}</p> : null;
  const learner = r.askedBy === "learner";
  const instead = r.may === "instead";
  const most = instead ? r.mostPence : Math.round(r.amount * 100);
  const seenBy = learner ? c.noteSeenBy.learner : c.noteSeenBy.ours;
  const open = (m) => { setErrors({}); setV({ amount: instead ? (most / 100).toFixed(2) : "", note: "", own: "" }); setMode(m); };
  const send = async (decision) => {
    const found = {};
    const note = v.note.trim();
    let amountPence;
    if (decision === "approve" && instead) {
      amountPence = toPence(v.amount);
      if (!amountPence) found.amountPence = c.amountError;
      else if (amountPence > most) found.amountPence = fill(c.amountTooMuch, { most: formatPrice(most / 100) });
    }
    if ((decision === "decline" || instead) && note.length < (learner ? 10 : 1)) found.note = learner ? c.reasonError : "Enter why the refund is declined.";
    if (rule.own && v.own.trim().length < 10) found.ownReason = c.ownReasonError;
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(ref.current);
    try {
      const res = await decide.mutateAsync({ id: r.id, decision, ...(note ? { note } : {}), ...(rule.own ? { ownReason: v.own.trim() } : {}), ...(amountPence && amountPence !== most ? { amountPence } : {}) });
      // the card may leave the list: the page's own message says what happened and takes the focus (never the page itself)
      setMode(null);
      onDone({ message: decision === "approve" ? sentSaid(res, "approved", c.approved) : c.declined, focus: true });
      refresh().catch(() => {});
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      // the server refused the decision itself (another admin decided first, the card is out of date): the pop-up closes and the
      // page's own message says why, as a refusal, so it stays when the refresh takes the card away (QA 30 Dec, finding 1). A field
      // to fix (the amount, the reason), or no answer at all (offline, a server failure), stays in the pop-up with what was typed.
      const refused = Boolean(err?.data?.code) && err.data.code !== "INTERNAL_SERVER_ERROR" && !Object.keys(fields).length;
      if (refused) {
        setMode(null);
        onDone({ message: general, error: true, focus: true });
      } else {
        setErrors({ ...fields, form: general });
        focusFirstError(ref.current);
      }
      refresh().catch(() => {});
    }
  };
  const amount = formatPrice(r.amount);
  // what is being approved: a fixed amount (the provider accepted it, or another admin or the rules started it), or what the admin types
  // when deciding instead; its final button names the amount
  const typed = instead ? toPence(v.amount) : null;
  const finalLabel = mode === "decline" ? c.declineFinal
    : !instead ? fill(c.approveFinal, { amount })
    : typed && typed <= most ? fill(c.approveFinal, { amount: formatPrice(typed / 100) }) : c.approveFinalPlain;
  const asker = r.askedBy === "system" ? c.byRules : fill(c.by, { name: r.requestedBy || "an admin" });
  const caseLine = instead ? fill(c.insteadLead, { name: r.order.buyer, asked: formatPrice(r.askedPence / 100), left: formatPrice(most / 100) })
    : r.may === "accepted" ? fill(r.amountPence === r.askedPence ? c.acceptedAll : c.acceptedPart, { provider: r.provider, amount, asked: formatPrice(r.askedPence / 100) })
    : fill(c.oursLead, { who: asker, amount });
  const title = mode === "decline" ? c.declineTitle : instead ? fill(c.insteadTitle, { provider: r.provider }) : rule.own ? c.ownTitle : c.confirmTitle;
  // Decline's pop-up says what it said before: deciding instead, what was asked and what is left; the sole approver's own, why they may
  const lead = mode === "approve" ? caseLine : instead ? caseLine : rule.own ? c.ownLead : null;
  return (
    <>
      <button type="button" className="rt-cd__link rt-adm-danger" onClick={() => open("decline")} disabled={decide.isPending}>{c.decline}</button>
      {/* deciding instead of the provider with nothing left to refund: only Decline, and why (the user, 22 Dec) */}
      {instead && most <= 0 ? <span className="rt-adm-item__hint">{c.nothingLeft}</span> : <button type="button" className="button -sm -purple-1 text-white" onClick={() => open("approve")} disabled={decide.isPending} aria-haspopup="dialog">{c.approve}</button>}
      <Sheet open={Boolean(mode)} onClose={() => setMode(null)} title={title} closeLabel="Close" description={lead} busy={decide.isPending} unsaved={Boolean(v.note.trim() || v.own.trim())}>
        <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={(e) => { e.preventDefault(); send(mode); }}>
          {/* how the money goes back, for a fixed amount (r.back is worked out on that amount; deciding instead, it would be the most) */}
          {mode === "approve" && !instead && <HowBackNote back={r.back} kind="approve" />}
          {mode === "approve" && rule.own && <p className="rt-acc__note">{c.ownLead}</p>}
          {mode === "approve" && instead && field("rt-rf-amt", <>{c.insteadAmount}<Req /></>, fill(c.insteadAmountHint, { most: formatPrice(most / 100) }), errors.amountPence,
            <input id="rt-rf-amt" type="text" inputMode="decimal" className="rt-adm-num" value={v.amount} onChange={(e) => setV((x) => ({ ...x, amount: e.target.value }))} aria-invalid={errors.amountPence ? true : undefined} aria-describedby={describedBy("rt-rf-amt", c.insteadAmountHint, errors.amountPence)} />)}
          {(mode === "decline" || instead) && field("rt-rf-note", <>{mode === "decline" ? c.declineReason : c.insteadReason}<Req /></>, seenBy, errors.note,
            <TextArea id="rt-rf-note" rows={4} maxLength={1000} value={v.note} onChange={(e) => setV((x) => ({ ...x, note: e.target.value }))} aria-invalid={errors.note ? true : undefined} aria-describedby={describedBy("rt-rf-note", seenBy, errors.note)} />)}
          {rule.own && field("rt-rf-own", <>{c.ownReason}<Req /></>, c.ownHint, errors.ownReason,
            <TextArea id="rt-rf-own" rows={3} maxLength={500} value={v.own} onChange={(e) => setV((x) => ({ ...x, own: e.target.value }))} aria-invalid={errors.ownReason ? true : undefined} aria-describedby={describedBy("rt-rf-own", c.ownHint, errors.ownReason)} />)}
          {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
          <div className="rt-pws-set__actions">
            <button type="submit" className={mode === "decline" ? "button -md -outline-red-3 text-red-3" : "button -md -purple-1 text-white"} disabled={decide.isPending} aria-busy={decide.isPending || undefined}>{finalLabel}</button>
            <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={() => setMode(null)} disabled={decide.isPending}>Cancel</button>
          </div>
        </form>
      </Sheet>
    </>
  );
}

/** "Ask on the customer's behalf" (M5-15, Q2): a customer who contacted us; their provider is asked for all that is left, as if they
 *  asked from their account, and decides it under its terms. */
export function AskForCustomerForm({ order, onDone }) {
  const ask = api.admin.refunds.askForCustomer.useMutation();
  const refresh = useMoneyRefresh();
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  const ref = useRef(null);
  const c = A.refunds;
  const submit = async (e) => {
    e.preventDefault();
    const found = reason.trim().length < 10 ? { reason: "Enter the customer’s reason, in at least 10 characters." } : {};
    setErrors(found);
    if (found.reason) return focusFirstError(ref.current);
    try {
      await ask.mutateAsync({ orderId: order.id, reason: reason.trim() });
      onDone(fill(c.asked, { provider: order.provider.name }));
      refresh().catch(() => {});
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setErrors({ ...fields, form: general });
      focusFirstError(ref.current);
    }
  };
  return (
    <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={submit}>
      <p className="rt-acc__note">{fill(c.askLead, { provider: order.provider.name, left: formatPrice(order.left) })}</p>
      {field("rt-rf-ask", <>{c.askReason}<Req /></>, c.askHint, errors.reason, <TextArea id="rt-rf-ask" rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={errors.reason ? true : undefined} aria-describedby={describedBy("rt-rf-ask", c.askHint, errors.reason)} />)}
      {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
      <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={ask.isPending}>{fill(c.askTitle, { provider: order.provider.name })}</button>
    </form>
  );
}

// "Start a refund" on an order: amount (up to what is left) and reason; a second admin approves it.
export function RefundRequestForm({ order, onDone }) {
  const request = api.admin.refunds.request.useMutation();
  const refresh = useMoneyRefresh();
  const [v, setV] = useState({ amount: order.left.toFixed(2), reason: "", extra: "" });
  const [errors, setErrors] = useState({});
  const ref = useRef(null);
  const c = A.refunds;
  // one learner's first aid refunded on its own (decided 14 Dec 2026): its price, and the order shows it refunded once approved
  const extras = (order.extras || []).filter((x) => !x.refunded);
  const extra = extras.find((x) => x.ref === v.extra) || null;
  const pick = (ref) => setV((x) => ({ ...x, extra: ref, amount: ref ? extras.find((e) => e.ref === ref).price.toFixed(2) : order.left.toFixed(2) }));
  const hint = extra ? `The price of this first aid: ${formatPrice(extra.price)}.` : c.amountHint.replace("{left}", formatPrice(order.left));
  const submit = async (e) => {
    e.preventDefault();
    const found = {};
    const pence = toPence(v.amount);
    if (!pence || pence <= 0) found.amountPence = "Enter an amount in pounds and pence, like 50 or 12.50.";
    else if (pence > Math.round(order.left * 100)) found.amountPence = `Enter ${formatPrice(order.left)} or less.`;
    if (v.reason.trim().length < 3) found.reason = "Enter why the refund is asked for.";
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(ref.current);
    try {
      await request.mutateAsync({ orderId: order.id, amountPence: pence, reason: v.reason.trim(), ...(extra ? { extraRef: extra.ref } : {}) });
      onDone(c.requested);
      refresh().catch(() => {});
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setErrors({ ...fields, form: general });
      focusFirstError(ref.current);
    }
  };
  return (
    <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={submit}>
      <p className="rt-acc__note">{c.requestLead}</p>
      {extras.length > 0 && field("rt-rf-what", "What to refund", null, errors.extraRef, <FieldSelect id="rt-rf-what" label="What to refund" value={v.extra} onChange={pick} invalid={Boolean(errors.extraRef)}
        options={[{ value: "", label: "The booking" }, ...extras.map((x) => ({ value: x.ref, label: `First aid for ${x.learner} (${x.ref}), ${formatPrice(x.price)}` }))]} />)}
      {field("rt-rf-amount", <>{c.amount}<Req /></>, hint, errors.amountPence, <input id="rt-rf-amount" type="text" inputMode="decimal" className="rt-adm-num" value={v.amount} readOnly={Boolean(extra)} onChange={(e) => setV((x) => ({ ...x, amount: e.target.value }))} aria-invalid={errors.amountPence ? true : undefined} aria-describedby={describedBy("rt-rf-amount", hint, errors.amountPence)} />)}
      {field("rt-rf-reason", <>{c.reason}<Req /></>, null, errors.reason, <TextArea id="rt-rf-reason" rows={4} maxLength={500} value={v.reason} onChange={(e) => setV((x) => ({ ...x, reason: e.target.value }))} aria-invalid={errors.reason ? true : undefined} aria-describedby={describedBy("rt-rf-reason", null, errors.reason)} />)}
      {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
      <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={request.isPending}>{c.requestTitle}</button>
    </form>
  );
}

// "Record a dispute" on a card order: amount, what the card holder says, and the evidence deadline.
export function DisputeForm({ order, onDone }) {
  const open = api.admin.disputes.open.useMutation();
  const refresh = useMoneyRefresh();
  const [v, setV] = useState({ amount: order.disputable.toFixed(2), reason: "", due: "" });
  const [errors, setErrors] = useState({});
  const ref = useRef(null);
  const c = A.disputes;
  const submit = async (e) => {
    e.preventDefault();
    const found = {};
    const pence = toPence(v.amount);
    if (!pence || pence <= 0) found.amountPence = "Enter an amount in pounds and pence.";
    else if (pence > Math.round(order.disputable * 100)) found.amountPence = `Enter ${formatPrice(order.disputable)} or less.`;
    if (v.reason.trim().length < 3) found.reason = "Enter what the dispute is about.";
    if (!v.due) found.evidenceDue = "Enter the date the evidence is due.";
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(ref.current);
    try {
      await open.mutateAsync({ orderId: order.id, amountPence: pence, reason: v.reason.trim(), evidenceDue: v.due });
      onDone(c.opened);
      refresh().catch(() => {});
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setErrors({ ...fields, form: general });
      focusFirstError(ref.current);
    }
  };
  return (
    <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={submit}>
      {field("rt-dp-amount", <>{c.amount}<Req /></>, null, errors.amountPence, <input id="rt-dp-amount" type="text" inputMode="decimal" className="rt-adm-num" value={v.amount} onChange={(e) => setV((x) => ({ ...x, amount: e.target.value }))} aria-invalid={errors.amountPence ? true : undefined} aria-describedby={describedBy("rt-dp-amount", null, errors.amountPence)} />)}
      {field("rt-dp-reason", <>{c.reason}<Req /></>, c.reasonHint, errors.reason, <TextArea id="rt-dp-reason" rows={3} maxLength={500} value={v.reason} onChange={(e) => setV((x) => ({ ...x, reason: e.target.value }))} aria-invalid={errors.reason ? true : undefined} aria-describedby={describedBy("rt-dp-reason", c.reasonHint, errors.reason)} />)}
      {field("rt-dp-due", <>{c.due}<Req /></>, c.dueHint, errors.evidenceDue, <DateField id="rt-dp-due" value={v.due} onChange={(d) => setV((x) => ({ ...x, due: d }))} invalid={Boolean(errors.evidenceDue)} describedBy={describedBy("rt-dp-due", c.dueHint, errors.evidenceDue)} />)}
      {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
      <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={open.isPending}>{c.openTitle}</button>
    </form>
  );
}

/** A late or stray payment's refund Stripe failed (OR-4, Q1): shown first in Failed, with Paid back another way (a note), which asks
 *  Stripe first on the server (Q1-B) and clears it. */
export function LateRefund({ late: l, onDone }) {
  const me = useAdminAccess();
  const settle = api.admin.refunds.latePaidAnotherWay.useMutation();
  const refresh = useMoneyRefresh();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  const ref = useRef(null);
  const c = A.refunds;
  const amount = formatPrice(l.amount);
  const send = async (e) => {
    e.preventDefault();
    if (note.trim().length < 10) { setErrors({ note: "Say how it was paid back, in at least 10 characters." }); return focusFirstError(ref.current); }
    try {
      await settle.mutateAsync({ stripeRefundId: l.stripeRefundId, note: note.trim() });
      setOpen(false);
      onDone(c.late.done);
      refresh().catch(() => {});
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setErrors({ ...fields, form: general });
      focusFirstError(ref.current);
    }
  };
  return (
    <li className="rt-acc__card rt-adm-item">
      <div className="rt-adm-item__body">
        <p className="rt-acc__note">{fill(l.stray ? c.late.stray : c.late.line, { amount, ref: l.ref, reason: reasonWords(l.reason) })}</p>
        <small className="rt-adm-refund__line">{l.stripeRefundId}</small>
      </div>
      {me?.permissions?.includes("refunds") && (
        <div className="rt-adm-item__actions">
          <button type="button" className="button -sm -purple-1 text-white" onClick={() => { setNote(""); setErrors({}); setOpen(true); }}>{c.another}</button>
        </div>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title={c.anotherTitle} closeLabel="Close" description={fill(c.late.lead, { amount })} busy={settle.isPending} unsaved={Boolean(note.trim())}>
        <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={send}>
          {field("rt-rf-late", <>{c.anotherLabel}<Req /></>, c.anotherHint, errors.note, <TextArea id="rt-rf-late" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={errors.note ? true : undefined} aria-describedby={describedBy("rt-rf-late", c.anotherHint, errors.note)} />)}
          {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
          <div className="rt-pws-set__actions">
            <button type="submit" className="button -md -purple-1 text-white" disabled={settle.isPending}>{c.anotherTitle}</button>
            <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={() => setOpen(false)} disabled={settle.isPending}>Cancel</button>
          </div>
        </form>
      </Sheet>
    </li>
  );
}
