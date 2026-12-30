"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Sheet from "@/components/testPrep/runner/Sheet";
import Toast from "@/components/courses/Toast";
import TextArea from "@/components/forms/TextArea";
import CataloguePagination from "@/components/courses/CataloguePagination";
import { ErrorState } from "@/components/states/States";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { useProviderAccess } from "@/lib/providerAccess";
import { useFromLink } from "@/lib/backLink";
import { focusFirstError } from "@/lib/focusFirstError";
import { Choice, Empty, Loading, Pill, Tabs, getQuery, setQuery, shortDay } from "./providerParts";
import { formatOrderDay } from "./moneyParts";
import { pence } from "./ProviderOrders";
import { todayIso } from "./ProviderCohorts";
import { Req } from "./settingsForm";

// Refund requests (M5-14; API provider.refunds, M5-13): a learner's own requests to this provider, by tab (Waiting oldest first, the
// rest newest first), 10 a page. The owner, admin and accounts roles answer one (accept all or part, or reject, with a written reply
// the customer sees); support reads them without amounts; a suspended provider reads only (the shared permission table decides).
// Every figure is the server's: what is left comes from `get`, never worked out here, and the server checks every answer again.
// Each state is worded by orders.history (one map). `?ref=<RT>` opens that request (the bells and the order page link here).
const copy = pw.requests;
const H = pw.orders.history;
const TABS = ["waiting", "accepted", "rejected", "done"];
const MIN = 10;
const MAX = 1000;
const fill = (s, v) => Object.entries(v).reduce((t, [k, x]) => t.replace(`{${k}}`, x), s);
const day = (iso) => formatOrderDay(iso);
const dueDay = (ymd) => formatOrderDay(`${ymd}T12:00:00Z`);
const tabOf = (v) => (TABS.includes(v) ? v : "waiting");
const isLate = (r) => r.state === "requested" && r.answerBy && r.answerBy < todayIso();

/** The state pill, from the order page's one map */
const StatePill = ({ state }) => <Pill tone={H.tones[state]}>{H.states[state] || state}</Pill>;

/** The answer-by line: red once the day has passed */
function AnswerBy({ request: r }) {
  if (!r.answerBy) return null;
  // past it (M5-18): ReadTraining may now decide it instead (C1)
  return isLate(r) ? <><b className="rt-rq-late">{fill(copy.late, { date: dueDay(r.answerBy) })}</b><small className="rt-rq-sub">{copy.lateNote}</small></> : <span>{fill(copy.answerBy, { date: dueDay(r.answerBy) })}</span>;
}

/** The customer's reason in two lines, with More / Less when it is longer */
function Reason({ text }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 110 || text.includes("\n");
  return (
    <div className="rt-rq-why">
      <p className={`rt-rq-why__text${long && !open ? " is-clamped" : ""}`}>{text}</p>
      {long && <button type="button" className="rt-rq-why__more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? copy.less : copy.more}</button>}
    </div>
  );
}

export default function ProviderRequests() {
  const access = useProviderAccess();
  const { organisationId } = access;
  const mayDecide = access.can("provider.refunds.decide");
  const link = useFromLink();
  const [tab, setTab] = useState("waiting");
  const [page, setPage] = useState(1);
  const [openRef, setOpenRef] = useState(null);
  const [toast, setToast] = useState(null);
  const clearToast = useCallback(() => setToast(null), []);
  // the address holds the tab, the page and an open request, so a reload, a bell or the order page land on the same view
  useEffect(() => {
    setTab(tabOf(getQuery("tab")));
    const n = Number(getQuery("page"));
    if (n > 1) setPage(Math.floor(n));
    const ref = (getQuery("ref") || "").trim();
    if (ref && ref.length <= 60) setOpenRef({ ref });
  }, []);
  const query = api.provider.refunds.list.useQuery({ organisationId, tab, page }, { enabled: Boolean(organisationId), placeholderData: (prev) => prev });

  const pickTab = (t) => { setTab(t); setQuery("tab", t === "waiting" ? "" : t); setPage(1); setQuery("page", ""); };
  const goTo = (n) => { setPage(n); setQuery("page", n > 1 ? String(n) : ""); };
  // a row opens exactly its request (`id`); the address keeps the order's reference, which reads its latest request
  const open = (r) => { setOpenRef({ ref: r.ref, id: r.id }); setQuery("ref", r.ref); };
  const close = () => { setOpenRef(null); setQuery("ref", ""); };

  if (query.isLoading) return <Loading rows={3} />;
  if (query.error) return <ErrorState title={copy.failed} onRetry={() => query.refetch()} />;
  const { requests, counts, perPage } = query.data;
  const total = counts[tab] || 0;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const money = requests.some((r) => r.money);

  return (
    <div className="rt-acc__stack">
      <Tabs tabs={TABS.map((t) => ({ key: t, label: copy.tabs[t], count: counts[t] }))} value={tab} onChange={pickTab} label={copy.tabsLabel} />
      <p className="rt-rq-sum">{copy.about[tab]}</p>
      {!requests.length ? (
        <Empty text={copy.empty[tab]} />
      ) : (
        <div className="rt-acc__card rt-biz__tablecard rt-rq">
          <table className="rt-biz__table rt-adm-table rt-rq-table">
            <thead>
              <tr>
                <th scope="col">{copy.head.request}</th>
                <th scope="col">{copy.head.learner}</th>
                <th scope="col">{copy.head.course}</th>
                {money && <th scope="col">{copy.head.amount}</th>}
                <th scope="col">{copy.head.reason}</th>
                <th scope="col">{tab === "waiting" ? copy.head.answer : copy.head.state}</th>
                <th scope="col"><span className="rt-sr">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id} className={isLate(r) ? "is-late" : undefined}>
                  <td data-label={copy.head.request}>
                    <Link href={link(`/provider/orders/${encodeURIComponent(r.ref)}`)} className="rt-adm-strong">{r.ref}</Link>
                    {r.paymentRef && <small>{r.paymentRef}</small>}
                    <small>{fill(copy.askedOn, { date: day(r.askedAt) })}</small>
                  </td>
                  <td data-label={copy.head.learner}><b className="rt-rq-who">{r.learner.name}</b><small>{r.learner.email}</small></td>
                  <td data-label={copy.head.course}>{r.course}<small>{r.startsOn ? shortDay(r.startsOn) : copy.noDate}</small></td>
                  {money && (
                    <td data-label={copy.head.amount} className="rt-adm-num-cell">
                      {r.money && <><b className="rt-rq-amt">{fill(copy.asked, { amount: pence(r.money.askedPence) })}</b><small>{fill(copy.paid, { amount: pence(r.money.paidPence) })}</small></>}
                    </td>
                  )}
                  <td data-label={copy.head.reason} className="rt-rq-reason"><Reason text={r.reason} /></td>
                  <td data-label={tab === "waiting" ? copy.head.answer : copy.head.state}>
                    {tab === "waiting" ? <AnswerBy request={r} /> : <StatePill state={r.state} />}
                    {tab !== "waiting" && r.reply && <small className="rt-rq-note">{fill(H.reply, { text: r.reply })}</small>}
                  </td>
                  <td data-label="Actions" className="rt-rq-act">
                    {r.state === "requested" && mayDecide
                      ? <button type="button" className="button -sm -purple-1 text-white" onClick={() => open(r)} aria-label={`${copy.answer}: ${r.ref}`}>{copy.answer}</button>
                      : <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => open(r)} aria-label={`${copy.view}: ${r.ref}`}>{copy.view}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && <div className="rt-pws-coh__pages"><CataloguePagination page={Math.min(query.data.page ?? page, pages)} totalPages={pages} hrefFor={(p) => `?${tab === "waiting" ? "" : `tab=${tab}&`}page=${p}`} onNavigate={goTo} /></div>}
        </div>
      )}

      <RequestSheet target={openRef} organisationId={organisationId} mayDecide={mayDecide} onClose={close} onDone={(message) => { close(); setToast({ message }); }} />
      <Toast toast={toast} onDone={clearToast} />
    </div>
  );
}

/** One request in a pop-up: its details, and for someone who may decide while it waits, the answer. A request that can't be read
 * (not this provider's, not a learner's request, or the connection failed) says so in the pop-up, never closing it unexplained (OR-13). */
function RequestSheet({ target, organisationId, mayDecide, onClose, onDone }) {
  const utils = api.useUtils();
  const reference = target?.ref || null;
  const get = api.provider.refunds.get.useQuery({ organisationId, ref: reference || "", ...(target?.id ? { id: target.id } : {}) }, { enabled: Boolean(organisationId && reference), retry: (n, e) => !["NOT_FOUND", "BAD_REQUEST", "FORBIDDEN"].includes(e?.data?.code) && n < 1 });
  const [choice, setChoice] = useState("");
  const [amount, setAmount] = useState("");
  const [reply, setReply] = useState("");
  const [errors, setErrors] = useState({});
  const [refused, setRefused] = useState("");
  const formRef = useRef(null);
  const closeRef = useRef(null);
  // a fresh form for each request opened
  useEffect(() => { setChoice(""); setAmount(""); setReply(""); setErrors({}); setRefused(""); }, [target]);
  const decide = api.provider.refunds.decide.useMutation({
    onSuccess: (_, input) => {
      utils.provider.refunds.invalidate();
      utils.provider.orders.invalidate();
      onDone(input.decision === "reject" ? copy.done.reject : input.amountPence ? copy.done.part : copy.done.full);
    },
    onError: (e) => {
      // already answered, withdrawn, a bank dispute opened, nothing left: said here, and the request read again as it stands now
      setRefused(e?.data?.zodError ? copy.errors.reply : e.message);
      utils.provider.refunds.invalidate();
    },
  });
  const r = get.data;
  const show = Boolean(reference);
  const answering = Boolean(r && r.state === "requested" && mayDecide && r.money);
  const most = r?.money ? Math.min(r.money.askedPence, r.money.leftPence) : 0;

  const send = (e) => {
    e.preventDefault();
    setRefused("");
    const err = {};
    const words = reply.trim();
    let partPence;
    if (!choice) err.choice = copy.errors.choose;
    if (choice === "part") {
      const v = amount.trim().replace(/^£/, "");
      if (!/^\d+(\.\d{1,2})?$/.test(v)) err.amount = copy.errors.amount;
      else {
        partPence = Math.round(Number(v) * 100);
        if (partPence < 1) err.amount = copy.errors.noAmount;
        else if (partPence > most) err.amount = fill(copy.errors.tooMuch, { amount: pence(most) });
      }
    }
    // a reply for a part accept and a reject (B4); optional for a full accept, but 10 characters when one is written
    if ((choice === "part" || choice === "reject" || words) && words.length < MIN) err.reply = copy.errors.reply;
    setErrors(err);
    if (Object.keys(err).length) return focusFirstError(formRef.current);
    // a part accept for all that can be accepted is a full accept
    const full = choice === "full" || (choice === "part" && partPence === most);
    decide.mutate({ organisationId, ref: r.ref, decision: choice === "reject" ? "reject" : "accept", ...(full ? {} : choice === "part" ? { amountPence: partPence } : {}), ...(words ? { reply: words } : {}) });
  };

  let body = null;
  if (show && get.isLoading) body = <Loading rows={2} />;
  else if (get.error) {
    // the server's words for a request it can't show (not found); otherwise the read failed, with Try again
    const code = get.error.data?.code;
    const missing = ["NOT_FOUND", "BAD_REQUEST", "FORBIDDEN"].includes(code);
    body = (
      <div className="rt-acc__stack">
        <p className="rt-q__err" role="alert">{code === "BAD_REQUEST" ? copy.notFound : missing ? get.error.message : copy.readFailed}</p>
        <div className="rt-acc__actions">
          {!missing && <button type="button" className="button -md -purple-1 text-white" onClick={() => get.refetch()} disabled={get.isFetching} aria-busy={get.isFetching || undefined}>{copy.tryAgain}</button>}
          <button type="button" ref={closeRef} className="button -md -outline-purple-1 text-purple-1" onClick={onClose}>{copy.close}</button>
        </div>
      </div>
    );
  } else if (r) {
    // its blocks 16px apart (the account pages' stack): the details, their reason, the replies, then the form or Close
    body = (
      <div className="rt-acc__stack">
        {refused && <p className="rt-acc__notice -critical" role="alert">{refused}</p>}
        <dl className="rt-adm-dl">
          <div><dt>{copy.head.learner}</dt><dd>{r.learner.name}<small className="rt-rq-sub">{r.learner.email}</small></dd></div>
          <div><dt>{copy.head.course}</dt><dd>{r.course}<small className="rt-rq-sub">{r.startsOn ? shortDay(r.startsOn) : copy.noDate}</small></dd></div>
          <div><dt>{copy.head.request}</dt><dd>{fill(copy.askedOn, { date: day(r.askedAt) })}{r.paymentRef && <small className="rt-rq-sub">{r.paymentRef}</small>}</dd></div>
          {r.money && <div><dt>{copy.head.amount}</dt><dd>{fill(copy.asked, { amount: pence(r.money.askedPence) })}<small className="rt-rq-sub">{fill(copy.paid, { amount: pence(r.money.paidPence) })}</small></dd></div>}
          {r.money && r.state === "requested" && <div><dt>{copy.left}</dt><dd>{pence(r.money.leftPence)}<small className="rt-rq-sub">{copy.leftNote}</small></dd></div>}
          <div><dt>{copy.head.state}</dt><dd><StatePill state={r.state} />{r.answerBy && <small className="rt-rq-sub"><AnswerBy request={r} /></small>}</dd></div>
        </dl>
        <div className="rt-rq-quote"><h3 className="rt-rq-quote__h">{copy.theirReason}</h3><p>{r.reason}</p></div>
        {r.reply && <div className="rt-rq-quote"><h3 className="rt-rq-quote__h">{copy.yourReply}</h3><p>{r.reply}</p></div>}
        {r.ourNote && <div className="rt-rq-quote"><h3 className="rt-rq-quote__h">{copy.ourNote}</h3><p>{r.ourNote}</p></div>}
        {answering ? (
          <form className="rt-q__form" onSubmit={send} noValidate ref={formRef}>
            {/* nothing is left to refund (refunded or disputed since): it can only be turned down, and the page says why (the user, 22 Dec) */}
            {most <= 0 && <p className="rt-acc__notice -warn" role="status">{copy.nothingLeft}</p>}
            <Choice name="rt-rq-choice" legend={<>{copy.choose}<Req /></>} value={choice} onChange={(v) => { setChoice(v); setErrors({}); }} error={errors.choice}
              options={(most > 0 ? ["full", "part", "reject"] : ["reject"]).map((k) => ({ value: k, label: k === "full" ? `${copy.choices.full.label} (${pence(most)})` : copy.choices[k].label }))}
              hint={choice ? fill(copy.choices[choice].hint, { amount: pence(most) }) : undefined} />
            {choice === "part" && (
              <div className="rt-field">
                <label htmlFor="rt-rq-amount">{copy.amount}<Req /></label>
                <small className="rt-field__hint" id="rt-rq-amount-h">{fill(copy.amountHint, { amount: pence(most) })}</small>
                {errors.amount && <p className="rt-q__err" id="rt-rq-amount-e"><span className="rt-sr">Error: </span>{errors.amount}</p>}
                <input id="rt-rq-amount" className="rt-rq-amount" inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)}
                  aria-invalid={errors.amount ? true : undefined} aria-describedby={["rt-rq-amount-h", errors.amount && "rt-rq-amount-e"].filter(Boolean).join(" ")} />
              </div>
            )}
            {choice && (
              <div className="rt-field">
                <label htmlFor="rt-rq-reply">{copy.reply}{choice !== "full" && <Req />}</label>
                <small className="rt-field__hint" id="rt-rq-reply-h">{copy.replyHint[choice]}</small>
                {errors.reply && <p className="rt-q__err" id="rt-rq-reply-e"><span className="rt-sr">Error: </span>{errors.reply}</p>}
                <TextArea id="rt-rq-reply" rows={4} maxLength={MAX} value={reply} onChange={(e) => setReply(e.target.value)} autoComplete="off"
                  aria-invalid={errors.reply ? true : undefined} aria-describedby={["rt-rq-reply-h", errors.reply && "rt-rq-reply-e", "rt-rq-reply-c"].filter(Boolean).join(" ")} />
                <small className="rt-field__hint" id="rt-rq-reply-c" aria-live="polite">{fill(copy.count, { n: reply.length.toLocaleString("en-GB") })}</small>
              </div>
            )}
            <div className="rt-acc__actions">
              <button type="submit" className="button -md -purple-1 text-white" disabled={decide.isPending} aria-busy={decide.isPending || undefined}>{decide.isPending ? copy.sending : copy.send}</button>
              <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={onClose} disabled={decide.isPending}>{copy.cancel}</button>
            </div>
          </form>
        ) : (
          <div className="rt-acc__actions">
            <button type="button" ref={closeRef} className="button -md -outline-purple-1 text-purple-1" onClick={onClose}>{copy.close}</button>
          </div>
        )}
      </div>
    );
  }
  return (
    <Sheet open={show} onClose={onClose} title={fill(answering ? copy.title : copy.readTitle, { ref: reference || "" })} closeLabel={copy.close} fallbackFocus={closeRef}
      busy={decide.isPending} unsaved={answering && Boolean(reply.trim() || amount.trim())}>
      {body}
    </Sheet>
  );
}
