"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { dateChoice as copy } from "@/data/dateChoice";
import { formatDate, formatPrice } from "@/lib/format";
import { contactHref, sendForm } from "@/lib/forms";
import { choiceAddress } from "@/lib/dateChoice";
import { methodName } from "@/lib/taxonomy";
import { api } from "@/lib/trpc/react";
import FormGate from "@/components/forms/FormGate";

// A cancelled date's choice page (M5-41, plan §3.3): the booking its code opens (only that booking, never its learners or payment),
// the provider's reason (never our team's), and the full refund. Everything comes from the server (checkout.dateChoice), which checks
// the code, the state and the money again when a choice is made: the full refund, or another date (M5-42) from the ones the server offers.
const fill = (t, v) => t.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");

function Section({ children }) {
  return (
    <section className="rt-bk layout-pt-md layout-pb-lg">
      <div className="container"><div className="rt-ck__done">{children}</div></div>
    </section>
  );
}

function Head({ title, children, tone = "waiting" }) {
  const head = useRef(null);
  useEffect(() => head.current?.focus(), [title]);
  return (
    <div className="rt-ck__card rt-ck__donehead" role="status">
      <title>{`${title} | ReadTraining`}</title>
      <span className={`rt-ck__tick${tone === "done" ? "" : ` -${tone}`}`} aria-hidden="true">
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          {tone === "done" ? <path d="M5 12l5 5L20 7" /> : <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2" /></>}
        </svg>
      </span>
      <h1 className="rt-bk__h1" tabIndex={-1} ref={head}>{title}</h1>
      {children}
    </div>
  );
}

export default function DateChoicePage({ refParam }) {
  const [addr, setAddr] = useState(null);
  useEffect(() => setAddr(choiceAddress(refParam, window.location.search)), [refParam]);
  const ready = Boolean(addr?.ref && addr?.code);
  const view = api.checkout.dateChoice.view.useQuery({ ref: addr?.ref ?? "", code: addr?.code ?? "" }, { enabled: ready, retry: (n, e) => !["NOT_FOUND", "TOO_MANY_REQUESTS"].includes(e?.data?.code) && n < 2, refetchOnWindowFocus: false });
  const [after, setAfter] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (addr && !ready) return <Section><Head title={copy.notFound.title} tone="failed"><p>{copy.notFound.text}</p></Head></Section>;
  if (!addr || view.isLoading) return <section className="rt-bk layout-pt-lg layout-pb-lg" aria-busy="true"><div className="container"><h1 className="rt-bk__h1">{copy.checking}</h1></div></section>;
  // "isn't valid" only when the server says the link is wrong; too many tries, its own words; anything else (offline, the server not
  // reached) is said as such, with Try again, as the pay page does (the Tester's G2b)
  if (view.error) {
    const code = view.error.data?.code;
    if (code === "NOT_FOUND") return <Section><Head title={copy.notFound.title} tone="failed"><p>{copy.notFound.text}</p></Head></Section>;
    return (
      <Section>
        <Head title={copy.loadFailed.title} tone="failed">
          <p>{code === "TOO_MANY_REQUESTS" ? view.error.message : copy.loadFailed.text}</p>
          <div className="rt-ck__actions -center">
            <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={() => view.refetch()} disabled={view.isFetching}>{copy.loadFailed.retry}</button>
          </div>
        </Head>
      </Section>
    );
  }

  const v = after ?? view.data;
  const contact = contactHref("booking", { reference: v.ref });
  if (v.state === "refunded") return <Section><Head title={copy.refunded.title} tone="done"><p>{fill(copy.refunded.text, v)}</p></Head></Section>;
  if (v.state === "moved") return <Section><Head title={copy.moved.title} tone="done"><p>{fill(copy.moved.text, v)}</p></Head></Section>;
  if (v.state !== "waiting") return <Section><Head title={copy.closed.title}><p>{fill(copy.closed.text, v)} <Link href={contact} className="fb-textlink">{copy.contact}</Link></p></Head></Section>;

  const w = copy.waiting;
  const send = async (data) => {
    setBusy(data.action === "move" ? data.cohortId : "refund");
    setError(null);
    try {
      setAfter(await sendForm("dateChoice", { ...data, ref: addr.ref, code: addr.code }));
    } catch (e) {
      setError(e?.message || copy.failed);
      view.refetch();
    } finally {
      setBusy(false);
    }
  };
  // with the first session's start time, so two dates on one day can be told apart (outside review #5)
  const startAt = (d) => (Array.isArray(d.sessions) && d.sessions[0]?.from ? `, from ${d.sessions[0].from}` : "");
  const when = (d) => `${d.startsOn === d.endsOn ? formatDate(d.startsOn) : `${formatDate(d.startsOn)} to ${formatDate(d.endsOn)}`}${startAt(d)}`;
  return (
    <Section>
      <Head title={w.title}>
        <p>{fill(v.byStaff ? w.introStaff : w.intro, { provider: v.provider, course: v.course, date: v.startsOn ? formatDate(v.startsOn) : "" })}</p>
        {v.reason && <p>{fill(v.byStaff ? w.reasonStaff : w.reason, { reason: v.reason })}</p>}
        {!v.disputed && v.deadline && <p>{fill(v.free ? w.chooseFree : w.choose, { deadline: formatDate(v.deadline) })}</p>}
      </Head>
      {v.disputed ? (
        <div className="rt-ck__card"><p>{w.disputed} <Link href={contact} className="fb-textlink">{copy.contact}</Link></p></div>
      ) : (
        <FormGate form="dateChoice">
          {error && <p className="rt-acc__notice -critical" role="alert">{error}</p>}
          <div className="rt-ck__card">
            {v.free ? <p>{w.free}</p> : (
              <>
                <p className="rt-acc__note">{w.refundNote}</p>
                <div className="rt-acc__actions">
                  <button type="button" className="button -md -purple-1 text-white" onClick={() => send({ action: "refund" })} disabled={Boolean(busy)} aria-busy={busy === "refund" || undefined}>
                    {busy === "refund" ? copy.busy : fill(w.refund, { amount: formatPrice(v.leftPence / 100) })}
                  </button>
                </div>
              </>
            )}
          </div>
          <div className="rt-ck__card">
            <h2 className="rt-ck__h2">{w.or}</h2>
            {v.dates.length ? (
              <>
                <p className="rt-acc__note">{w.orNote}</p>
                <div className="rt-acc__lines">
                  {v.dates.map((d) => (
                    <div key={d.cohortId} className="rt-acc__line rt-acc__linetop">
                      <div>
                        <b>{when(d)}</b>
                        <div className="rt-acc__note">{methodName(d.method)}{d.venue ? `, ${d.venue.name}${d.venue.city ? `, ${d.venue.city}` : ""}` : ""}</div>
                        <div className="rt-acc__note">{d.refundPence > 0 ? fill(w.cheaper, { amount: formatPrice(d.refundPence / 100) }) : w.same}</div>
                      </div>
                      <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => send({ action: "move", cohortId: d.cohortId })} disabled={Boolean(busy)} aria-busy={busy === d.cohortId || undefined}>
                        {busy === d.cohortId ? w.moving : w.move}<span className="rt-sr"> on {when(d)}</span>
                      </button>
                    </div>
                  ))}
                </div>
              </>
            ) : <p>{w.noDates} <Link href={contact} className="fb-textlink">{copy.contact}</Link></p>}
          </div>
        </FormGate>
      )}
    </Section>
  );
}
