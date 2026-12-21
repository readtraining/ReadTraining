"use client";

import React, { useEffect, useState } from "react";
import { ErrorState } from "@/components/states/States";
import Sheet from "@/components/testPrep/runner/Sheet";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { admin as A } from "@/data/admin";
import { useAdminAccess } from "@/lib/adminContext";
import { formatDate, formatPrice } from "@/lib/format";
import { api } from "@/lib/trpc/react";
import { errorText } from "@/lib/useMe";
import { Said, TableSkeleton, Tabs, Empty, PageLink, Pager, Req, formatWhen, usePaging, getQuery, setQuery } from "./adminParts";
import { HowBackNote, LateRefund, OverdueTag, RefundDecision, RefundLines, RefundMoneyActions, refundPill, useMoneyRefresh } from "./moneyParts";
import { AdminStatus } from "./AdminStatus";
import { Confirm } from "@/components/providerWorkspace/settingsForm";

// Refunds (Part B, B4; M5-15; API admin.refunds): every refund by where it stands, in tabs with counts: to decide (oldest first),
// with the provider (a customer's request while its provider has time to answer), being refunded, failed, done. Each row says who
// asked, where it stands with its provider, how its money goes back, and offers only what the server allows (`may`, the same rule
// as its decide: refundDecision.mts).
const REFUND_TABS = ["decide", "provider", "refunding", "failed", "done", "stripe"];
export function AdminRefunds() {
  const [tab, setTab] = useState("decide");
  const [said, setSaid] = useState("");
  const paging = usePaging({ key: "asked", dir: -1 });
  useEffect(() => {
    const t = getQuery("tab");
    if (REFUND_TABS.includes(t)) setTab(t);
  }, []);
  const pick = (t) => { setTab(t); setQuery("tab", t === "decide" ? "" : t); paging.restart(); };
  const list = api.admin.refunds.list.useQuery({ tab, page: paging.page, limit: paging.limit }, { enabled: paging.ready, placeholderData: (prev) => prev });
  const c = A.refunds;
  const limit = list.data?.limitPence;
  return (
    <div className="rt-acc__stack">
      <Said text={said} />
      <div className="rt-adm-toolbar">
        <Tabs tabs={REFUND_TABS.map((key) => ({ key, label: key === "decide" && list.data?.counts?.overdue ? c.tabOverdue.replace("{label}", c.tabs.decide).replace("{n}", list.data.counts.overdue) : c.tabs[key], count: list.data?.counts?.[key] }))} value={tab} onChange={pick} label="Show refunds" />
      </div>
      {list.data && tab === "decide" && <p className="rt-acc__note">{limit === null ? c.noLimit : c.yourLimit.replace("{limit}", formatPrice((limit ?? 0) / 100))}</p>}
      {/* a late or stray payment's refund Stripe failed (OR-4, Q1): no refund row, listed first in Failed until paid back by hand */}
      {list.data && tab === "failed" && list.data.late?.length > 0 && (
        <>
          <h2 className="rt-acc__h2">{c.late.heading}</h2>
          <ul className="rt-adm-items">{list.data.late.map((l) => <LateRefund key={l.stripeRefundId} late={l} onDone={setSaid} />)}</ul>
        </>
      )}
      {list.error ? (
        <ErrorState onRetry={() => list.refetch()} />
      ) : list.isLoading || !paging.ready ? (
        <TableSkeleton rows={4} />
      ) : tab === "stripe" ? (
        list.data.made.length ? (
          <>
            <p className="rt-acc__note">{c.made.lead}</p>
            <ul className="rt-adm-items">
              {list.data.made.map((m) => <MadeInStripe key={m.stripeId} made={m} onDone={setSaid} />)}
            </ul>
            <div className="rt-acc__card"><Pager paging={paging} total={list.data.total} label="refunds made in Stripe" /></div>
          </>
        ) : (
          <Empty title={c.emptyTabs.stripe[0]} text={c.emptyTabs.stripe[1]} />
        )
      ) : list.data.refunds.length ? (
        <>
          <ul className="rt-adm-items">
            {list.data.refunds.map((r) => (
              <li key={r.id} className="rt-acc__card rt-adm-item">
                <div className="rt-adm-item__body">
                  <div className="rt-adm-item__top">
                    <AdminStatus kind="refund" status={refundPill(r)}>{c.statuses[refundPill(r)]}</AdminStatus>
                    <OverdueTag refund={r} />
                  </div>
                  <p className="rt-adm-strong rt-adm-review__title">{formatPrice(r.amount)} <span className="rt-adm-muted">of {formatPrice(r.order.paid)}</span></p>
                  <p className="rt-acc__note"><PageLink href={`/admin/orders/${r.order.ref}`} className="rt-adm-strong">{r.order.ref}</PageLink> · {r.order.buyer} · {r.order.course} · {r.provider}</p>
                  <p className="rt-adm-item__reason">{r.reason}</p>
                  <RefundLines refund={r} />
                  <HowBackNote back={r.back} kind="approve" />
                </div>
                <div className="rt-adm-item__actions"><RefundDecision refund={r} limitPence={limit} onDone={setSaid} /><RefundMoneyActions refund={r} onDone={setSaid} /></div>
              </li>
            ))}
          </ul>
          <div className="rt-acc__card"><Pager paging={paging} total={list.data.total} label="refunds" /></div>
        </>
      ) : tab === "failed" && list.data.late?.length ? null : (
        <Empty title={c.emptyTabs[tab][0]} text={c.emptyTabs[tab][1]} />
      )}
    </div>
  );
}

// A refund made in Stripe's dashboard, not in our books yet (M5-16, S3): our team records it on the booking it was for. The server asks
// Stripe about it again and checks it fits the booking; nothing more is sent to Stripe.
function MadeInStripe({ made: m, onDone }) {
  const me = useAdminAccess();
  const record = api.admin.refunds.record.useMutation();
  const refresh = useMoneyRefresh();
  const [open, setOpen] = useState(false);
  const [orderId, setOrderId] = useState("");
  const [error, setError] = useState("");
  const c = A.refunds;
  const fill = (s, v) => Object.entries(v).reduce((t, [k, x]) => t.replaceAll(`{${k}}`, x), s);
  const go = async (e) => {
    e.preventDefault();
    if (!orderId) return setError(c.made.choose);
    try {
      await record.mutateAsync({ stripeRefundId: m.stripeId, orderId });
      setOpen(false);
      onDone(fill(c.made.done, { ref: m.bookings.find((b) => b.id === orderId)?.ref ?? "" }));
      refresh().catch(() => {});
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <li className="rt-acc__card rt-adm-item">
      <div className="rt-adm-item__body">
        <p className="rt-adm-strong rt-adm-review__title">{formatPrice(m.amount)}</p>
        <p className="rt-acc__note">{fill(c.made.line, { amount: formatPrice(m.amount), payment: m.payment, when: formatWhen(Date.parse(m.at)) })}</p>
        <small className="rt-adm-refund__line">{m.stripeId}{m.stripeStatus === "pending" ? ` · ${c.made.pending}` : ""}</small>
      </div>
      {me?.permissions?.includes("refunds") && (
        <div className="rt-adm-item__actions">
          <button type="button" className="button -sm -purple-1 text-white" onClick={() => { setError(""); setOrderId(m.bookings.length === 1 ? m.bookings[0].id : ""); setOpen(true); }}>{c.made.record}</button>
        </div>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title={c.made.title} closeLabel="Close" busy={record.isPending}
        description={fill(c.made.text, { amount: formatPrice(m.amount), payment: m.payment, id: m.stripeId })}>
        <form className="rt-q__form rt-biz__sheetform" noValidate onSubmit={go}>
          <div className="rt-field">
            <label htmlFor={`rt-made-${m.stripeId}`}>{c.made.booking}<Req /></label>
            <FieldSelect id={`rt-made-${m.stripeId}`} label={c.made.booking} value={orderId} onChange={(v) => { setOrderId(v); setError(""); }} placeholder={c.made.choose} invalid={Boolean(error)}
              options={m.bookings.map((b) => ({ value: b.id, label: fill(c.made.bookingOption, { ref: b.ref, buyer: b.buyer, course: b.course, left: formatPrice(b.left) }) }))} />
          </div>
          {error && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{error}</p>}
          <div className="rt-pws-set__actions">
            <button type="submit" className="button -md -purple-1 text-white" disabled={record.isPending}>{c.made.save}</button>
            <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={() => setOpen(false)} disabled={record.isPending}>Cancel</button>
          </div>
        </form>
      </Sheet>
    </li>
  );
}

// Disputes (API admin.disputes): open ones first, by evidence deadline; won or lost with the "disputes" switch. Lost reverses the
// amount in the ledger.
export function AdminDisputes() {
  const me = useAdminAccess();
  const canManage = me?.permissions?.includes("disputes");
  const [tab, setTab] = useState("open");
  const [said, setSaid] = useState("");
  const [losing, setLosing] = useState(null); // the dispute waiting for "Mark as lost?" (it reverses money and can't be undone)
  const list = api.admin.disputes.list.useQuery({ status: tab });
  const close = api.admin.disputes.close.useMutation();
  const refresh = useMoneyRefresh();
  const c = A.disputes;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  const decide = async (x, outcome) => {
    try {
      await close.mutateAsync({ id: x.id, outcome });
      await refresh();
      setSaid(outcome === "won" ? c.wonDone : c.lostDone);
    } catch (err) {
      setSaid(errorText(err));
    }
  };
  return (
    <div className="rt-acc__stack">
      <Said text={said} />
      <Tabs tabs={Object.keys(c.tabs).map((key) => ({ key, label: c.tabs[key], count: list.data?.counts?.[key] }))} value={tab} onChange={setTab} label="Show disputes" />
      {list.error ? (
        <ErrorState onRetry={() => list.refetch()} />
      ) : list.isLoading ? (
        <TableSkeleton rows={3} />
      ) : list.data.disputes.length ? (
        <ul className="rt-adm-items">
          {list.data.disputes.map((x) => (
            <li key={x.id} className="rt-acc__card rt-adm-item">
              <div className="rt-adm-item__body">
                <div className="rt-adm-item__top">
                  <AdminStatus kind="dispute" status={x.status}>{c.statuses[x.status]}</AdminStatus>
                  {x.status === "open" && <AdminStatus kind="due" status={x.evidenceDue < today ? "late" : "warn"}>{c.columns.due}: {formatDate(x.evidenceDue)}</AdminStatus>}
                </div>
                <p className="rt-adm-strong rt-adm-review__title">{x.amount === 0 ? c.zero : formatPrice(x.amount)}</p>
                <p className="rt-acc__note"><PageLink href={`/admin/orders/${x.order.ref}`} className="rt-adm-strong">{x.order.ref}</PageLink> · {x.order.buyer} · {x.order.course} · {x.provider}</p>
                <p className="rt-adm-item__reason">{x.reason}</p>
                {x.status === "lost" && <p className="rt-acc__note">{c.lostNote}</p>}
                {x.status === "open" && x.stripe && <p className="rt-acc__note">{c.stripeNote}</p>}
                {x.stripe && x.stripeStatus && <small className="rt-adm-refund__line">{c.stripeLine.replace("{step}", c.steps[x.stripeStatus] || x.stripeStatus.replace(/_/g, " ")).replace("{reason}", c.bankReasons[x.stripeReason] || (x.stripeReason || "").replace(/_/g, " "))}</small>}
                {x.fee !== null && x.fee !== undefined && <small className="rt-adm-refund__line">{c.feeLine.replace("{fee}", formatPrice(x.fee)).replace("{charged}", x.chargedToProvider > 0 ? c.feeCharged.replace("{amount}", formatPrice(x.chargedToProvider)) : c.feeNotCharged)}</small>}
              </div>
              {canManage && x.status === "open" && !x.stripe && (
                <div className="rt-adm-item__actions">
                  <button type="button" className="rt-cd__link rt-adm-danger" onClick={() => setLosing(x)} aria-haspopup="dialog" disabled={close.isPending}>{c.lost}</button>
                  <button type="button" className="button -sm -purple-1 text-white" onClick={() => decide(x, "won")} disabled={close.isPending}>{c.won}</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={c.emptyTabs[tab][0]} text={c.emptyTabs[tab][1]} />
      )}
      <Confirm open={Boolean(losing)} onClose={() => setLosing(null)} danger title={c.lostAsk.title}
        text={losing ? c.lostAsk.text.replace("{amount}", formatPrice(losing.amount)).replace("{ref}", losing.order.ref) : ""} confirmLabel={c.lost}
        onConfirm={() => { const x = losing; setLosing(null); decide(x, "lost"); }} />
    </div>
  );
}
