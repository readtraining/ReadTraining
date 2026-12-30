"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import Sheet from "@/components/testPrep/runner/Sheet";
import { ErrorState } from "@/components/states/States";
import { admin as A } from "@/data/admin";
import { useAdminAccess } from "@/lib/adminContext";
import { focusFirstError } from "@/lib/focusFirstError";
import { formatDate, formatPrice } from "@/lib/format";
import { api } from "@/lib/trpc/react";
import { errorsFrom } from "@/lib/useMe";
import { useFromLink } from "@/lib/backLink";
import { DetailSkeleton, Said, SortTh, formatWhen, Empty, FirstAidMark, PageLink, Req } from "./adminParts";
import { describedBy, field } from "./contentParts";
import { AskForCustomerForm, DisputeForm, HowBackNote, RefundDecision, OverdueTag, RefundLines, RefundMoneyActions, RefundRequestForm, orderWords, refundPill, sentSaid, useMoneyRefresh } from "./moneyParts";
import { AdminStatus, AdminTag } from "./AdminStatus";
import TextArea from "@/components/forms/TextArea";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { includedList } from "@/lib/packages";
import { isOpenRefund } from "@/lib/refunds";
import PaymentLinkPanel from "@/components/providerWorkspace/PaymentLinkPanel";
import { WAITING_CHECK_MS } from "@/components/providerWorkspace/PaymentLinkPanel";

const copy = A.orders;
const d = copy.detail;
const L = A.ledger;

// One order (Part B, B4; API admin.orders.get): who booked what, where the money goes (fee, commission, provider's share, at the
// rates of the day it was booked), what has been given back and what is left, then refunds and disputes with their decisions,
// and the order's ledger. Start a refund, record a dispute (card payments) or cancel the booking from here; refunds and
// cancellations are recorded only until a payment provider is connected, and the screen says so.
// A payment link still waiting for its customer (M5-38): ours or a provider's, with Copy link, Resend and Cancel for whoever books for
// customers. Cancelled, the order shows as ended (its booking failed, its places free).
function WaitingLink({ payment, onChanged }) {
  const input = { ref: payment.ref };
  const link = api.admin.orders.linkOf.useQuery(input, { retry: false });
  const resend = api.admin.orders.resendLink.useMutation();
  const cancel = api.admin.orders.cancelLink.useMutation();
  return (
    <PaymentLinkPanel
      waitingUntil={payment.holdUntil}
      link={link}
      act
      busy={resend.isPending || cancel.isPending}
      onResend={async (email) => { try { const r = await resend.mutateAsync({ ...input, ...(email ? { email } : {}) }); link.refetch(); onChanged(); return r; } catch (e) { onChanged(); throw e; } }}
      onCancel={async () => { try { await cancel.mutateAsync(input); onChanged(); } catch (e) { onChanged(); throw e; } }}
    />
  );
}

export default function AdminOrder({ reference }) {
  const me = useAdminAccess();
  const perms = me?.permissions ?? [];
  // a payment link still waiting: the page asks again every 10 seconds (and when the tab is opened again), so it turns paid, or ends,
  // by itself (WAITING_CHECK_MS, as the provider's order page); a refused Resend or Cancel reloads it at once (WaitingLink)
  const order = api.admin.orders.get.useQuery({ ref: reference }, { retry: false, refetchOnWindowFocus: true, refetchInterval: (q) => (q.state.data?.method === "payment_link" && q.state.data.payment?.status === "pending" && Date.parse(q.state.data.payment.holdUntil ?? "") > Date.now() ? WAITING_CHECK_MS : false) });
  // a booking on a date the provider cancelled (M5-41): our team chooses the full refund for the customer
  const chooseRefund = api.admin.orders.chooseRefund.useMutation();
  const [choiceError, setChoiceError] = useState(null);
  // ... or moves it to another date for them (M5-42): the dates the server offers, at the same price or cheaper
  const moveQ = api.admin.orders.moveOptions.useQuery({ orderId: order.data?.id ?? "" }, { enabled: Boolean(order.data?.choice && perms.includes("orders.book")), retry: false });
  const chooseMove = api.admin.orders.chooseMove.useMutation();
  const [moveTo, setMoveTo] = useState("");
  // only for this admin's refund limit (the decision buttons say when a refund is above it)
  const refunds = api.admin.refunds.list.useQuery({ tab: "decide", page: 1, limit: 1 });
  const [sheet, setSheet] = useState(null); // "refund" | "dispute" | "cancel" | "date"
  const [said, setSaid] = useState("");
  if (order.isLoading) return <DetailSkeleton />;
  if (order.error?.data?.code === "NOT_FOUND") return <Empty kind="missing" title={d.notFound} action={{ href: "/admin/orders", label: d.back }} />;
  if (order.error) return <ErrorState onRetry={() => order.refetch()} />;
  const o = order.data;
  const open = !["cancelled", "refunded"].includes(o.status);
  const openCase = o.refunds.some((r) => isOpenRefund(r.status)) || o.disputes.some((x) => x.status === "open");
  const done = (message) => {
    setSheet(null);
    setSaid(message);
  };
  const s = o.split;

  return (
    <div className="rt-acc__stack">
      <Said text={said} />
      <section className="rt-acc__card rt-adm-hero" aria-label="Order">
        <div>
          <div className="rt-adm-item__top">
            <AdminStatus kind="order" status={o.status}>{orderWords(o, o.linkEnd)}</AdminStatus>
            <span className="rt-adm-item__when">Booked {formatWhen(Date.parse(o.at))}{o.channel === "staff" && o.bookedBy ? ` · ${copy.staff.replace("{name}", o.bookedBy)}` : o.channel === "provider" ? ` · ${o.bookedBy ? copy.providerBooked.replace("{name}", o.bookedBy) : copy.providerFormer}` : ""}</span>
          </div>
          <h1 className="rt-adm__h1 rt-adm-hero__name">{o.ref}</h1>
          <p className="rt-acc__note">{o.buyer.name} · {formatPrice(o.paid)} · {copy.methods[o.method]}</p>
        </div>
        {open && o.tookMoney && (
          <div className="rt-adm-hero__actions">
            {o.left > 0 && o.method !== "free" && !o.choice && <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => setSheet("refund")}>{d.requestRefund}</button>}
            {/* a customer who contacted us: their provider decides it, as one asked from their account (M5-15, Q2) */}
            {o.left > 0 && o.method !== "free" && !openCase && <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => setSheet("ask")}>{A.refunds.ask}</button>}
            {o.disputable > 0 && perms.includes("disputes") && ["card", "payment_link", "bnpl"].includes(o.method) && <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => setSheet("dispute")}>{d.openDispute}</button>}
            {/* cancelling waits while a refund request or dispute is open (the API refuses it: QA AR-2) */}
            {perms.includes("refunds") && !openCase && !o.choice && <button type="button" className="rt-cd__link rt-adm-danger" onClick={() => setSheet("cancel")}>{d.cancel}</button>}
          </div>
        )}
        {/* a paid booking whose date is still to be arranged: its provider is paid once it has a date that has passed (decided 10 Dec) */}
        {o.toArrange && (
          <div className="rt-acc__notice -warn rt-adm-mt rt-adm-arrange" role="status">
            <p>{d.toArrange}</p>
            {perms.includes("orders.book") && <button type="button" className="button -sm -outline-purple-1 text-purple-1" aria-haspopup="dialog" onClick={() => setSheet("date")}>{d.setDate}</button>}
          </div>
        )}
        {/* its date was cancelled by the provider (M5-41): the customer chooses a refund or another date until the day shown; our team may choose for them */}
        {o.choice && (
          <div className="rt-acc__notice -warn rt-adm-mt rt-adm-arrange" role="status">
            <p>{d.choosing.replace("{day}", o.choice.by ? formatDate(o.choice.by) : "")}</p>
            {choiceError && <p className="rt-q__err" role="alert">{choiceError}</p>}
            {perms.includes("refunds") && (
              <button type="button" className="button -sm -outline-purple-1 text-purple-1" disabled={chooseRefund.isPending} aria-busy={chooseRefund.isPending || undefined}
                onClick={async () => { setChoiceError(null); try { await chooseRefund.mutateAsync({ orderId: o.id }); order.refetch(); } catch (e) { setChoiceError(e?.message || d.choiceFailed); } }}>
                {chooseRefund.isPending ? d.choiceBusy : d.chooseRefund}
              </button>
            )}
            {perms.includes("orders.book") && (moveQ.data?.length ? (
              <div className="rt-adm-arrange">
                <FieldSelect id="rt-ord-move" label={d.moveTo} value={moveTo} onChange={setMoveTo} compact
                  options={[{ value: "", label: d.moveTo }, ...moveQ.data.map((m) => ({ value: m.cohortId, label: `${formatDate(m.startsOn)}${Array.isArray(m.sessions) && m.sessions[0]?.from ? ` ${m.sessions[0].from}` : ""}${m.venue?.city ? `, ${m.venue.city}` : ""}${m.refundPence > 0 ? ` (refund ${formatPrice(m.refundPence / 100)})` : ""}` }))]} />
                <button type="button" className="button -sm -outline-purple-1 text-purple-1" disabled={!moveTo || chooseMove.isPending} aria-busy={chooseMove.isPending || undefined}
                  onClick={async () => { setChoiceError(null); try { await chooseMove.mutateAsync({ orderId: o.id, cohortId: moveTo }); setMoveTo(""); order.refetch(); } catch (e) { setChoiceError(e?.message || d.choiceFailed); } }}>
                  {chooseMove.isPending ? d.moveBusy : d.move}
                </button>
              </div>
            ) : moveQ.data ? <p className="rt-acc__note">{d.noMove}</p> : null)}
          </div>
        )}
      </section>

      {o.method === "payment_link" && o.payment?.status === "pending" && o.payment.holdUntil && Date.parse(o.payment.holdUntil) > Date.now() && perms.includes("orders.book") && <WaitingLink payment={o.payment} onChanged={() => order.refetch()} />}

      <div className="rt-adm-grid2">
        <section className="rt-acc__card" aria-labelledby="rt-ord-split-h">
          <h2 className="rt-acc__h2" id="rt-ord-split-h">{d.split}</h2>
          {o.unpaid ? (
            <p className="rt-acc__notice" role="status">{o.payment?.status === "refunded" ? d.lateRefunded.replace("{why}", d.lateWhy[o.payment.refundWhy] ?? d.lateWhy.places_gone) : d.unpaid}</p>
          ) : (
          <>
          <p className="rt-acc__note rt-adm-cardnote">{d.splitNote.replace("{fee}", o.rates.feePercent).replace("{commission}", o.rates.commissionPercent)}</p>
          <div className="rt-adm-split" aria-hidden="true">
            {s.gross > 0 && [["fee", s.fee], ["commission", s.commission], ["provider", s.provider]].map(([k, v]) => <span key={k} className={`-${k}`} style={{ flexGrow: v }}></span>)}
          </div>
          <dl className="rt-adm-dl -money">
            <div><dt>{d.gross}</dt><dd><strong>{formatPrice(s.gross)}</strong></dd></div>
            {o.saver > 0 && <div><dt>{d.saver}</dt><dd>−{formatPrice(o.saver)}</dd></div>}
            {o.couponOff > 0 && <div><dt>{o.saver > 0 || o.coupon ? d.couponOff : d.discount}</dt><dd>−{formatPrice(o.couponOff)}</dd></div>}
            {o.discount > 0 && <div><dt>{d.paid}</dt><dd><strong>{formatPrice(o.paid)}</strong></dd></div>}
            {o.wallet > 0 && <div><dt>{d.wallet}</dt><dd>{formatPrice(o.wallet)}</dd></div>}
            {o.vat > 0 && <div><dt>{d.vat}</dt><dd>{formatPrice(o.vat)}</dd></div>}
            <div><dt><i className="rt-adm-key -fee" aria-hidden="true"></i>{d.fee}</dt><dd>{formatPrice(s.fee)}</dd></div>
            <div><dt><i className="rt-adm-key -commission" aria-hidden="true"></i>{d.commission}</dt><dd>{formatPrice(s.commission)}</dd></div>
            <div><dt><i className="rt-adm-key -provider" aria-hidden="true"></i>{d.provider}</dt><dd>{formatPrice(s.provider)}</dd></div>
            {o.given.gross > 0 && <div><dt>{d.given}</dt><dd>−{formatPrice(o.given.gross)}</dd></div>}
            <div><dt>{d.left}</dt><dd><strong>{formatPrice(o.left)}</strong></dd></div>
          </dl>
          </>
          )}
        </section>
        <section className="rt-acc__card" aria-labelledby="rt-ord-who-h">
          <h2 className="rt-acc__h2" id="rt-ord-who-h">{d.course}</h2>
          <dl className="rt-adm-dl">
            <div><dt>{d.course}</dt><dd>{o.course.found ? <PageLink href={`/admin/catalogue/${o.course.id}`} className="rt-adm-strong">{o.course.title}</PageLink> : o.course.title}{o.course.startsOn && <small className="rt-adm-dl__sub">{formatDate(o.course.startsOn)}</small>}</dd></div>
            <div><dt>Places</dt><dd>{d.places.replace("{n}", o.quantity).replace("{price}", formatPrice(o.unit))}</dd></div>
            {/* first aid bought for learners who needed it (decided 14 Dec 2026): each with its reference; refunded on its own from Request refund */}
            {o.extras?.length > 0 && <div><dt>First aid</dt><dd>{o.extras.length} × {formatPrice(o.extras[0].price)}<small className="rt-adm-dl__sub">{o.extras.map((x) => `${x.learner} (${x.ref}${x.refunded ? ", refunded" : ""})`).join(", ")}</small></dd></div>}
            {o.packageName && <div><dt>{d.package}</dt><dd>{o.packageName}</dd></div>}
            {o.packageIncludes?.length > 0 && <div><dt>Includes</dt><dd>{includedList(o.packageIncludes)}</dd></div>}
            {o.coupon && <div><dt>{d.coupon}</dt><dd>{o.coupon}</dd></div>}
            <div><dt>Provider</dt><dd><PageLink href={`/admin/providers/${o.provider.slug}`} className="rt-adm-strong">{o.provider.name}</PageLink></dd></div>
            <div><dt>{d.buyer}</dt><dd>{o.buyer.accountId ? <PageLink href={`/admin/learners/${o.buyer.accountId}`} className="rt-adm-strong">{o.buyer.name}</PageLink> : o.buyer.name}<small className="rt-adm-dl__sub">{o.buyer.email}{o.buyer.company ? ` · ${[o.buyer.company, o.contact.companyRole, o.contact.companySize && `${o.contact.companySize} employees`].filter(Boolean).join(", ")}` : ""}</small></dd></div>
            {(o.contact.phone || o.contact.address) && <div><dt>{d.contact}</dt><dd>{[o.contact.phone, o.contact.address].filter(Boolean).join(" · ")}</dd></div>}
            {o.note && <div><dt>Note</dt><dd>{o.note}</dd></div>}
          </dl>
        </section>
      </div>

      {(o.payment || o.learners.length > 0 || o.seller) && (
        <div className="rt-adm-grid2">
          {o.payment && <PaymentCard payment={o.payment} linkEnd={o.linkEnd} />}
          <section className="rt-acc__card" aria-labelledby="rt-ord-lrn-h">
            <h2 className="rt-acc__h2" id="rt-ord-lrn-h">{d.learners}</h2>
            {o.learners.length ? (
              <dl className="rt-adm-dl">
                {o.learners.map((l) => <div key={l.email}><dt>{l.name}</dt><dd>{l.email}{l.phone && <small className="rt-adm-dl__sub">{l.phone}</small>}{l.firstAid && <small className="rt-adm-dl__sub"><FirstAidMark value={l.firstAid} booked={l.firstAidRef} /></small>}</dd></div>)}
              </dl>
            ) : (
              <p className="rt-acc__note">{d.noLearners}</p>
            )}
            {o.seller && (
              <>
                <h3 className="rt-adm-h3 rt-adm-mt">{d.seller}</h3>
                <dl className="rt-adm-dl">
                  <div><dt>Name</dt><dd>{o.seller.name}{o.seller.city ? `, ${o.seller.city}` : ""}</dd></div>
                  {o.seller.vatNumber && <div><dt>VAT number</dt><dd>{o.seller.vatNumber}</dd></div>}
                  <div><dt>Terms</dt><dd>{o.seller.ownTerms ? d.terms.own.replace("{date}", o.seller.termsAt ? formatWhen(Date.parse(o.seller.termsAt)) : "") : d.terms.ours}</dd></div>
                </dl>
              </>
            )}
          </section>
        </div>
      )}

      <section className="rt-acc__card" aria-labelledby="rt-ord-rf-h">
        <h2 className="rt-acc__h2" id="rt-ord-rf-h">{d.refunds}</h2>
        {o.refunds.length ? (
          <ul className="rt-adm-list">
            {o.refunds.map((r) => (
              <li key={r.id}>
                <div>
                  <span className="rt-adm-strong">{formatPrice(r.amount)}</span> <AdminStatus kind="refund" status={refundPill(r)}>{A.refunds.statuses[refundPill(r)]}</AdminStatus> <OverdueTag refund={r} />
                  <small>{r.reason}</small>
                  <RefundLines refund={r} />
                  <HowBackNote back={r.back} kind="approve" />
                </div>
                <div className="rt-adm-list__side"><RefundDecision refund={r} limitPence={refunds.data?.limitPence} onDone={setSaid} /><RefundMoneyActions refund={r} onDone={setSaid} /></div>
              </li>
            ))}
          </ul>
        ) : <p className="rt-acc__note">{d.noRefunds}</p>}
      </section>

      {o.disputes.length > 0 && (
        <section className="rt-acc__card" aria-labelledby="rt-ord-dp-h">
          <h2 className="rt-acc__h2" id="rt-ord-dp-h">{d.disputes}</h2>
          <ul className="rt-adm-list">
            {o.disputes.map((x) => (
              <li key={x.id}>
                <div><span className="rt-adm-strong">{x.amount === 0 ? A.disputes.zero : formatPrice(x.amount)}</span> <AdminStatus kind="dispute" status={x.status}>{A.disputes.statuses[x.status]}</AdminStatus><small>{x.reason} · {A.disputes.columns.due}: {formatDate(x.evidenceDue)}</small></div>
              </li>
            ))}
          </ul>
          <PageLink href="/admin/disputes" className="fb-textlink rt-adm-mt">{A.disputes.title}<i className="icon-arrow-right text-12" aria-hidden="true"></i></PageLink>
        </section>
      )}

      <section className="rt-acc__card rt-biz__tablecard" aria-labelledby="rt-ord-lg-h">
        <h2 className="rt-acc__h2" id="rt-ord-lg-h">{d.ledger}</h2>
        <p className="rt-acc__note rt-adm-cardnote">{d.ledgerNote}</p>
        <LedgerTable entries={o.ledger} />
      </section>

      <Sheet open={sheet === "refund"} onClose={() => setSheet(null)} title={A.refunds.requestTitle} closeLabel="Close">
        {sheet === "refund" && <RefundRequestForm order={o} onDone={done} />}
      </Sheet>
      <Sheet open={sheet === "ask"} onClose={() => setSheet(null)} title={A.refunds.askTitle.replace("{provider}", o.provider.name)} closeLabel="Close">
        {sheet === "ask" && <AskForCustomerForm order={o} onDone={done} />}
      </Sheet>
      <Sheet open={sheet === "dispute"} onClose={() => setSheet(null)} title={A.disputes.openTitle} closeLabel="Close">
        {sheet === "dispute" && <DisputeForm order={o} onDone={done} />}
      </Sheet>
      <Sheet open={sheet === "cancel"} onClose={() => setSheet(null)} title={d.cancelTitle} closeLabel="Close">
        {sheet === "cancel" && <CancelForm order={o} onDone={done} />}
      </Sheet>
      <Sheet open={sheet === "date"} onClose={() => setSheet(null)} title={d.setDateTitle} closeLabel="Close">
        {sheet === "date" && <SetDateForm order={o} onDone={done} />}
      </Sheet>
    </div>
  );
}

// a ledger's rows (the order page and Transactions): signed amounts, from the provider's side; `sorter` makes the date sortable.
// Discount: the part of the gross ReadTraining paid (a coupon or Skill Saver; the money that moved is the gross less it), shown
// only when a line has one.
export function LedgerTable({ entries, showOrder = false, sorter = null }) {
  const link = useFromLink();
  const c = L.columns;
  const discounts = entries.some((e) => e.discount);
  const sign = (n) => (n < 0 ? `−${formatPrice(-n)}` : formatPrice(n));
  return (
    // wider than its card between about 992 and 1200px: it scrolls sideways inside it (no row menus here; QA UI-30)
    <div className="rt-adm-scroll">
      <table className="rt-biz__table rt-adm-table rt-adm-ledger">
      <thead><tr>{sorter ? <SortTh label={c.when} col="when" sorter={sorter} numeric /> : <th scope="col">{c.when}</th>}<th scope="col">{c.type}</th>{showOrder && <th scope="col">{c.what}</th>}<th scope="col" className="rt-adm-num">{c.gross}</th>{discounts && <th scope="col" className="rt-adm-num">{c.discount}</th>}<th scope="col" className="rt-adm-num">{c.fee}</th><th scope="col" className="rt-adm-num">{c.commission}</th><th scope="col" className="rt-adm-num">{c.share}</th></tr></thead>
      <tbody>
        {entries.map((e) => (
          <tr key={e.id}>
            <td data-label={c.when}><span className="rt-nowrap">{formatWhen(Date.parse(e.at))}</span>{e.by && <small>{e.by}</small>}</td>
            <td data-label={c.type}><AdminTag>{L.types[e.type]}</AdminTag>{e.note && <small>{e.note}</small>}</td>
            {showOrder && <td data-label={c.what}>{e.orderRef ? <Link href={link(`/admin/orders/${e.orderRef}`)} className="rt-adm-strong rt-nowrap">{e.orderRef}</Link> : e.payoutRef ? <span className="rt-adm-strong">{e.payoutRef}</span> : <span className="rt-adm-muted">–</span>}<small>{e.providerName}</small></td>}
            <td data-label={c.gross} className="rt-adm-num-cell">{e.gross ? sign(e.gross) : "–"}</td>
            {discounts && <td data-label={c.discount} className="rt-adm-num-cell">{e.discount ? sign(e.discount) : "–"}</td>}
            <td data-label={c.fee} className="rt-adm-num-cell">{e.fee ? sign(e.fee) : "–"}</td>
            <td data-label={c.commission} className="rt-adm-num-cell">{e.commission ? sign(e.commission) : "–"}</td>
            <td data-label={c.share} className={`rt-adm-num-cell${e.provider < 0 ? " -minus" : ""}`}><strong>{sign(e.provider)}</strong></td>
          </tr>
        ))}
      </tbody>
      </table>
    </div>
  );
}

// "Set its date" on a booking whose date is still to be arranged: one of its course's dates with room for its places (the staff
// booking's list, API admin.orders.bookingDates); the server checks it again under its locks (setDate)
const WAY = { classroom: "Classroom", "live-online": "Live online" };
function SetDateForm({ order, onDone }) {
  const setDate = api.admin.orders.setDate.useMutation();
  const refresh = useMoneyRefresh();
  const dates = api.admin.orders.bookingDates.useQuery({ courseId: order.course.id });
  // a booking with first aid answers takes a classroom date only (decided 15 Dec 2026): first aid is for classroom dates
  const withFirstAid = (order.learners ?? []).some((l) => l.firstAid);
  const fits = (dates.data ?? []).filter((x) => x.placesLeft >= order.quantity && (!withFirstAid || x.method === "classroom"));
  const [cohortId, setCohortId] = useState("");
  const [error, setError] = useState("");
  const ref = useRef(null);
  const label = (x) => [formatDate(x.startsOn) + (x.endsOn !== x.startsOn ? ` to ${formatDate(x.endsOn)}` : ""), WAY[x.method] || x.method, x.place, `${x.placesLeft} ${x.placesLeft === 1 ? "place" : "places"} left`].filter(Boolean).join(" · ");
  const submit = async (e) => {
    e.preventDefault();
    if (!cohortId) {
      setError("Choose a date.");
      return focusFirstError(ref.current);
    }
    try {
      const r = await setDate.mutateAsync({ orderId: order.id, cohortId });
      await refresh();
      onDone(d.dateSet.replace("{date}", formatDate(r.startsOn)));
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setError(fields.cohortId || general);
      focusFirstError(ref.current);
    }
  };
  return (
    <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={submit}>
      <p className="rt-acc__note">{d.setDateText}</p>
      {field("rt-sd-date", <>{d.setDateField}<Req /></>, dates.isLoading ? null : fits.length ? null : d.noDates, error, (
        <FieldSelect id="rt-sd-date" label={d.setDateField} value={cohortId} onChange={(id) => { setCohortId(id); setError(""); }} options={fits.map((x) => ({ value: x.id, label: label(x) }))} disabled={!fits.length} invalid={Boolean(error)} describedBy={describedBy("rt-sd-date", fits.length ? null : d.noDates, error)} inline />
      ))}
      <div className="rt-pws-set__actions">
        <button type="submit" className="button -md -purple-1 text-white" disabled={setDate.isPending || !fits.length} aria-busy={setDate.isPending || undefined}>{d.setDate}</button>
      </div>
    </form>
  );
}

export function CancelForm({ order, onDone }) {
  const cancel = api.admin.orders.cancel.useMutation();
  // opened from the Orders list, the row doesn't carry how the money goes back: the order's own answer does, so it is said before
  // the cancel, as on the order page (QA: from the list it was said only after)
  const full = api.admin.orders.get.useQuery({ ref: order.ref }, { enabled: order.cancelBack === undefined });
  const back = order.cancelBack !== undefined ? order.cancelBack : full.data?.cancelBack;
  const refresh = useMoneyRefresh();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const ref = useRef(null);
  const submit = async (e) => {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setError("Enter why the booking is cancelled.");
      return focusFirstError(ref.current);
    }
    try {
      const res = await cancel.mutateAsync({ orderId: order.id, reason: reason.trim() });
      await refresh();
      onDone(sentSaid(res, "cancelled", d.cancelled));
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setError(fields.reason || (err?.data?.code === "FORBIDDEN" ? "Above your refund limit: a Full admin cancels this booking." : general));
      focusFirstError(ref.current);
    }
  };
  return (
    <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={submit}>
      <p className="rt-acc__note">{d.cancelText}</p>
      <HowBackNote back={back} kind="cancel" />
      <p className="rt-adm-strong">{order.ref} · {formatPrice(order.left)} left</p>
      {field("rt-cn-reason", <>{d.cancelReason}<Req /></>, null, error, <TextArea id="rt-cn-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={describedBy("rt-cn-reason", null, error)} />)}
      {/* from the Orders list, not before "how the money goes back" has loaded and been read (QA note) */}
      <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={cancel.isPending || full.isLoading}>{d.cancel}</button>
    </form>
  );
}

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short", timeZone: "Europe/London" });
// The online payment (M4-36): the whole basket's one payment, its reference and status, what the card was charged and the wallet
// credit used, Stripe's ids with a link to them in Stripe's dashboard (test or live, as the payment was), a pending one's hold, and
// the other courses (orders) in the same payment.
function PaymentCard({ payment: pm, linkEnd }) {
  const c = d.payment;
  const stripeUrl = (kind, id) => `https://dashboard.stripe.com/${pm.livemode ? "" : "test/"}${kind}/${id}`;
  const held = pm.status === "pending" && pm.holdUntil;
  const over = held && Date.parse(pm.holdUntil) < Date.now();
  return (
    <section className="rt-acc__card" aria-labelledby="rt-ord-pay-h">
      <h2 className="rt-acc__h2" id="rt-ord-pay-h">{c.title}</h2>
      <p className="rt-acc__note rt-adm-cardnote">{c.note}</p>
      {held && <p className={`rt-acc__notice${over ? "" : " -warn"}`} role="status">{(over ? c.holdOver : c.holdUntil).replace("{time}", clock.format(new Date(pm.holdUntil)))}</p>}
      <dl className={`rt-adm-dl${held ? " rt-adm-mt" : ""}`}>
        <div><dt>{c.ref}</dt><dd><strong>{pm.ref}</strong></dd></div>
        <div><dt>{c.status}</dt><dd>{over ? c.expired : linkEnd ? A.orders.linkEnds[linkEnd] : c.statuses[pm.status] || pm.status}{pm.paidAt && <small className="rt-adm-dl__sub">{c.paidAt} {formatWhen(Date.parse(pm.paidAt))}</small>}</dd></div>
        {/* what the card was asked for, by the payment's state: charged (paid), charged then given back (refunded in full after a late
            payment, plan M15), otherwise never charged (being paid, failed, replaced or expired: QA AR-8) */}
        <div><dt>{pm.status === "paid" ? c.charged : pm.status === "refunded" ? c.chargedBack : c.toCharge}</dt><dd>{formatPrice(pm.charged)}{pm.charged === 0 && <small className="rt-adm-dl__sub">{c.none}</small>}</dd></div>
        {pm.wallet > 0 && <div><dt>{c.wallet}</dt><dd>{formatPrice(pm.wallet)}</dd></div>}
        {pm.intentId && <div><dt>{c.intent}{pm.livemode != null && ` (${c.mode[String(pm.livemode)]})`}</dt><dd><code>{pm.intentId}</code><small className="rt-adm-dl__sub"><a href={stripeUrl("payments", pm.intentId)} target="_blank" rel="noopener noreferrer">{c.openStripe}</a></small></dd></div>}
        {pm.chargeId && <div><dt>{c.charge}</dt><dd><code>{pm.chargeId}</code></dd></div>}
      </dl>
      {pm.others.length > 0 && (
        <>
          <h3 className="rt-adm-h3 rt-adm-mt">{c.others}</h3>
          <dl className="rt-adm-dl">
            {pm.others.map((x) => <div key={x.ref}><dt><PageLink href={`/admin/orders/${x.ref}`} className="rt-adm-strong">{x.ref}</PageLink></dt><dd>{x.course} · {x.provider}<small className="rt-adm-dl__sub">{formatPrice(x.paid)} · {orderWords(x, linkEnd)}</small></dd></div>)}
          </dl>
        </>
      )}
    </section>
  );
}
