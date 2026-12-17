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
    if (!full && limitPence !== null && limitPence !== undefined && Math.round(r.amount * 100) > limitPence) return { ok: false, why: A.refunds.overLimit };
    return { ok: true };
  };
}

// Approve / Decline for one request; Decline asks for the reason in a sheet.
// How the money given back reaches the buyer (API howBack): approving or cancelling only records it, so our team refunds the part
// paid online in Stripe, or pays a staff booking back by bank transfer; a wallet part goes back by itself. `back` is null when there
// is nothing to say (a refund already decided).
const outsideStep = (back) => (back.outside > 0 && back.via !== "none" ? A.back[back.via].replace("{amount}", formatPrice(back.outside)) : null);
/** Before deciding: "When you approve, refund £40.00 in Stripe; £10.00 goes back to their wallet by itself." */
export function HowBackNote({ back, kind }) {
  if (!back) return null;
  const steps = [outsideStep(back), back.wallet > 0 ? A.back.wallet.replace("{amount}", formatPrice(back.wallet)) : null].filter(Boolean);
  return steps.length ? <p className="rt-acc__note">{A.back[kind].replace("{steps}", steps.join("; "))}</p> : null;
}
/** After it is recorded, what is left for the admin to do (`kind`: approved or cancelled), else `plain` */
export function howBackSaid(back, kind, plain) {
  if (!back) return plain;
  const outside = outsideStep(back);
  const wallet = back.wallet > 0 ? A.back.walletDone.replace("{amount}", formatPrice(back.wallet)) : null;
  if (outside) return A.back[kind].replace("{steps}", [outside, wallet].filter(Boolean).join("; "));
  return wallet ? A.back[`${kind}Wallet`].replace("{wallet}", wallet) : plain;
}

export function RefundDecision({ refund, limitPence, onDone }) {
  const rule = useRefundRule()(refund, limitPence);
  const decide = api.admin.refunds.decide.useMutation();
  const refresh = useMoneyRefresh();
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState("");
  const [ownAsk, setOwnAsk] = useState(null); // "approve" | "decline": the sole approver's reason, asked first
  const [ownReason, setOwnReason] = useState("");
  const [error, setError] = useState("");
  const ref = useRef(null);
  const c = A.refunds;
  const go = async (decision) => {
    setError("");
    if (decision === "decline" && !rule.own && !note.trim()) {
      setError("Enter why the refund is declined.");
      return focusFirstError(ref.current);
    }
    if (rule.own && ownReason.trim().length < 10) {
      setError(c.ownReasonError);
      return focusFirstError(ref.current);
    }
    try {
      const why = ownReason.trim();
      const res = await decide.mutateAsync({ id: refund.id, decision, note: decision === "decline" ? (rule.own ? why : note.trim()) : undefined, ownReason: rule.own ? why : undefined });
      // said at once; the money lists read again behind it (that can take a few seconds)
      setDeclining(false);
      setOwnAsk(null);
      onDone(decision === "approve" ? howBackSaid(res?.back, "approved", c.approved) : c.declined);
      refresh().catch(() => {});
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      if (decision === "decline" || rule.own) setError(fields.note || fields.ownReason || general);
      else onDone(general);
    }
  };
  if (refund.status !== "requested") return null;
  if (!rule.ok) return rule.why ? <p className="rt-adm-item__hint">{rule.why}</p> : null;
  // the sole approver's own refund: both buttons ask why first (logged as their own request), as provider approvals do
  if (rule.own) {
    return (
      <>
        <button type="button" className="rt-cd__link rt-adm-danger" onClick={() => { setError(""); setOwnAsk("decline"); }}>{c.decline}</button>
        <button type="button" className="button -sm -purple-1 text-white" onClick={() => { setError(""); setOwnAsk("approve"); }}>{c.approve} {formatPrice(refund.amount)}</button>
        <Sheet open={Boolean(ownAsk)} onClose={() => setOwnAsk(null)} title={ownAsk === "decline" ? c.declineTitle : c.ownTitle} closeLabel="Close" description={c.ownLead}>
          <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={(e) => { e.preventDefault(); go(ownAsk); }}>
            {field("rt-rf-own", <>{c.ownReason}<Req /></>, c.ownHint, error, <TextArea id="rt-rf-own" rows={3} maxLength={500} value={ownReason} onChange={(e) => setOwnReason(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={describedBy("rt-rf-own", c.ownHint, error)} />)}
            <div className="rt-pws-set__actions">
              <button type="submit" className={ownAsk === "decline" ? "button -md -outline-red-3 text-red-3" : "button -md -purple-1 text-white"} disabled={decide.isPending}>{ownAsk === "decline" ? c.decline : `${c.approve} ${formatPrice(refund.amount)}`}</button>
              <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={() => setOwnAsk(null)} disabled={decide.isPending}>Cancel</button>
            </div>
          </form>
        </Sheet>
      </>
    );
  }
  return (
    <>
      <button type="button" className="rt-cd__link rt-adm-danger" onClick={() => setDeclining(true)}>{c.decline}</button>
      <button type="button" className="button -sm -purple-1 text-white" onClick={() => go("approve")} disabled={decide.isPending}>{c.approve} {formatPrice(refund.amount)}</button>
      <Sheet open={declining} onClose={() => setDeclining(false)} title={c.declineTitle} closeLabel="Close">
        <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={(e) => { e.preventDefault(); go("decline"); }}>
          {field("rt-rf-note", <>{c.declineReason}<Req /></>, c.declineHint, error, <TextArea id="rt-rf-note" rows={4} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={describedBy("rt-rf-note", c.declineHint, error)} />)}
          <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={decide.isPending}>{c.decline}</button>
        </form>
      </Sheet>
    </>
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
  const [v, setV] = useState({ amount: order.left.toFixed(2), reason: "", due: "" });
  const [errors, setErrors] = useState({});
  const ref = useRef(null);
  const c = A.disputes;
  const submit = async (e) => {
    e.preventDefault();
    const found = {};
    const pence = toPence(v.amount);
    if (!pence || pence <= 0) found.amountPence = "Enter an amount in pounds and pence.";
    else if (pence > Math.round(order.left * 100)) found.amountPence = `Enter ${formatPrice(order.left)} or less.`;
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
