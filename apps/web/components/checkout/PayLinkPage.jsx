"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { payLink as copy } from "@/data/payLink";
import { formatDateRange, formatPrice } from "@/lib/format";
import { CONTACT, sendForm } from "@/lib/forms";
import { blankLearners, learnerProblems, missingLines, payAddress } from "@/lib/payLink";
import { confirmationHref } from "@/lib/checkout";
import { providerHref } from "@/lib/providers";
import { methodName } from "@/lib/taxonomy";
import { focusFirstError } from "@/lib/focusFirstError";
import { api } from "@/lib/trpc/react";
import FormGate from "@/components/forms/FormGate";
import CardPayment from "./CardPayment";

// a course line's dates (none for self-paced) and its place (the venue, or how it is taught): the booking's line and the learners' heading
const whenWhere = (l) => [l.startsOn && l.method !== "self-paced" ? formatDateRange(l.startsOn, l.endsOn) : null, l.venue ? [l.venue.name, l.venue.city].filter(Boolean).join(", ") : l.method ? methodName(l.method) : null].filter(Boolean);

const POLL_MS = 3000; // while Stripe's word on a payment just made is on its way
const fill = (text, vars) => Object.entries(vars).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v ?? ""), text);

// A payment link's pay page (M5-38): /pay/<BK-ref>?k=<pay code>. An order a provider or our team took by phone, waiting for the
// customer's payment until its deadline. Read from the server (API checkout.payLink.view), never cached; anyone without the right code
// is told the link isn't valid. The customer fills in who is going when the person booking left that to them (decision H), then pays
// by card in Stripe's own fields (never Klarna, never a wallet). The booking is made by Stripe's webhook, so after Pay the page asks
// again every few seconds until it is paid. A link that has ended, stopped taking cards, can't be paid (decision G) or was refunded
// says so, with who to contact.
export default function PayLinkPage({ refParam }) {
  const [addr, setAddr] = useState(null);
  const [confirming, setConfirming] = useState(false);
  // back from a bank's check or Klarna that didn't go through (Stripe's redirect_status=failed): the form says so (outside review #4, #20)
  const [returnedFailed, setReturnedFailed] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setAddr(payAddress(refParam, window.location.search));
    // back from a bank's check (Stripe's return_url): its answer is on the way
    if (q.get("redirect_status") === "succeeded") setConfirming(true);
    if (q.get("redirect_status") === "failed") setReturnedFailed(true);
  }, [refParam]);
  const ready = Boolean(addr?.ref && addr?.code);
  const view = api.checkout.payLink.view.useQuery(
    { ref: addr?.ref ?? "", code: addr?.code ?? "" },
    { enabled: ready, retry: (n, e) => e?.data?.code !== "NOT_FOUND" && e?.data?.code !== "FORBIDDEN" && n < 2, refetchInterval: (q) => (confirming && q.state.data?.state === "open" ? POLL_MS : false), refetchOnWindowFocus: true },
  );

  if (addr && !ready) return <Notice tone="failed" title={copy.notFound.title} text={copy.notFound.text} />;
  if (!addr || view.isLoading) return <Checking />;
  if (view.error) {
    const code = view.error.data?.code;
    if (code === "NOT_FOUND") return <Notice tone="failed" title={copy.notFound.title} text={copy.notFound.text} />;
    // payment links are switched off on this copy (decision E): the server's own words
    if (code === "FORBIDDEN") return <Notice tone="failed" title={copy.off} text={view.error.message} contact={{ readTraining: true }} />;
    return <Notice tone="failed" title={copy.loadFailed.title} text={copy.loadFailed.text} retry={() => view.refetch()} />;
  }
  const d = view.data;
  const vars = { sender: d.sender.name, reason: d.blocked ?? "", deadline: d.deadlineText ?? "" };
  if (d.state === "paid") return <Notice tone="done" title={copy.paid.title} text={copy.paid.text} reference={d.ref} action={d.view ? { label: copy.paid.view, href: confirmationHref(d.ref, d.view) } : null} />;
  if (confirming && d.state === "open") return <Notice tone="waiting" title={copy.confirming.title} text={copy.confirming.text} reference={d.ref} live />;
  if (d.state !== "open") return <Notice tone="failed" title={copy[d.state].title} text={fill(copy[d.state].text, vars)} reference={d.ref} contact={d.sender} />;
  return (
    <FormGate form="payLink" headingLevel={1}>
      <PayForm d={d} addr={addr} returnedFailed={returnedFailed} onPaid={() => { setConfirming(true); view.refetch(); }} onChanged={() => view.refetch()} />
    </FormGate>
  );
}

function Section({ children }) {
  return (
    <section className="rt-bk layout-pt-md layout-pb-lg">
      <div className="container"><div className="rt-ck__done">{children}</div></div>
    </section>
  );
}

function Checking() {
  return (
    <section className="rt-bk layout-pt-lg layout-pb-lg" aria-busy="true">
      <div className="container"><h1 className="rt-bk__h1">{copy.checking}</h1></div>
    </section>
  );
}

const ICONS = {
  done: <path d="M5 12l5 5L20 7" />,
  waiting: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2" /></>,
  failed: <><path d="M12 7v6" /><path d="M12 17h.01" /></>,
};
// one result card: paid, confirming, or a link that can't be paid now, with who to contact
function Notice({ tone, title, text, reference, action, contact, retry, live = false }) {
  const head = useRef(null);
  useEffect(() => head.current?.focus(), [title]);
  return (
    <Section>
      <title>{`${title} | ReadTraining`}</title>
      <div className="rt-ck__card rt-ck__donehead" role={tone === "failed" ? "alert" : "status"} aria-live={live ? "polite" : undefined}>
        <span className={`rt-ck__tick${tone === "done" ? "" : ` -${tone}`}`} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">{ICONS[tone]}</svg>
        </span>
        <h1 className="rt-bk__h1" tabIndex={-1} ref={head}>{title}</h1>
        {reference && <p className="rt-ck__ref">{copy.reference}: <strong>{reference}</strong></p>}
        <p className="rt-ck__lead">{text}</p>
        {(action || contact || retry) && (
          <div className="rt-ck__actions -center">
            {action && <Link href={action.href} className="button -md -purple-1 text-white">{action.label}</Link>}
            {contact?.readTraining && <a href={CONTACT.phoneHref} className="button -md -outline-purple-1 text-purple-1">{copy.call.readTraining} {CONTACT.phone}</a>}
            {retry && <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={retry}>{copy.loadFailed.retry}</button>}
          </div>
        )}
      </div>
    </Section>
  );
}

function PayForm({ d, addr, returnedFailed, onPaid, onChanged }) {
  const missing = missingLines(d);
  const [learners, setLearners] = useState(() => blankLearners(d));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [status, setStatus] = useState(returnedFailed ? "failed" : "idle"); // idle | paying | declined | failed
  const [message, setMessage] = useState(returnedFailed ? copy.failed : "");
  const card = useRef(null);
  const formRef = useRef(null);
  const head = useRef(null);
  useEffect(() => head.current?.focus(), []);
  // the providers named once each, for the terms sentence
  const providers = useMemo(() => [...new Map(d.lines.map((l) => [l.provider.name, l.provider])).values()], [d.lines]);
  const total = formatPrice(d.totalPence / 100);

  const saveLearners = async (e) => {
    e.preventDefault();
    const found = learnerProblems(learners);
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(formRef.current);
    setSaving(true);
    setMessage("");
    try {
      await sendForm("payLink", { action: "learners", ref: addr.ref, code: addr.code, learners: learners.map(({ key: _k, ...x }) => ({ ...x, firstName: x.firstName.trim(), lastName: x.lastName.trim(), email: x.email.trim().toLowerCase(), phone: x.phone.trim() || undefined })) });
      setSaved(true);
      onChanged();
    } catch (err) {
      setMessage(err?.message || copy.failed);
    } finally {
      setSaving(false);
    }
  };

  const pay = async () => {
    if (missing.length) return setMessage(copy.needLearners);
    setMessage("");
    const checked = await card.current?.submit();
    if (!checked?.ok) return; // Stripe shows its own message under the field
    setStatus("paying");
    try {
      const started = await sendForm("payLink", { action: "pay", ref: addr.ref, code: addr.code });
      if (started.paid) return onPaid();
      const done = await card.current.confirm(started.clientSecret, { billing: { name: d.buyerName || undefined, address: { country: "GB" } }, returnUrl: window.location.href });
      if (done.error) {
        setStatus(done.error.type === "card_error" ? "declined" : "failed");
        setMessage(done.error.type === "card_error" ? done.error.message || copy.declined : copy.failed);
        onChanged(); // five refused cards stop the link: the page then says so
        return;
      }
      onPaid();
    } catch (err) {
      setStatus("failed");
      setMessage(err?.message || copy.failed);
      onChanged();
    }
  };

  const set = (key, field, value) => {
    setLearners((xs) => xs.map((x) => (x.key === key ? { ...x, [field]: value } : x)));
    // its error goes as soon as the field is changed; Save checks everything again
    setErrors((e) => (e[key]?.[field] ? { ...e, [key]: { ...e[key], [field]: undefined } } : e));
  };
  return (
    <Section>
      <title>{`${copy.title} | ReadTraining`}</title>
      <div className="rt-ck__card rt-ck__donehead rt-pay__head">
        <h1 className="rt-bk__h1" tabIndex={-1} ref={head}>{copy.title}</h1>
        <p className="rt-ck__ref">{copy.reference}: <strong>{d.ref}</strong></p>
        <p className="rt-ck__lead">{fill(copy.lead, { sender: d.sender.name, deadline: d.deadlineText })}</p>
      </div>

      <section className="rt-ck__card rt-pay__booking" aria-labelledby="rt-pay-booking-h">
        <h2 className="rt-ck__h2" id="rt-pay-booking-h">{copy.courses}</h2>
        <ul className="rt-ck__booked">
          {d.lines.map((l, i) => (
            <li key={`${l.title}${i}`}>
              <div className="rt-ck__itemtop"><b>{l.title}{l.packageName ? ` (${l.packageName})` : ""}</b><span>{formatPrice(l.totalPence / 100)}</span></div>
              <p>{[...whenWhere(l), copy.places(l.quantity), fill(copy.provided, { name: l.provider.name })].join(" · ")}</p>
              {l.learners.length > 0 && <p className="rt-pay__who">{l.learners.join(", ")}</p>}
              {l.extrasPence > 0 && <p className="rt-ck__fanote">{copy.firstAid}: {formatPrice(l.extrasPence / 100)}</p>}
            </li>
          ))}
        </ul>
        <div className="rt-bk__total"><span>{copy.total}</span><strong>{total}</strong></div>
      </section>

      {missing.length > 0 && (
        <section className="rt-ck__card" aria-labelledby="rt-pay-who-h">
          <h2 className="rt-ck__h2" id="rt-pay-who-h">{copy.learnersTitle}</h2>
          <p className="rt-ck__lead">{copy.learnersLead}</p>
          <form ref={formRef} className="rt-pay__learners" onSubmit={saveLearners} noValidate>
            {/* each course with its learners in the checkout's learner cards: the fields in pairs whose boxes line up, whatever
                error sits above one of them (none of the checkout's options: a payment link has no billing details to copy) */}
            {missing.map((m) => (
              <div key={m.line} className="rt-ck__course">
                <h3 className="rt-ck__h3">{m.title}</h3>
                <p className="rt-ck__meta">{whenWhere(d.lines[m.line]).join(" · ")}</p>
                {learners.filter((x) => x.line === m.line).map((x, n) => {
                  const field = (f) => {
                    const id = `pay-${x.key}-${f}`;
                    const err = errors[x.key]?.[f];
                    return (
                      <div className="rt-field">
                        <label htmlFor={id}>{copy.fields[f]}</label>
                        {err && <p className="rt-q__err" id={`${id}-e`}><span className="rt-sr">Error: </span>{err}</p>}
                        <input id={id} type={f === "email" ? "email" : f === "phone" ? "tel" : "text"} autoComplete="off" value={x[f]} onChange={(e) => set(x.key, f, e.target.value)} aria-invalid={err ? true : undefined} aria-describedby={err ? `${id}-e` : undefined} maxLength={f === "email" ? 254 : f === "phone" ? 30 : 80} />
                      </div>
                    );
                  };
                  return (
                    <fieldset key={x.key} className="rt-ck__delegate">
                      <legend>{copy.learnerN(n + 1)}<span className="rt-sr"> on {m.title}</span></legend>
                      <div className="rt-ck__fields">
                        <div className="rt-contact__pair">{field("firstName")}{field("lastName")}</div>
                        <div className="rt-contact__pair">{field("email")}{field("phone")}</div>
                      </div>
                    </fieldset>
                  );
                })}
              </div>
            ))}
            <div className="rt-ck__actions">
              <button type="submit" className="button -md -purple-1 text-white" disabled={saving}>{saving ? copy.savingLearners : copy.saveLearners}</button>
            </div>
          </form>
        </section>
      )}
      {saved && missing.length === 0 && <p className="rt-acc__notice -ok" role="status">{copy.learnersSaved}</p>}

      <section className="rt-ck__card rt-pay__card" aria-labelledby="rt-pay-card-h">
        <h2 className="rt-ck__h2" id="rt-pay-card-h">{copy.payTitle}</h2>
        <p className="rt-ck__lead">{copy.payLead}</p>
        {d.lines.length > 0 && <CardPayment ref={card} amountPence={d.totalPence} method="card" />}
        {message && <p className="rt-acc__notice -critical" role="alert">{message}</p>}
        <p className="rt-ck__terms">
          {copy.terms.before} <Link href={copy.terms.ours.href} target="_blank" rel="noopener">{copy.terms.ours.label}<span className="rt-sr"> {copy.terms.newTab}</span></Link>
          {providers.map((p) => (
            <React.Fragment key={p.name}> {copy.terms.and} {p.slug ? <Link href={`${providerHref(p.slug)}#terms`} target="_blank" rel="noopener">{fill(copy.terms.theirs, { name: p.name })}<span className="rt-sr"> {copy.terms.newTab}</span></Link> : fill(copy.terms.theirs, { name: p.name })}</React.Fragment>
          ))}
          . {copy.agent}
        </p>
        <div className="rt-ck__actions">
          <button type="button" className="button -md -purple-1 text-white rt-ck__paybtn" onClick={pay} disabled={status === "paying" || missing.length > 0} aria-busy={status === "paying" || undefined}>{status === "paying" ? copy.paying : copy.pay(total)}</button>
        </div>
        {missing.length > 0 && <p className="rt-acc__note">{copy.needLearners}</p>}
      </section>
    </Section>
  );
}
