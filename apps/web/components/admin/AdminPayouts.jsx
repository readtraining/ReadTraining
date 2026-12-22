"use client";

import React, { useRef, useState } from "react";
import Sheet from "@/components/testPrep/runner/Sheet";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { Choice } from "@/components/providerWorkspace/providerParts";
import { ErrorState } from "@/components/states/States";
import { admin as A } from "@/data/admin";
import { useAdminAccess } from "@/lib/adminContext";
import { focusFirstError } from "@/lib/focusFirstError";
import { formatDate, formatPrice } from "@/lib/format";
import { api } from "@/lib/trpc/react";
import { errorsFrom, errorText } from "@/lib/useMe";
import { HeaderAction, Said, Stats, TableSkeleton, Tabs, formatWhen, useSort, SortTh, Pager, usePaging, Empty, PageLink, Req } from "./adminParts";
import { describedBy, field } from "./contentParts";
import { LedgerTable } from "./AdminOrder";
import { toPence, useMoneyRefresh } from "./moneyParts";
import DateField from "./DateField";
import TextArea from "@/components/forms/TextArea";

const P = A.payouts;
const L = A.ledger;
const OWED_SORT = { provider: (r) => r.name, transfer: (r) => r.transfer.payable, recorded: (r) => r.recorded.payable, held: (r) => r.transfer.held + r.recorded.held, later: (r) => r.transfer.later + r.recorded.later };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });

// Payouts (Part B, B4; M4-47; API admin.payouts): what each provider has earned up to a day and not been paid (delivered bookings,
// by kind: online ones by Stripe transfer, staff ones recorded; held back for an open refund request or dispute; not delivered yet),
// and its payout account; "Create payouts" for that day, then each payout's life: a Full admin approves (the approve-payouts switch; never its maker, except the super admin), it can
// be held with a reason and released, and it is sent with Stripe (a transfer payout) or marked as sent once paid by bank transfer
// (a recorded one); either writes the ledger's payout entry.
export function AdminPayouts() {
  const me = useAdminAccess();
  const perms = me?.permissions ?? [];
  // the month's payout (plan M10, the client's rule): a run pays courses delivered up to the end of last month; only a Full admin
  // may choose another day, with the reason (API admin.payouts.schedule / run)
  const schedule = api.admin.payouts.schedule.useQuery();
  const [picked, setPicked] = useState(null);
  const [reason, setReason] = useState("");
  const day = picked ?? schedule.data?.periodEnd ?? today();
  const other = Boolean(schedule.data && day !== schedule.data.periodEnd);
  const [tab, setTab] = useState("draft");
  const [said, setSaid] = useState("");
  const [holding, setHolding] = useState(null);
  const [viewing, setViewing] = useState(null);
  const sorter = useSort();
  const owed = api.admin.payouts.preview.useQuery({ periodEnd: day }, { enabled: Boolean(schedule.data) });
  const list = api.admin.payouts.list.useQuery({ status: tab });
  const run = api.admin.payouts.run.useMutation();
  const approve = api.admin.payouts.approve.useMutation();
  const release = api.admin.payouts.release.useMutation();
  const sent = api.admin.payouts.markSent.useMutation();
  const send = api.admin.payouts.send.useMutation();
  const refresh = useMoneyRefresh();
  // `message`: the words after it worked, or a function of fn's answer (the run says how many payouts it really made)
  const act = async (fn, message) => {
    try {
      const r = await fn();
      await refresh();
      setSaid(typeof message === "function" ? message(r) : message);
    } catch (err) {
      setSaid(errorText(err));
    }
  };
  const c = P.columns;
  // a run never pays a provider our team didn't approve (rejected), so its money isn't in the button's total
  const payableRows = (owed.data ?? []).filter((r) => r.payable > 0 && r.status !== "rejected");
  // Owed now: providers with something in one of its columns (payable, carried, held back, not delivered yet); one whose ledger is
  // all paid out, or whose money sits in payouts not sent yet (listed below, no column here), shows no row of dashes (QA F3)
  const owedRows = (owed.data ?? []).filter((r) => r.payable || [r.transfer, r.recorded].some((k) => k.payable || k.carried || k.held || k.later));
  const payable = payableRows.reduce((s, r) => s + r.payable, 0);

  return (
    <div className="rt-acc__stack">
      <Said text={said} />
      <p className="rt-acc__notice" role="status">{A.payoutsMoney}</p>

      <section className="rt-acc__card rt-biz__tablecard" aria-labelledby="rt-po-owed-h">
        <div className="rt-acc__cardhead">
          <h2 className="rt-acc__h2" id="rt-po-owed-h">{P.owed}</h2>
          <div className="rt-adm-toolbar__end">
            <div className="rt-adm-labelled">
              <label htmlFor="rt-po-day">{P.upTo}</label>
              {schedule.data?.canChange
                ? <DateField id="rt-po-day" compact max={today()} value={day} onChange={(v) => v && setPicked(v)} />
                : <span id="rt-po-day" className="rt-adm-strong">{formatDate(day)}</span>}
            </div>
            {perms.includes("payouts") && <button type="button" className="button -md -purple-1 text-white" disabled={run.isPending || !payable || (other && reason.trim().length < 3)} title={owed.data && !payable ? P.nothingPayable : undefined} onClick={() => act(async () => { const r = await run.mutateAsync({ periodEnd: day, reason: other ? reason.trim() : undefined }); if (!r.created) throw new Error(P.runNone); setTab("draft"); return r; }, (r) => (r.created === 1 ? P.runDoneOne : P.runDone.replace("{n}", r.created)))}>{P.run}{payable ? ` (${formatPrice(payable)})` : ""}</button>}
          </div>
        </div>
        {/* the columns say what is owed and why some waits; the card's only line is why Create payouts is off (also its tooltip) */}
        {schedule.data && (
          <p className="rt-acc__note rt-adm-cardnote">
            {P.schedule.replace("{next}", formatDate(schedule.data.nextPayoutDay)).replace("{upTo}", formatDate(schedule.data.periodEnd))}
            {!schedule.data.holidaysKnown && ` ${P.noHolidays}`}
          </p>
        )}
        {other && perms.includes("payouts") && (
          <div className="rt-field rt-adm-reason">
            <label htmlFor="rt-po-reason">{P.otherDay}<Req /></label>
            <input id="rt-po-reason" type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby="rt-po-reason-h" />
            <p className="rt-q__hint" id="rt-po-reason-h">{P.otherDayHint}</p>
          </div>
        )}
        {perms.includes("payouts") && owed.data && !payable && <p className="rt-acc__note rt-adm-cardnote">{P.nothingPayable}</p>}
        {owed.error ? <ErrorState inCard onRetry={() => owed.refetch()} /> : owed.isLoading ? <TableSkeleton rows={3} /> : owedRows.length ? (
          <div className="rt-adm-scroll">{/* Owed now: scrolls sideways inside its card when wider than it (QA UI-30) */}
          <table className="rt-biz__table rt-adm-table">
            <thead><tr><SortTh label={c.provider} col="provider" sorter={sorter} /><SortTh label={c.transfer} col="transfer" sorter={sorter} numeric right /><SortTh label={c.recorded} col="recorded" sorter={sorter} numeric right /><SortTh label={c.held} col="held" sorter={sorter} numeric right /><SortTh label={c.later} col="later" sorter={sorter} numeric right /><th scope="col">{c.account}</th></tr></thead>
            <tbody>
              {sorter.apply(owedRows, OWED_SORT).map((r) => {
                const held = r.transfer.held + r.recorded.held;
                const later = r.transfer.later + r.recorded.later;
                const carried = r.transfer.carried + r.recorded.carried;
                return (
                  <tr key={r.providerId}>
                    <td data-label={c.provider}><PageLink href={`/admin/providers/${r.slug}`} className="rt-adm-strong">{r.name}</PageLink>{r.status !== "active" && <small>{A.providers.statuses[r.status]}</small>}{carried < 0 && <small>{P.carried.replace("{n}", formatPrice(carried))}</small>}</td>
                    <td data-label={c.transfer} className="rt-adm-num-cell">{r.transfer.payable ? <strong>{formatPrice(r.transfer.payable)}</strong> : "–"}</td>
                    <td data-label={c.recorded} className="rt-adm-num-cell">{r.recorded.payable ? <strong>{formatPrice(r.recorded.payable)}</strong> : "–"}</td>
                    <td data-label={c.held} className="rt-adm-num-cell">{held ? formatPrice(held) : "–"}</td>
                    <td data-label={c.later} className="rt-adm-num-cell">{later ? formatPrice(later) : "–"}</td>
                    <td data-label={c.account}>{P.account[r.account]}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        ) : <Empty inCard title="Nothing owed yet" text={P.noOwed} />}
      </section>

      <h2 className="rt-acc__h2 rt-adm-sectionh">{P.runs}</h2>
      <Tabs tabs={Object.keys(P.tabs).map((key) => ({ key, label: P.tabs[key], count: list.data?.counts?.[key] }))} value={tab} onChange={setTab} label="Show payouts" />
      {list.error ? <ErrorState onRetry={() => list.refetch()} /> : list.isLoading ? <TableSkeleton rows={3} /> : list.data.payouts.length ? (
        <ul className="rt-adm-items">
          {list.data.payouts.map((w) => (
            <li key={w.id} className="rt-acc__card rt-adm-item">
              <div className="rt-adm-item__body">
                <div className="rt-adm-item__top">
                  <span className="rt-adm-item__when">{w.ref} · {P.kinds[w.kind]} · {c.period} {formatDate(w.periodEnd)}</span>
                </div>
                <p className="rt-adm-strong rt-adm-review__title">{formatPrice(w.amount)} <span className="rt-adm-muted">to {w.provider}</span></p>
                <p className="rt-acc__note">
                  {/* a run the daily job drafted (M5-26) says so, never "an admin" */}
                  {w.scheduled ? P.scheduled : `Created by ${w.createdBy || "an admin"}`} {formatWhen(Date.parse(w.at))}
                  {w.approvedBy && ` · approved by ${w.approvedBy}`}
                  {w.sentBy && ` · ${w.kind === "transfer" ? "sent" : "marked as sent"} by ${w.sentBy} ${formatWhen(Date.parse(w.sentAt))}`}
                  {w.transferId && ` · ${P.transferId.replace("{id}", w.transferId)}`}
                  {w.heldBack > 0 && ` · ${formatPrice(w.heldBack)} held back`}
                </p>
                {w.holdReason && <p className="rt-adm-item__block"><strong>Held:</strong> {w.holdReason}</p>}
                {w.ready && <p className="rt-acc__notice -ok rt-adm-mt" role="status">{P.ready}</p>}
                <button type="button" className="fb-textlink" onClick={() => setViewing(w)}>{P.coversLink}<i className="icon-arrow-right text-12" aria-hidden="true"></i></button>
              </div>
              <div className="rt-adm-item__actions">
                {/* Approve only where the server says this admin may (packages/permissions: the approve-payouts switch, not their own
                    unless super admin); otherwise who approves it */}
                {w.status === "draft" && (w.canApprove
                  ? <button type="button" className="button -sm -purple-1 text-white" onClick={() => act(() => approve.mutateAsync({ id: w.id }), P.approved)} disabled={approve.isPending}>{P.approve}</button>
                  : <p className="rt-adm-item__hint">{perms.includes("payouts.approve") && w.mine ? P.yours : P.waitsFull}</p>)}
                {w.status === "approved" && perms.includes("payouts") && (w.kind === "transfer"
                  ? <button type="button" className="button -sm -purple-1 text-white" onClick={() => act(() => send.mutateAsync({ id: w.id }), P.sentStripe)} disabled={send.isPending} aria-busy={send.isPending || undefined}>{P.send}</button>
                  : <button type="button" className="button -sm -purple-1 text-white" onClick={() => act(() => sent.mutateAsync({ id: w.id }), P.sent)} disabled={sent.isPending}>{P.markSent}</button>)}
                {(w.status === "draft" || w.status === "approved") && perms.includes("payouts") && <button type="button" className="rt-cd__link rt-adm-danger" onClick={() => setHolding(w)}>{P.hold}</button>}
                {w.status === "held" && perms.includes("payouts") && <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => act(() => release.mutateAsync({ id: w.id }), P.released)} disabled={release.isPending}>{P.release}</button>}
                {w.status === "approved" && <p className="rt-adm-item__hint">{w.kind === "transfer" ? P.sendNote : P.sentNote}</p>}
              </div>
            </li>
          ))}
        </ul>
      ) : <Empty title={P.emptyTabs[tab][0]} text={tab === "draft" && !perms.includes("payouts") ? P.draftNoRun : P.emptyTabs[tab][1]} />}

      <Sheet open={Boolean(holding)} onClose={() => setHolding(null)} title={P.holdTitle} closeLabel="Close">
        {holding && <HoldForm payout={holding} onDone={(m) => { setHolding(null); setSaid(m); }} />}
      </Sheet>
      <Sheet open={Boolean(viewing)} onClose={() => setViewing(null)} title={viewing ? `${viewing.ref}: ${P.covers.toLowerCase()}` : ""} closeLabel="Close" className="rt-adm-widesheet">
        {viewing && <Covered id={viewing.id} />}
      </Sheet>
    </div>
  );
}

function HoldForm({ payout, onDone }) {
  const hold = api.admin.payouts.hold.useMutation();
  const refresh = useMoneyRefresh();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const ref = useRef(null);
  const submit = async (e) => {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setError("Enter why the payout is held.");
      return focusFirstError(ref.current);
    }
    try {
      await hold.mutateAsync({ id: payout.id, reason: reason.trim() });
      await refresh();
      onDone(P.held);
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={submit}>
      <p className="rt-adm-strong">{payout.ref} · {formatPrice(payout.amount)} to {payout.provider}</p>
      {field("rt-po-reason", <>{P.holdReason}<Req /></>, null, error, <TextArea id="rt-po-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={describedBy("rt-po-reason", null, error)} />)}
      <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={hold.isPending}>{P.hold}</button>
    </form>
  );
}

function Covered({ id }) {
  const q = api.admin.payouts.get.useQuery({ id });
  if (q.isLoading) return <TableSkeleton rows={3} />;
  if (q.error) return <ErrorState inCard onRetry={() => q.refetch()} />;
  // the pop-up sits outside the admin's page, so its table takes the admin's table look (money columns on the right, the type as a
  // pill) from this scope, as on Transactions (QA UI-29)
  return <div className="rt-adm--platform rt-biz__tablecard"><LedgerTable entries={q.data.entries.map((e) => ({ ...e, orderRef: e.ref }))} showOrder /></div>;
}

// Transactions (API admin.ledger): the whole ledger in numbered pages, newest or oldest first, by provider and type, with totals; "Adjust a balance" (the
// "adjustments" switch) adds an adjustment or a commission charge with a note.
export function AdminTransactions() {
  const me = useAdminAccess();
  const canAdjust = me?.permissions?.includes("adjustments");
  const [type, setType] = useState("all");
  const [providerId, setProviderId] = useState("");
  const [adjusting, setAdjusting] = useState(false);
  const [said, setSaid] = useState("");
  const paging = usePaging({ key: "when", dir: -1 });
  const providers = api.admin.providers.list.useQuery({ limit: 100, sort: "name", dir: "asc" });
  const { sort, ...pageInput } = paging.input; // the ledger sorts by date only
  const list = api.admin.ledger.list.useQuery({ type: type === "all" ? undefined : type, providerId: providerId || undefined, ...pageInput }, { enabled: paging.ready, placeholderData: (prev) => prev });
  const entries = list.data?.entries ?? [];
  const totals = list.data?.totals;
  const pickType = (t) => {
    setType(t);
    paging.restart();
  };
  const pickProvider = (id) => {
    setProviderId(id);
    paging.restart();
  };
  const options = [{ value: "", label: L.allProviders }, ...(providers.data?.providers ?? []).map((p) => ({ value: p.id, label: p.name }))];
  return (
    <div className="rt-acc__stack">
      <Said text={said} />
      <div className="rt-adm-toolbar">
        <Tabs tabs={[{ key: "all", label: L.all, count: list.data?.counts?.all }, ...Object.keys(L.types).map((key) => ({ key, label: L.types[key], count: list.data?.counts?.[key] }))]} value={type} onChange={pickType} label="Show transactions of this type" />
        {/* the filter starts the row under the pills; Adjust a balance is the page's action, top right */}
        <div className="rt-adm-toolbar__end -start">
          <div className="rt-adm-select rt-adm-select--wide"><FieldSelect id="rt-lg-provider" label={L.provider} value={providerId} onChange={pickProvider} options={options} compact /></div>
        </div>
        {canAdjust && <HeaderAction><button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={() => setAdjusting(true)}>{L.adjust}</button></HeaderAction>}
      </div>
      {totals && (
        <Stats
          label={L.totals}
          items={[
            { icon: "nav:orders", value: formatPrice(totals.gross), label: L.columns.gross },
            ...(totals.discount ? [{ icon: "nav:coupons", value: formatPrice(totals.discount), label: L.columns.discount }] : []),
            { icon: "nav:ledger", value: formatPrice(totals.fee), label: L.columns.fee },
            { icon: "nav:settings", value: formatPrice(totals.commission), label: L.columns.commission },
            { icon: "nav:providers", value: formatPrice(totals.provider), label: L.columns.share },
          ]}
        />
      )}
      {list.error ? <ErrorState onRetry={() => list.refetch()} /> : list.isPending ? <TableSkeleton /> : entries.length ? (
        <>
          <div className="rt-acc__card rt-biz__tablecard" aria-busy={list.isFetching}><LedgerTable entries={entries} showOrder sorter={paging.sorter} /><Pager paging={paging} total={list.data.total} label="transactions" /></div>
        </>
      ) : type !== "all" || providerId ? (
        // nothing for the type or provider chosen: say so, with the way back (QA: it said "No transactions yet" whatever was filtered)
        <Empty kind="none" title={L.none} action={{ label: L.clear, onClick: () => { pickType("all"); pickProvider(""); } }} />
      ) : <Empty icon="ledger" title={L.empty} text="Every payment, refund, fee and payout is recorded here." />}

      <Sheet open={adjusting} onClose={() => setAdjusting(false)} title={L.adjustTitle} closeLabel="Close">
        {adjusting && <AdjustForm providers={options.slice(1)} onDone={(m) => { setAdjusting(false); setSaid(m); }} />}
      </Sheet>
    </div>
  );
}

function AdjustForm({ providers, onDone }) {
  const adjust = api.admin.ledger.adjust.useMutation();
  const refresh = useMoneyRefresh();
  const [v, setV] = useState({ providerId: "", type: "adjust", amount: "", note: "" });
  const [errors, setErrors] = useState({});
  const ref = useRef(null);
  const submit = async (e) => {
    e.preventDefault();
    const found = {};
    const minus = v.amount.trim().startsWith("-");
    const pence = toPence(v.amount.trim().replace(/^-/, ""));
    if (!v.providerId) found.providerId = "Choose a provider.";
    if (!pence) found.amountPence = "Enter an amount in pounds and pence, like 15 or -12.50.";
    else if (minus && v.type === "charge") found.amountPence = "A charge is taken off the balance: enter it without a minus sign.";
    if (v.note.trim().length < 3) found.note = "Enter what this is for.";
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(ref.current);
    try {
      await adjust.mutateAsync({ providerId: v.providerId, type: v.type, amountPence: minus ? -pence : pence, note: v.note.trim() });
      await refresh();
      onDone(L.adjusted);
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setErrors({ ...fields, form: general });
      focusFirstError(ref.current);
    }
  };
  return (
    <form className="rt-q__form rt-biz__sheetform" ref={ref} noValidate onSubmit={submit}>
      {field("rt-adj-provider", <>{L.provider}<Req /></>, null, errors.providerId, <FieldSelect id="rt-adj-provider" label={L.provider} value={v.providerId} onChange={(id) => setV((x) => ({ ...x, providerId: id }))} options={providers} invalid={Boolean(errors.providerId)} describedBy={describedBy("rt-adj-provider", null, errors.providerId)} />)}
      <Choice name="rt-adj-type" legend={L.adjustType} value={v.type} onChange={(t) => setV((x) => ({ ...x, type: t }))} options={Object.keys(L.adjustTypes).map((k) => ({ value: k, label: L.adjustTypes[k] }))} />
      {field("rt-adj-amount", <>{L.adjustAmount}<Req /></>, L.adjustAmountHint, errors.amountPence, <input id="rt-adj-amount" type="text" inputMode="decimal" className="rt-adm-num" value={v.amount} onChange={(e) => setV((x) => ({ ...x, amount: e.target.value }))} aria-invalid={errors.amountPence ? true : undefined} aria-describedby={describedBy("rt-adj-amount", L.adjustAmountHint, errors.amountPence)} />)}
      {field("rt-adj-note", <>{L.adjustNote}<Req /></>, L.adjustNoteHint, errors.note, <TextArea id="rt-adj-note" rows={3} maxLength={500} value={v.note} onChange={(e) => setV((x) => ({ ...x, note: e.target.value }))} aria-invalid={errors.note ? true : undefined} aria-describedby={describedBy("rt-adj-note", L.adjustNoteHint, errors.note)} />)}
      {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
      <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={adjust.isPending}>{L.adjust}</button>
    </form>
  );
}
