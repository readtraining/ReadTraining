"use client";

import React, { useState } from "react";
import { pw } from "@/data/providerWorkspace";
import { Confirm } from "./settingsForm";

const copy = pw.orders.link;
// how often an order page asks again while its payment link waits to be paid (the provider's and our team's order pages)
export const WAITING_CHECK_MS = 10000;
const when = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(" at ", ", ");

// A payment link still waiting for the customer (M5-38), on an order's page: when it ends, and for whoever sent it (the provider's
// order roles for its own links, our team for any) Copy link, Resend (to the same email or a corrected one) and Cancel. `link`: the
// API's answer (provider.orders.link / admin.orders.linkOf: state, deadline, url, email); `act`: false when this reader may only read
// (a provider looking at our team's link on its date, or a role that can't take orders), with `notYours` saying who to contact.
export default function PaymentLinkPanel({ waitingUntil, link, act, notYours, onResend, onCancel, busy }) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [said, setSaid] = useState("");
  const l = link?.data;
  const stopped = l?.state === "stopped";
  const blocked = l?.state === "blocked";
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(l.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setError(copy.copyFailed);
    }
  };
  const resend = async (e) => {
    e?.preventDefault();
    setError("");
    const to = email.trim().toLowerCase();
    if (editing && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) return setError(copy.badEmail);
    try {
      const r = await onResend(editing ? to : undefined);
      setSaid(copy.resent.replace("{email}", r.email));
      setEditing(false);
      setEmail("");
    } catch (err) {
      setError(err?.message || copy.failed);
    }
  };
  return (
    <section className="rt-acc__card rt-pws-link" aria-labelledby="rt-pws-link-h">
      {/* the heading with the link's actions on its right (on phones under it); changing the email opens its field with its own buttons */}
      <div className="rt-acc__cardhead rt-pws-link__head">
        <h2 className="rt-acc__h2" id="rt-pws-link-h">{copy.title}</h2>
        {act && !editing && (
          <div className="rt-pws-link__actions">
            {l?.url && <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={copyLink}>{copied ? copy.copied : copy.copy}</button>}
            <button type="button" className="button -sm -purple-1 text-white" onClick={resend} disabled={busy}>{stopped ? copy.resendFresh : copy.resend}</button>
            <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => { setEditing(true); setError(""); }}>{copy.changeEmail}</button>
            <button type="button" className="button -sm -outline-red-3 text-red-3" onClick={() => setAsking(true)} disabled={busy}>{copy.cancel}</button>
          </div>
        )}
      </div>
      <p className="rt-acc__note">{copy.waiting.replace("{date}", when(waitingUntil))}</p>
      {stopped && <p className="rt-acc__notice -warn" role="status">{copy.stopped}</p>}
      {blocked && <p className="rt-acc__notice -critical" role="status">{copy.blocked.replace("{reason}", l.blocked)}</p>}
      {!act && <p className="rt-acc__note">{notYours}</p>}
      {act && (
        <>
          {said && <p className="rt-acc__notice -ok" role="status">{said}</p>}
          {error && <p className="rt-acc__notice -critical" role="alert">{error}</p>}
          {editing && (
            <form className="rt-pws-link__email" onSubmit={resend} noValidate>
              <div className="rt-field">
                <label htmlFor="rt-pws-link-email">{copy.newEmail}</label>
                <input id="rt-pws-link-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={l?.email ?? ""} autoFocus />
              </div>
              <div className="rt-pws-link__actions">
                <button type="submit" className="button -sm -purple-1 text-white" disabled={busy}>{copy.sendTo}</button>
                <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => { setEditing(false); setError(""); }}>{copy.keepEmail}</button>
              </div>
            </form>
          )}
          <Confirm danger open={asking} onClose={() => setAsking(false)} title={copy.cancelTitle} text={copy.cancelText} confirmLabel={copy.cancelConfirm} busy={busy} error={error}
            onConfirm={async () => { setError(""); try { await onCancel(); setAsking(false); } catch (err) { setError(err?.message || copy.failed); } }} />
        </>
      )}
    </section>
  );
}
