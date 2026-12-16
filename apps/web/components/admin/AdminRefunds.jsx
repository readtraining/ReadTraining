"use client";

import React, { useState } from "react";
import { ErrorState } from "@/components/states/States";
import { admin as A } from "@/data/admin";
import { useAdminAccess } from "@/lib/adminContext";
import { formatDate, formatPrice } from "@/lib/format";
import { api } from "@/lib/trpc/react";
import { errorText } from "@/lib/useMe";
import { Said, TableSkeleton, Tabs, formatWhen, Empty, PageLink } from "./adminParts";
import { HowBackNote, RefundDecision, useMoneyRefresh } from "./moneyParts";
import { AdminStatus } from "./AdminStatus";
import { Confirm } from "@/components/providerWorkspace/settingsForm";

// Refunds (Part B, B4; API admin.refunds): every refund asked for, the ones to decide first. Each shows the order, who asked and
// why; Approve and Decline appear only where this admin may decide (not their own request, within their limit), and say why
// not otherwise. Approving records the refund in the ledger and moves no money: each request still to decide says how our team pays
// it back (HowBackNote).
export function AdminRefunds() {
  const [tab, setTab] = useState("requested");
  const [said, setSaid] = useState("");
  const list = api.admin.refunds.list.useQuery({ status: tab });
  const c = A.refunds;
  const limit = list.data?.limitPence;
  return (
    <div className="rt-acc__stack">
      <Said text={said} />
      <div className="rt-adm-toolbar">
        <Tabs tabs={Object.keys(c.tabs).map((key) => ({ key, label: c.tabs[key], count: list.data?.counts?.[key] }))} value={tab} onChange={setTab} label="Show refunds" />
      </div>
      <p className="rt-acc__notice" role="status">{A.recordOnly}{list.data && ` ${limit === null ? c.noLimit : c.yourLimit.replace("{limit}", formatPrice((limit ?? 0) / 100))}`}</p>
      {list.error ? (
        <ErrorState onRetry={() => list.refetch()} />
      ) : list.isLoading ? (
        <TableSkeleton rows={4} />
      ) : list.data.refunds.length ? (
        <ul className="rt-adm-items">
          {list.data.refunds.map((r) => (
            <li key={r.id} className="rt-acc__card rt-adm-item">
              <div className="rt-adm-item__body">
                <div className="rt-adm-item__top">
                  <AdminStatus kind="refund" status={r.status}>{c.statuses[r.status]}</AdminStatus>
                  <span className="rt-adm-item__when">{c.by.replace("{name}", r.requestedBy || "an admin")} · {formatWhen(Date.parse(r.at))}</span>
                </div>
                <p className="rt-adm-strong rt-adm-review__title">{formatPrice(r.amount)} <span className="rt-adm-muted">of {formatPrice(r.order.paid)}</span></p>
                <p className="rt-acc__note"><PageLink href={`/admin/orders/${r.order.ref}`} className="rt-adm-strong">{r.order.ref}</PageLink> · {r.order.buyer} · {r.order.course} · {r.provider}</p>
                <p className="rt-adm-item__reason">{r.reason}</p>
                <HowBackNote back={r.back} kind="approve" />
                {r.decidedBy && <p className="rt-acc__note">{c.decidedBy.replace("{status}", c.statuses[r.status]).replace("{name}", r.decidedBy)}{r.decisionNote ? `: ${r.decisionNote}` : ""}</p>}
              </div>
              <div className="rt-adm-item__actions"><RefundDecision refund={r} limitPence={limit} onDone={setSaid} /></div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={c.emptyTabs[tab][0]} text={c.emptyTabs[tab][1]} />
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
                <p className="rt-adm-strong rt-adm-review__title">{formatPrice(x.amount)}</p>
                <p className="rt-acc__note"><PageLink href={`/admin/orders/${x.order.ref}`} className="rt-adm-strong">{x.order.ref}</PageLink> · {x.order.buyer} · {x.order.course} · {x.provider}</p>
                <p className="rt-adm-item__reason">{x.reason}</p>
                {x.status === "lost" && <p className="rt-acc__note">{c.lostNote}</p>}
                {x.status === "open" && x.stripe && <p className="rt-acc__note">{c.stripeNote}</p>}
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
