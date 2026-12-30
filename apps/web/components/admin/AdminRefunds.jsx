"use client";

import React, { useEffect, useRef, useState } from "react";
import { ErrorState } from "@/components/states/States";
import Sheet from "@/components/testPrep/runner/Sheet";
import { admin as A } from "@/data/admin";
import { useAdminAccess } from "@/lib/adminContext";
import { formatDate, formatPrice } from "@/lib/format";
import { api } from "@/lib/trpc/react";
import { errorText } from "@/lib/useMe";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { Said, TableSkeleton, Tabs, Empty, PageLink, Pager, Req, RowMenu, Search, formatWhen, usePaging, getQuery, setQuery } from "./adminParts";
import { HowBackNote, LateRefund, OverdueTag, RefundDecision, RefundLines, RefundMoneyActions, refundPill, useMoneyRefresh } from "./moneyParts";
import { AdminStatus } from "./AdminStatus";
import { Confirm } from "@/components/providerWorkspace/settingsForm";
import TextArea from "@/components/forms/TextArea";

// Refunds (Part B, B4; M5-15; API admin.refunds): every refund by where it stands, in tabs with counts: to decide (oldest first),
// with the provider (a customer's request while its provider has time to answer), being refunded, failed, done. Each row says who
// asked, where it stands with its provider, how its money goes back, and offers only what the server allows (`may`, the same rule
// as its decide: refundDecision.mts).
const REFUND_TABS = ["decide", "provider", "refunding", "failed", "done", "stripe"];
// the Type dropdown's values (money.mts REFUND_TYPES) and Sort by's orders (REFUND_ORDERS; Overdue first only where a tab has an
// overdue rule, OVERDUE_TABS)
const TYPES = ["accepted", "unanswered", "refused", "withdrawn", "ours", "system", "cancel"];
const ORDERS = ["oldest", "newest", "overdue"];
const OVERDUE_TABS = ["decide", "refunding"];
export function AdminRefunds() {
  const [tab, setTab] = useState("decide");
  const [said, setSaid] = useState("");
  // the toolbar (the user, 29 Dec): search, Type and Sort by. Type and Sort by are kept in the address as the tab is, so a back link
  // returns to them; the search words never are (a link's ?q=, the admin search's See all, is read on open and taken out)
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [order, setOrder] = useState(""); // "": the tab's own order (To decide oldest first, the rest newest first)
  const paging = usePaging({ key: "asked", dir: -1 });
  useEffect(() => {
    const t = getQuery("tab");
    if (REFUND_TABS.includes(t)) setTab(t);
    const words = (getQuery("q") || "").trim().slice(0, 120);
    setQ(words);
    setSearch(words);
    setQuery("q", "");
    if (TYPES.includes(getQuery("type"))) setType(getQuery("type"));
    else setQuery("type", "");
    if (!ORDERS.includes(getQuery("order"))) setQuery("order", "");
    if (ORDERS.includes(getQuery("order"))) setOrder(getQuery("order"));
  }, []);
  useEffect(() => {
    const t = setTimeout(() => {
      // at most the server's 120 characters: a longer paste searches its start instead of an error. Never written to the address:
      // customers' names and emails stay out of browser history, back links and request logs (UK GDPR minimisation)
      setSearch(q.trim().slice(0, 120));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const pick = (t) => { setTab(t); setQuery("tab", t === "decide" ? "" : t); paging.restart(); };
  const chooseType = (v) => { setType(v); setQuery("type", v); paging.restart(); };
  const chooseOrder = (v) => { setOrder(v); setQuery("order", v); paging.restart(); };
  // Clear filters goes with the empty list it sits in: the focus goes to the search box, the control it cleared (never the page itself)
  const searchBox = useRef(null);
  const clear = () => { setQ(""); setSearch(""); chooseType(""); searchBox.current?.focus(); };
  const list = api.admin.refunds.list.useQuery({ tab, q: search || undefined, type: type || undefined, order: order || undefined, page: paging.page, limit: paging.limit }, { enabled: paging.ready, placeholderData: (prev) => prev });
  const c = A.refunds;
  const filtered = Boolean(search || type);
  // the orders this tab offers, and the one the server used (an order a tab doesn't have falls back to its own)
  const orders = ORDERS.filter((o) => o !== "overdue" || OVERDUE_TABS.includes(tab));
  const shownOrder = list.data?.order ?? (tab === "decide" ? "oldest" : "newest");
  // only the types this tab has under the search, and the one chosen (as Orders offers only the channels it has)
  const typeOptions = [{ value: "", label: c.type.all }, ...TYPES.filter((t) => t === type || list.data?.types?.includes(t)).map((t) => ({ value: t, label: c.type[t] }))];
  const limit = list.data?.limitPence;
  // To decide names its overdue requests, Refunding its bank refunds not sent in time: together the Dashboard's overdue figure
  const tabLabel = (key) => {
    const late = key === "decide" ? list.data?.counts?.overdue : key === "refunding" ? list.data?.counts?.overdueRefunding : 0;
    return late ? c.tabOverdue.replace("{label}", c.tabs[key]).replace("{n}", late) : c.tabs[key];
  };
  return (
    <div className="rt-acc__stack">
      <Said text={said} />
      <div className="rt-adm-toolbar">
        <Tabs tabs={REFUND_TABS.map((key) => ({ key, label: tabLabel(key), count: list.data?.counts?.[key] }))} value={tab} onChange={pick} label="Show refunds" />
        <div className="rt-adm-toolbar__end">
          <Search value={q} onChange={(v) => { setQ(v); paging.restart(); }} label={c.search} inputRef={searchBox} />
          {tab !== "stripe" && <FieldSelect id="rt-adm-ref-type" label={c.type.label} value={type} onChange={chooseType} options={typeOptions} compact />}
          {/* "Sort by" as on Approvals: its orders in a menu, the current one ticked */}
          {tab !== "stripe" && (
            <RowMenu label={`Sort by, ${c.orders[shownOrder].toLowerCase()}`} triggerClass="rt-adm-sortbtn" trigger={<><i className="icon-list-sort text-16" aria-hidden="true"></i><span aria-hidden="true">Sort by</span></>}
              items={orders.map((o) => ({ key: o, label: c.orders[o], svg: <i className={`icon-check text-12 rt-adm-sortbtn__tick${shownOrder === o ? "" : " -off"}`} aria-hidden="true"></i>, onClick: () => chooseOrder(o) }))} />
          )}
        </div>
      </div>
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
        ) : search ? (
          <Empty kind="none" title={c.none} action={{ label: c.clear, onClick: clear }} />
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
      ) : tab === "failed" && list.data.late?.length ? null : filtered ? (
        <Empty kind="none" title={c.none} action={{ label: c.clear, onClick: clear }} />
      ) : (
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
  // the amount on each booking (M1: a refund across the payment's bookings), in pounds as typed
  const [amounts, setAmounts] = useState({});
  // S5 (30 Dec): the refunds of ours this Stripe refund paid (ticked), and what none of the bookings can take, closed with why
  const [ticked, setTicked] = useState([]);
  // C7: the open requests settled with this refund (id → the amount typed) and what each gives back (id → card and wallet, from the server)
  const [settling, setSettling] = useState({});
  const [splits, setSplits] = useState({});
  const [closing, setClosing] = useState(false);
  // settling a request this admin raised: only as the sole approver, with why (the same rule as Approve)
  const [own, setOwn] = useState("");
  const [why, setWhy] = useState("");
  const [error, setError] = useState("");
  const c = A.refunds;
  const fill = (s, v) => Object.entries(v).reduce((t, [k, x]) => t.replaceAll(`{${k}}`, x), s);
  const toPence = (v) => (/^\d+(\.\d{1,2})?$/.test((v || "").trim()) ? Math.round(Number(v.trim()) * 100) : null);
  const target = Math.round(m.amount * 100);
  const waiting = m.waiting ?? [];
  const requests = m.requests ?? [];
  const settledIds = Object.keys(settling);
  const ownTicked = requests.some((q) => q.mine && settledIds.includes(q.id));
  // what Stripe's amount is made of, as the server adds it up: our refunds it paid (their card part), the bookings' parts, what is closed
  const matched = waiting.filter((w) => ticked.includes(w.id)).reduce((n, w) => n + Math.round(w.amount * 100), 0);
  const entered = m.bookings.reduce((n, b) => n + (toPence(amounts[b.id]) ?? 0), 0);
  // a settled request counts its card part (what this Stripe refund paid), as the server works it out (P3)
  const settledCard = settledIds.reduce((n, id) => n + (splits[id]?.cardPence ?? 0), 0);
  const splitsReady = settledIds.every((id) => splits[id]);
  const rest = target - matched - settledCard - entered;
  // only what none of the bookings can take, and only once every refund of ours waiting on it is ticked (the server checks both again)
  const full = m.bookings.every((b) => (toPence(amounts[b.id]) ?? 0) >= Math.round(b.left * 100));
  const allTicked = waiting.every((w) => w.sending || ticked.includes(w.id));
  const mayClose = rest > 0 && full && allTicked && !waiting.some((w) => w.sending) && requests.every((q) => settledIds.includes(q.id)) && !requests.some((q) => q.disputed);
  const closePence = closing && mayClose ? rest : 0;
  const sum = matched + settledCard + entered + closePence;
  const adds = splitsReady && sum === target;
  const start = () => {
    setError("");
    setTicked([]);
    setSettling({});
    setSplits({});
    setOwn("");
    setClosing(false);
    setWhy("");
    // one booking with nothing of ours waiting and no refund request open on it: all of it there; otherwise left for our team to share
    // (QA C7-1: with a request open, the money goes on it by ticking it, never on the booking beside it)
    setAmounts(m.bookings.length === 1 && !waiting.length && !(m.requests ?? []).length ? { [m.bookings[0].id]: (target / 100).toFixed(2) } : {});
    setOpen(true);
  };
  const tick = (id) => { setTicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id])); setError(""); };
  const toggleSettle = (q) => {
    setSettling((x) => {
      if (q.id in x) { const { [q.id]: _gone, ...others } = x; return others; }
      return { ...x, [q.id]: (q.fixed ? q.amount : q.asked).toFixed(2) };
    });
    setError("");
  };
  const onSplit = (id, v) => setSplits((x) => (x[id] === v ? x : { ...x, [id]: v }));
  const go = async (e) => {
    e.preventDefault();
    const parts = m.bookings.filter((b) => (amounts[b.id] || "").trim()).map((b) => ({ b, pence: toPence(amounts[b.id]) }));
    const bad = parts.find((p) => p.pence === null || p.pence <= 0);
    if (bad) return setError(c.amountError);
    const over = parts.find((p) => p.pence > Math.round(p.b.left * 100));
    if (over) return setError(fill(c.made.tooMuch, { left: formatPrice(over.b.left), ref: over.b.ref }));
    if (settledIds.some((id) => !(toPence(settling[id]) > 0))) return setError(c.amountError);
    if (ownTicked && own.trim().length < 10) return setError(c.ownReasonError);
    if (closePence && why.trim().length < 10) return setError(c.made.closeReasonError);
    if (!adds) return setError(fill(c.made.notAddUp, { amount: formatPrice(m.amount), entered: formatPrice(sum / 100) }));
    try {
      const out = await record.mutateAsync({ stripeRefundId: m.stripeId, parts: parts.map((p) => ({ orderId: p.b.id, amountPence: p.pence })), match: ticked, settle: settledIds.map((id) => ({ refundId: id, amountPence: toPence(settling[id]) })), ...(ownTicked ? { ownReason: own.trim() } : {}), ...(closePence ? { close: { pence: closePence, reason: why.trim() } } : {}) });
      setOpen(false);
      onDone(out.refs.length ? fill(c.made.done, { refs: out.refs.join(", ") }) : fill(c.made.closed, { amount: formatPrice(closePence / 100) }));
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
          <button type="button" className="button -sm -purple-1 text-white" onClick={start}>{c.made.record}</button>
        </div>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title={c.made.title} closeLabel="Close" busy={record.isPending}
        description={fill(c.made.text, { amount: formatPrice(m.amount), payment: m.payment, id: m.stripeId })}>
        <form className="rt-q__form rt-biz__sheetform" noValidate onSubmit={go}>
          {waiting.length > 0 && (
            <fieldset className="rt-field">
              <legend>{c.made.waitingLegend}</legend>
              <small className="rt-field__hint">{c.made.waitingHint}</small>
              {waiting.map((w) => {
                const id = `rt-made-w-${m.stripeId}-${w.id}`;
                return (
                  <label key={w.id} htmlFor={id} className="rt-po__check">
                    <input id={id} type="checkbox" className="rt-fp__check" checked={ticked.includes(w.id)} disabled={w.sending} onChange={() => tick(w.id)} />
                    <span>{fill(w.sending ? c.made.waitingSending : c.made.waitingItem, { ref: w.ref, amount: formatPrice(w.amount) })}</span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {requests.length > 0 && (
            <fieldset className="rt-field">
              <legend>{c.made.requestsLegend}</legend>
              <small className="rt-field__hint">{c.made.requestsHint}</small>
              {requests.map((q) => (
                <SettleRow key={q.id} q={q} stripeId={m.stripeId} on={q.id in settling} amount={settling[q.id] ?? ""} onToggle={() => toggleSettle(q)}
                  onAmount={(v) => { setSettling((x) => ({ ...x, [q.id]: v })); setError(""); }} onSplit={onSplit} />
              ))}
              {ownTicked && (
                <>
                  <label htmlFor={`rt-made-own-${m.stripeId}`}>{c.ownReason}<Req /></label>
                  <small className="rt-field__hint" id={`rt-made-own-${m.stripeId}-h`}>{c.ownHint}</small>
                  <TextArea id={`rt-made-own-${m.stripeId}`} rows={3} maxLength={500} value={own} aria-describedby={`rt-made-own-${m.stripeId}-h`} onChange={(e) => { setOwn(e.target.value); setError(""); }} />
                </>
              )}
            </fieldset>
          )}
          {m.bookings.map((b) => {
            const id = `rt-made-${m.stripeId}-${b.id}`;
            return (
              <div className="rt-field" key={b.id}>
                <label htmlFor={id}>{fill(c.made.partLabel, { ref: b.ref, buyer: b.buyer, course: b.course })}</label>
                <small className="rt-field__hint" id={`${id}-h`}>{fill(c.made.partHint, { left: formatPrice(b.left) })}</small>
                <input id={id} type="text" inputMode="decimal" className="rt-adm-num" value={amounts[b.id] ?? ""} aria-describedby={`${id}-h`} aria-invalid={error ? true : undefined}
                  onChange={(e) => { setAmounts((x) => ({ ...x, [b.id]: e.target.value })); setError(""); }} />
              </div>
            );
          })}
          {/* what none of the bookings can take: closed with why, only once nothing more fits and every refund of ours is ticked */}
          {rest > 0 && (
            <div className="rt-field">
              <p className="rt-acc__note">{fill(c.made.rest, { amount: formatPrice(rest / 100) })}</p>
              {mayClose ? (
                <>
                  <label htmlFor={`rt-made-close-${m.stripeId}`} className="rt-po__check">
                    <input id={`rt-made-close-${m.stripeId}`} type="checkbox" className="rt-fp__check" checked={closing} onChange={(e) => { setClosing(e.target.checked); setError(""); }} />
                    <span>{fill(c.made.closeLabel, { amount: formatPrice(rest / 100) })}</span>
                  </label>
                  <small className="rt-field__hint">{c.made.closeHint}</small>
                  {closing && (
                    <>
                      <label htmlFor={`rt-made-why-${m.stripeId}`}>{c.made.closeReason}<Req /></label>
                      <TextArea id={`rt-made-why-${m.stripeId}`} rows={3} maxLength={500} value={why} onChange={(e) => { setWhy(e.target.value); setError(""); }} />
                    </>
                  )}
                </>
              ) : (
                <small className="rt-field__hint">{c.made.restHint}</small>
              )}
            </div>
          )}
          <p className={`rt-adm-strong${adds ? "" : " rt-adm-muted"}`} role="status" aria-live="polite">{fill(c.made.total, { entered: formatPrice(sum / 100), amount: formatPrice(m.amount) })}</p>
          {error && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{error}</p>}
          <div className="rt-pws-set__actions">
            <button type="submit" className="button -md -purple-1 text-white" disabled={record.isPending || !adds}>{c.made.save}</button>
            <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={() => setOpen(false)} disabled={record.isPending}>Cancel</button>
          </div>
        </form>
      </Sheet>
    </li>
  );
}

// C7: one open refund request in Record, ticked to settle it with the Stripe refund. Its amount is fixed for one the provider accepted
// (RQ4) or a first aid refund (its price); what it gives back (card, wallet) is the server's own rule, asked as the amount changes (P3).
function SettleRow({ q, stripeId, on, amount, onToggle, onAmount, onSplit }) {
  const c = A.refunds;
  const fill = (s, v) => Object.entries(v).reduce((t, [k, x]) => t.replaceAll(`{${k}}`, x), s);
  const typed = /^\d+(\.\d{1,2})?$/.test((amount || "").trim()) ? Math.round(Number(amount.trim()) * 100) : null;
  const ok = on && typed > 0;
  const split = api.admin.refunds.settleSplit.useQuery({ refundId: q.id, amountPence: ok ? typed : 1 }, { enabled: Boolean(ok), retry: false });
  const data = ok ? split.data ?? null : null;
  useEffect(() => { onSplit(q.id, data); }, [q.id, data]); // eslint-disable-line react-hooks/exhaustive-deps -- onSplit only sets state
  const id = `rt-made-s-${stripeId}-${q.id}`;
  return (
    <div>
      <label htmlFor={id} className="rt-po__check">
        <input id={id} type="checkbox" className="rt-fp__check" checked={on} disabled={q.disputed} onChange={onToggle} />
        <span>{q.disputed ? fill(c.made.requestDisputed, { ref: q.ref }) : fill(c.made.requestItem, { ref: q.ref, status: c.made.requestStatus[q.status] ?? q.status, asked: formatPrice(q.asked) })}</span>
      </label>
      {on && (
        <div className="rt-field">
          <label htmlFor={`${id}-a`}>{c.made.settleAmount}</label>
          <small className="rt-field__hint" id={`${id}-h`}>{q.fixed ? fill(c.made.settleFixed, { amount: formatPrice(q.amount), why: q.firstAid ? c.made.settleFirstAid : c.made.settleAccepted }) : fill(c.made.settleHint, { asked: formatPrice(q.asked) })}</small>
          <input id={`${id}-a`} type="text" inputMode="decimal" className="rt-adm-num" value={amount} readOnly={q.fixed} aria-describedby={`${id}-h ${id}-s`} onChange={(e) => onAmount(e.target.value)} />
          <small className="rt-field__hint" id={`${id}-s`} aria-live="polite">
            {data ? fill(data.walletPence ? c.made.splitBoth : c.made.splitCard, { card: formatPrice(data.cardPence / 100), wallet: formatPrice(data.walletPence / 100) }) : split.error ? errorText(split.error) : ""}
          </small>
        </div>
      )}
    </div>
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
  // the search (the user, 29 Dec), as on Refunds: its words never in the address (a link's ?q= is read on open and taken out)
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const searchBox = useRef(null);
  useEffect(() => {
    const words = (getQuery("q") || "").trim().slice(0, 120);
    setQ(words);
    setSearch(words);
    setQuery("q", "");
  }, []);
  useEffect(() => {
    const t = setTimeout(() => {
      // at most the server's 120 characters: a longer paste searches its start instead of an error. Never written to the address:
      // customers' names and emails stay out of browser history, back links and request logs (UK GDPR minimisation)
      setSearch(q.trim().slice(0, 120));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const list = api.admin.disputes.list.useQuery({ status: tab, q: search || undefined }, { placeholderData: (prev) => prev });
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
      <div className="rt-adm-toolbar">
        <Tabs tabs={Object.keys(c.tabs).map((key) => ({ key, label: c.tabs[key], count: list.data?.counts?.[key] }))} value={tab} onChange={setTab} label="Show disputes" />
        <div className="rt-adm-toolbar__end">
          <Search value={q} onChange={setQ} label={c.search} inputRef={searchBox} />
        </div>
      </div>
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
      ) : search ? (
        <Empty kind="none" title={c.none} action={{ label: c.clear, onClick: () => { setQ(""); setSearch(""); searchBox.current?.focus(); } }} />
      ) : (
        <Empty title={c.emptyTabs[tab][0]} text={c.emptyTabs[tab][1]} />
      )}
      <Confirm open={Boolean(losing)} onClose={() => setLosing(null)} danger title={c.lostAsk.title}
        text={losing ? c.lostAsk.text.replace("{amount}", formatPrice(losing.amount)).replace("{ref}", losing.order.ref) : ""} confirmLabel={c.lost}
        onConfirm={() => { const x = losing; setLosing(null); decide(x, "lost"); }} />
    </div>
  );
}
