"use client";

import React from "react";
import Link from "next/link";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { contactHref } from "@/lib/forms";
import { useSearchParams } from "next/navigation";
import { Empty, Loading, Pill, setQuery } from "./providerParts";
import { ErrorState } from "@/components/states/States";
import { formatOrderDay } from "./moneyParts";
import { dayRange, timeRange } from "./ProviderCohorts";
import { OrderStatus, bookedByOf, pence } from "./ProviderOrders";
import { useProviderAccess } from "@/lib/providerAccess";
import { isOpenRefund } from "@/lib/refunds";
import { useFromLink } from "@/lib/backLink";
import { includedList } from "@/lib/packages";
import LearnersList from "./LearnersList";
import PaymentLinkPanel, { WAITING_CHECK_MS } from "./PaymentLinkPanel";

const copy = pw.orders;
const pct = (bps) => `${(bps / 100).toLocaleString("en-GB", { maximumFractionDigits: 2 })}%`;
export const venueLine = (v) => (v ? [v.name, v.street, v.city, v.postcode].filter(Boolean).join(", ") : "");
// "Mon 28 Dec to Fri 1 Jan · 09:30 to 16:30", or each day's hours when they differ
export const dateLine = (d) => {
  const hours = [...new Set((d.sessions || []).map(timeRange))];
  return `${dayRange(d.startsOn, d.endsOn || d.startsOn)}${hours.length === 1 ? ` · ${hours[0]}` : hours.length > 1 ? " · times vary by day" : ""}`;
};

// One real order (M4-35; API provider.orders.get): its status and channel, the customer (never anything of the card), the course
// with its date as it stands, venue or live online, package and places, its learners, and, for the roles that view finance, what
// the provider earns: the full price less the card fee and commission, less what was given back. A discount Read Training gave
// is its own (plan D4). Changes and moves go through our team (plan M13); a learner asks for a refund from their account (M5-11, M5-12).
// The order's refunds, cancellations and disputes, newest first (M5-09; API provider.orders.get `history`). Amounts arrive only for
// the roles that view finance; our team's own refund or cancellation is one line with no reasons. Each row: what happened and its
// days (asked, then answered, decided and refunded, each with its own day), with its state on the right, lined up down the card.
const H = copy.history;
const dayOf = (iso) => formatOrderDay(iso);
const on = (words, iso) => words.replace("{date}", dayOf(iso));
const line = (...parts) => parts.filter(Boolean).join(" · ");
const money = (e) => (e.amountPence != null ? pence(e.amountPence) : null);
function OrderHistory({ events }) {
  return (
    <section className="rt-acc__card" aria-labelledby="rt-pws-ord-hist">
      <h2 className="rt-acc__h2" id="rt-pws-ord-hist">{H.title}</h2>
      <ul className="rt-adm-list rt-pws-ord__hist">
        {events.map((e, i) => (
          <li key={`${e.kind}-${e.at}-${i}`}>
            {e.kind === "refund" ? <RefundEvent e={e} /> : e.kind === "cancel" ? <CancelEvent e={e} /> : <DisputeEvent e={e} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
function RefundEvent({ e }) {
  const learner = e.by === "learner";
  const title = e.by === "staff" ? (e.firstAidRef ? H.ourFirstAid.replace("{ref}", e.firstAidRef) : H.ourRefund)
    : e.by === "system" ? H.systemRefund
      : e.firstAidRef ? H.firstAidAsked.replace("{ref}", e.firstAidRef) : H.refundAsked;
  // every step it has reached, each on its own day (M5-09): for a customer's request, asked, the provider's answer and ReadTraining's
  // decision; our team's own refund, the day we made it; then refunded
  const steps = learner
    ? [on(H.askedOn, e.at), e.providerDecidedAt && on(H.answeredOn, e.providerDecidedAt), e.decidedAt && on(H.decidedOn, e.decidedAt)]
    : [dayOf(e.at)];
  if (e.refundedAt) steps.push(on(H.refundedOn, e.refundedAt));
  // the amount and how it goes back (to the card, or by bank transfer), once our team has approved it
  const amount = [money(e), e.state !== "recorded" && H.via[e.backVia]].filter(Boolean).join(" ");
  const asked = learner && e.askedPence != null && e.amountPence != null && e.amountPence !== e.askedPence ? H.asked.replace("{amount}", pence(e.askedPence)) : null;
  return (
    <>
      <div>
        <span className="rt-adm-strong">{title}</span>
        <small>{line(...steps, amount, asked)}</small>
        {e.reason && <small>{H.reason.replace("{text}", e.reason)}</small>}
        {e.providerReply && <small>{H.reply.replace("{text}", e.providerReply)}</small>}
        {e.ourNote && <small>{H.ourNote.replace("{text}", e.ourNote)}</small>}
      </div>
      <div className="rt-adm-list__side"><Pill tone={H.tones[e.state]}>{H.states[e.state] || e.state}</Pill></div>
    </>
  );
}
function CancelEvent({ e }) {
  return (
    <div>
      <span className="rt-adm-strong">{H.cancelled}</span>
      <small>{line(dayOf(e.at), money(e))}</small>
    </div>
  );
}
function DisputeEvent({ e }) {
  return (
    <>
      <div>
        <span className="rt-adm-strong">{H.disputed}</span>
        <small>{line(on(H.openedOn, e.at), e.closedAt && on(H.closedOn, e.closedAt), e.amountPence === 0 ? H.disputeZero : money(e))}</small>
        {e.reason && <small>{H.disputeReason.replace("{text}", e.reason)}</small>}
        {e.state === "open" && e.evidenceDue && <small>{H.evidence.replace("{date}", formatOrderDay(`${e.evidenceDue}T12:00:00Z`))}</small>}
        {e.money && <small>{e.money}</small>}
      </div>
      <div className="rt-adm-list__side"><Pill tone={H.disputeTones[e.state]}>{H.disputeStates[e.state] || e.state}</Pill></div>
    </>
  );
}

// While a refund on the order is open, where it stands (M5-14), read from the order's own history (the shared open rule), never a
// new rule: a learner's request waiting for the provider (with its answer-by day and Answer for the roles that decide), one they
// accepted, or one our team started, which is never the provider's to decide (D2). Only the roles that read refund requests get
// the day and the link (sales and assistant see the order but not refund requests).
const RQ = pw.requests.notice;
function RefundNotice({ order: o }) {
  const access = useProviderAccess();
  const link = useFromLink();
  const learners = o.openRefund === "learner";
  const open = learners ? (o.history || []).find((e) => e.kind === "refund" && e.by === "learner" && isOpenRefund(e.state)) : null;
  const sees = access.can("provider.refunds.view");
  const decides = access.can("provider.refunds.decide");
  const req = api.provider.refunds.get.useQuery({ organisationId: access.organisationId, ref: o.ref }, { enabled: Boolean(learners && sees && access.organisationId), retry: false });
  // our team's (or the system's) refund: never the provider's to answer (P3F-3)
  if (!learners || !open) return <p className="rt-acc__notice -warn rt-adm-mt" role="status">{RQ.ours}</p>;
  const waiting = open.state === "requested";
  const answerBy = waiting ? req.data?.answerBy : null;
  const href = link(`/provider/requests?ref=${encodeURIComponent(o.ref)}`);
  return (
    // the alert's own action link after its words (the status bar's, ProviderAccountStatus): never a filled button in the amber box
    <p className="rt-acc__notice -warn rt-adm-mt" role="status">
      {waiting ? [RQ.waiting.replace("{date}", dayOf(open.at)), answerBy && RQ.answerBy.replace("{date}", formatOrderDay(`${answerBy}T12:00:00Z`)), !decides && RQ.teamAnswers].filter(Boolean).join(" ") : RQ.accepted}
      {sees && <> <Link href={href} className="rt-pws-status__link">{waiting && decides ? RQ.answer : RQ.view}<i className="icon-arrow-right text-10" aria-hidden="true"></i></Link></>}
    </p>
  );
}

// A booking on dates that were cancelled (M5-41): what happens next, as the customer is told (pre-push review #4). Under a bank's dispute
// the bank decides first; a customer who paid nothing chooses another date or loses the place; otherwise a refund or another date.
function cancelledWords(o) {
  if (!["paid", "part_refunded"].includes(o.status)) return "These dates were cancelled.";
  if (o.openDispute) return "These dates were cancelled. The customer’s bank is deciding a dispute on this payment, so their choice waits for the bank’s decision.";
  if (o.paidNothing) return "These dates were cancelled. The customer is choosing another date; if they don’t choose within 14 days, the booking is cancelled.";
  return "These dates were cancelled. The customer is choosing a full refund or another date; if they don’t choose within 14 days, they’re refunded in full.";
}

// A payment link waiting for its customer (M5-38): the provider's own link with Copy link, Resend and Cancel for the roles that take
// orders; our team's link on its date is read only. A cancelled one leaves the order pages, so the page goes back to the list.
function WaitingLink({ order: o, onChanged, onCancelled }) {
  const access = useProviderAccess();
  const mine = o.channel === "provider" && access.can("provider.orders.create");
  const input = { organisationId: access.organisationId, ref: o.paymentRef ?? "" };
  const link = api.provider.orders.link.useQuery(input, { enabled: Boolean(mine && o.paymentRef), retry: false });
  const resend = api.provider.orders.resendLink.useMutation();
  const cancel = api.provider.orders.cancelLink.useMutation();
  return (
    <PaymentLinkPanel
      waitingUntil={o.waitingUntil}
      link={link}
      act={mine}
      notYours={o.channel === "staff" ? copy.link.ours : null}
      busy={resend.isPending || cancel.isPending}
      onResend={async (email) => { try { const r = await resend.mutateAsync({ ...input, ...(email ? { email } : {}) }); link.refetch(); onChanged(); return r; } catch (e) { onChanged(); throw e; } }}
      onCancel={async () => { try { await cancel.mutateAsync(input); onCancelled(); } catch (e) { onChanged(); throw e; } }}
    />
  );
}


export default function ProviderOrder({ reference }) {
  const { organisationId } = useProviderAccess();
  const link = useFromLink();
  const [cancelled, setCancelled] = React.useState(false);
  // just placed from New order (M5-39): said once, then the address is tidied so a reload doesn't say it again. Read from the router
  // (the address changes after a page change has drawn, so window.location still has New order's on the first draw)
  const params = useSearchParams();
  const [placed, setPlaced] = React.useState(false);
  React.useEffect(() => {
    if (params.get("placed") !== "1") return;
    setPlaced(true);
    setQuery("placed", "");
  }, [params]);
  // while it waits for its payment link to be paid, the page asks again every 10 seconds (and when the tab is opened again), so it
  // turns Paid, or ends, by itself; a refused Resend or Cancel (just paid, ended) reloads it at once (WaitingLink)
  const query = api.provider.orders.get.useQuery({ organisationId, ref: reference }, { enabled: Boolean(organisationId) && !cancelled, retry: (n, e) => !["NOT_FOUND", "BAD_REQUEST"].includes(e?.data?.code) && n < 1, refetchInterval: (q) => (q.state.data?.waitingUntil && q.state.error?.data?.code !== "NOT_FOUND" ? WAITING_CHECK_MS : false), refetchOnWindowFocus: true });
  // a payment link cancelled here: its order leaves the order pages, so say what happened rather than "not found"
  if (cancelled) return <Empty headingLevel={2} title={copy.link.cancelledTitle} text={copy.link.cancelledText} action={{ href: "/provider/orders", label: "Back to orders" }} />;
  if (query.isLoading) return <Loading detail />;
  if (query.error) {
    // a waiting order shown a moment ago that has gone: its link ended unpaid (its time ran out, or someone cancelled it elsewhere),
    // so it left the order pages; say that, not "not found" (the page keeps the last answer it had, so it knows it was waiting)
    if (query.error.data?.code === "NOT_FOUND" && query.data?.waitingUntil) return <Empty headingLevel={2} title={copy.link.endedTitle} text={copy.link.cancelledText} action={{ href: "/provider/orders", label: "Back to orders" }} />;
    if (["NOT_FOUND", "BAD_REQUEST"].includes(query.error.data?.code)) return <Empty title={`Order ${reference} was not found.`} action={{ href: "/provider/orders", label: "Back to orders" }} />;
    return <ErrorState onRetry={() => query.refetch()} />;
  }
  const o = query.data;
  const c = o.customer;
  const m = o.money;

  return (
    <div className="rt-acc__stack">
      {placed && <p className="rt-acc__notice -ok" role="status">{pw.newOrder.placed[o.method === "free" ? "free" : "payment_link"].replace("{email}", c.email)}</p>}
      <section className="rt-acc__card" aria-labelledby="rt-pws-ord-det">
        <div className="rt-acc__cardhead">
          <h2 className="rt-acc__h2" id="rt-pws-ord-det">Order {o.ref}</h2>
          <OrderStatus order={o} />
        </div>
        <dl className="rt-adm-dl">
          <div><dt>Booked</dt><dd>{formatOrderDay(o.at)}</dd></div>
          <div><dt>Booked by</dt><dd>{bookedByOf(o)}</dd></div>
          <div><dt>{o.waitingUntil ? "Paying by" : "Paid by"}</dt><dd>{copy.methods[o.method] || o.method}</dd></div>
          {o.refundedPence > 0 && <div><dt>{o.failedRefund ? pw.orders.beingRefunded : pw.orders.refundedToCustomer}</dt><dd>{pence(o.refundedPence)}</dd></div>}
        </dl>
        {o.openRefund && <RefundNotice order={o} />}
        {o.openDispute && <p className="rt-acc__notice -warn rt-adm-mt" role="status">The customer has disputed this payment with their bank. Our team will contact you about it.</p>}
      </section>

      {o.waitingUntil && <WaitingLink order={o} onChanged={() => query.refetch()} onCancelled={() => setCancelled(true)} />}

      {o.history?.length > 0 && <OrderHistory events={o.history} />}

      <section className="rt-acc__card" aria-labelledby="rt-pws-ord-course">
        <h2 className="rt-acc__h2" id="rt-pws-ord-course">Course</h2>
        <dl className="rt-adm-dl">
          <div><dt>Course</dt><dd><Link href={link(`/provider/courses/${o.course.id}/overview`)} className="rt-pws-cohd__link">{o.course.title}</Link></dd></div>
          {o.packageName && <div><dt>Package</dt><dd>{o.packageName}</dd></div>}
          {o.packageIncludes?.length > 0 && <div><dt>Includes</dt><dd>{includedList(o.packageIncludes, "provider")}</dd></div>}
          <div><dt>When</dt><dd>{o.date ? dateLine(o.date) : o.startsOn ? formatOrderDay(`${o.startsOn}T12:00:00Z`) : "No date: self-paced, or to be arranged"}</dd></div>
          {o.date && <div><dt>Where</dt><dd>{o.date.venue ? venueLine(o.date.venue) : o.date.methodName || "Live online"}</dd></div>}
          <div><dt>Places</dt><dd>{o.quantity} × {pence(o.unitPence)} = {pence(o.unitPence * o.quantity)}</dd></div>
          {/* first aid bought on this order (decided 14 Dec 2026): how many and what they come to; who has it is the Learners
              table's (15 Dec: no names or reference codes repeated here). A refunded one is left out (QA FA14-3). */}
          {o.extras?.length > 0 && (() => {
            const live = o.extras.filter((x) => !x.refunded);
            return <div><dt>First aid</dt><dd>{live.length ? `${live.length} × Emergency First Aid at Work${live[0].pricePence != null ? ` · ${pence(live.reduce((n, x) => n + x.pricePence, 0))}` : ""}` : "Refunded"}</dd></div>;
          })()}
        </dl>
        {o.date?.cancelled && <p className="rt-acc__notice -warn rt-adm-mt" role="status">{cancelledWords(o)}</p>}
        {o.date && <p className="rt-adm-mt"><Link href={link(`/provider/cohorts/${o.date.id}`)} className="rt-cd__link">View cohort</Link></p>}
      </section>

      <section className="rt-acc__card" aria-labelledby="rt-pws-ord-lrn">
        <h2 className="rt-acc__h2" id="rt-pws-ord-lrn">Learners</h2>
        {o.learners.length ? (
          <LearnersList learners={o.learners} link={link} />
        ) : (
          <p className="rt-acc__note">{o.waitingUntil ? copy.link.learnersLater : `${o.quantity} ${o.quantity === 1 ? "place" : "places"}: our team booked them without the learners’ names. Contact us for them.`}</p>
        )}
      </section>

      <section className="rt-acc__card" aria-labelledby="rt-pws-ord-bill">
        <h2 className="rt-acc__h2" id="rt-pws-ord-bill">Customer</h2>
        <dl className="rt-adm-dl">
          <div><dt>Name</dt><dd>{c.name}</dd></div>
          {c.company && <div><dt>Company</dt><dd>{[c.company, c.companyRole, c.companySize && `${c.companySize} employees`].filter(Boolean).join(" · ")}</dd></div>}
          <div><dt>Email</dt><dd><a href={`mailto:${c.email}`}>{c.email}</a></dd></div>
          {c.phone && <div><dt>Phone</dt><dd><a href={`tel:${c.phone.replace(/\s/g, "")}`}>{c.phone}</a></dd></div>}
          {c.address && <div><dt>Billing address</dt><dd>{c.address}</dd></div>}
        </dl>
      </section>

      {m && (
        <section className="rt-acc__card" aria-labelledby="rt-pws-ord-earn">
          <h2 className="rt-acc__h2" id="rt-pws-ord-earn">Earning details</h2>
          <dl className="rt-adm-dl rt-pws-money__dl">
            <div><dt>Price</dt><dd>{pence(m.pricePence)}</dd></div>
            <div><dt>Transaction fee ({pct(m.feeBps)})</dt><dd>−{pence(m.feePence)}</dd></div>
            <div><dt>ReadTraining commission ({pct(m.commissionBps)} after the fee)</dt><dd>−{pence(m.commissionPence)}</dd></div>
            {m.givenBackPence > 0 && <div><dt>Refunded from your share</dt><dd>−{pence(m.givenBackPence)}</dd></div>}
            <div className="-total"><dt>Your earning</dt><dd>{pence(m.earningPence)}</dd></div>
          </dl>
          {m.discountPence > 0 && <p className="rt-acc__note rt-adm-mt">The customer had a ReadTraining discount of {pence(m.discountPence)}. ReadTraining pays it: you earn on the full price.</p>}
        </section>
      )}

      <p className="rt-acc__note">{copy.help} <Link href={contactHref("booking", { reference: o.ref })}>Contact us</Link></p>
    </div>
  );
}
