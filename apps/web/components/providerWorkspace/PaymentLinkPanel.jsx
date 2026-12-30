"use client";

import React, { useState } from "react";
import { pw } from "@/data/providerWorkspace";
import { Confirm } from "./settingsForm";

const copy = pw.orders.link;
// how often an order page asks again while its payment link waits to be paid (the provider's and our team's order pages)
export const WAITING_CHECK_MS = 10000;
const when = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(" at ", ", ");

// A payment link still waiting for the customer (M5-38), on an order's page: when it ends, and for whoever sent it (the provider's
// order roles for its own links, our team for any) the link with Copy, then Resend (to the same email or a corrected one), Change
// email and Cancel order (nothing is booked until it is paid, so it is the order that is cancelled). `link`: the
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
      document.getElementById("rt-pws-link-url")?.select();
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
      // renewed but not emailed (L2): said as a warning, so the sender copies the link themselves
      setSaid({ text: (r.emailed === false ? copy.resentNotEmailed : copy.resent).replace("{email}", r.email), warn: r.emailed === false });
      setEditing(false);
      setEmail("");
    } catch (err) {
      setError(err?.message || copy.failed);
    }
  };
  return (
    <section className="rt-acc__card rt-pws-link" aria-labelledby="rt-pws-link-h">
      {/* the title, what is happening, the link to share (the site's link-and-Copy box, as the course address), then one row of
          actions: Resend first, Cancel order apart on the right; Change email opens its field in that row's place */}
      <div className="rt-acc__cardhead"><h2 className="rt-acc__h2" id="rt-pws-link-h">{copy.title}</h2></div>
      <p className="rt-acc__note">{copy.waiting.replace("{date}", when(waitingUntil))}</p>
      {stopped && <p className="rt-acc__notice -warn" role="status">{copy.stopped}</p>}
      {blocked && <p className="rt-acc__notice -critical" role="status">{copy.blocked.replace("{reason}", l.blocked)}</p>}
      {!act && <p className="rt-acc__note">{notYours}</p>}
      {act && (
        <>
          {/* only a link the customer can pay: a stopped or blocked one says so above, and Resend makes a new one */}
          {l?.url && !stopped && !blocked && (
            <div className="rt-field rt-pws-link__url">
              <label htmlFor="rt-pws-link-url">{copy.urlLabel}</label>
              <div className="rt-pws-course-addrow">
                <input id="rt-pws-link-url" value={l.url} readOnly onFocus={(e) => e.target.select()} />
                <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={copyLink}>{copied ? copy.copied : copy.copy}</button>
              </div>
              <span className="rt-sr" role="status">{copied ? copy.copiedSaid : ""}</span>
            </div>
          )}
          {said && <p className={`rt-acc__notice ${said.warn ? "-warn" : "-ok"}`} role="status">{said.text}</p>}
          {error && <p className="rt-acc__notice -critical" role="alert">{error}</p>}
          {!editing && (
            <div className="rt-pws-link__actions">
              <button type="button" className="button -sm -purple-1 text-white" onClick={resend} disabled={busy}>{stopped ? copy.resendFresh : copy.resend}</button>
              <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => { setEditing(true); setError(""); }}>{copy.changeEmail}</button>
              <button type="button" className="button -sm -outline-red-3 text-red-3 rt-pws-link__cancel" onClick={() => setAsking(true)} disabled={busy}>{copy.cancel}</button>
            </div>
          )}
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
