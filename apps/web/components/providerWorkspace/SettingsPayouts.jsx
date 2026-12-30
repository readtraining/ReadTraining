"use client";

import React, { useEffect, useRef, useState } from "react";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { useProviderAccess } from "@/lib/providerAccess";
import { errorText } from "@/lib/useMe";
import { awaitingApproval } from "@readtraining/permissions";
import { ErrorState } from "@/components/states/States";
import { Loading } from "./providerParts";

const copy = pw.payouts.tab;
const TONE = { none: "", incomplete: " -warning", checking: "", restricted: " -critical", enabled: " -success" };

// The payout account's state for the dashboard banner and the checklist: "none", "incomplete", "checking", "restricted" or "enabled"; null while
// unknown (loading, or a role that doesn't see payouts)
export function usePayoutState() {
  const { organisationId, can, status } = useProviderAccess();
  const sees = can("provider.finance.view") || can("provider.payoutAccount.manage");
  const q = api.provider.payouts.status.useQuery({ organisationId }, { enabled: Boolean(organisationId) && sees && status === "active", retry: false, staleTime: 60_000 });
  return q.data?.state ?? null;
}

// Settings › Payouts (M4-46; API provider.payouts): where the payout account stands, read from Stripe, and for the owner the one
// button for the next step: set up, continue or update with Stripe (its own onboarding opens in this tab and comes back here), or
// open Stripe's dashboard once it's ready. Back from Stripe (?back=1) the state is read again; an expired onboarding link
// (?refresh=1) opens a fresh one straight away. Bank details are never typed on our pages.
export function PayoutsTab() {
  const { organisationId, status } = useProviderAccess();
  const utils = api.useUtils();
  const q = api.provider.payouts.status.useQuery({ organisationId }, { enabled: Boolean(organisationId), retry: false });
  const connect = api.provider.payouts.connect.useMutation();
  const dashboard = api.provider.payouts.dashboard.useMutation();
  const [error, setError] = useState("");
  const [back, setBack] = useState(false);
  const refreshed = useRef(false);
  // one key per visit: pressing the button twice makes one Stripe account (the API's idempotency key)
  const [key] = useState(() => crypto.randomUUID());
  const go = () => {
    setError("");
    connect.mutate({ organisationId, key }, { onSuccess: (r) => window.location.assign(r.url), onError: (e) => setError(errorText(e)) });
  };
  const openDashboard = () => {
    setError("");
    dashboard.mutate({ organisationId }, { onSuccess: (r) => window.open(r.url, "_blank", "noopener"), onError: (e) => setError(errorText(e)) });
  };
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("back") === "1") {
      setBack(true);
      utils.provider.payouts.status.invalidate();
    }
    // Stripe sends the owner here when its onboarding link has run out: open a fresh one (once)
    if (sp.get("refresh") === "1" && q.data?.canManage && !refreshed.current) {
      refreshed.current = true;
      go();
    }
  }, [q.data?.canManage]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <Loading rows={1} />;
  if (q.error) return <ErrorState onRetry={() => q.refetch()} />;
  const { state, canManage, due, live } = q.data;
  const s = copy.states[state];
  const busy = connect.isPending || dashboard.isPending;
  const waiting = awaitingApproval(status);

  return (
    <div className="rt-acc__stack">
      <p className="rt-acc__note">{copy.intro}</p>
      <div className={`rt-pws-status${TONE[state]}`} role="status">
        <div className="rt-pws-status__body">
          <p className="rt-pws-status__title">{back && <span>{copy.back} </span>}{s.title}</p>
          <p className="rt-acc__note">{s.text}{due > 0 && state !== "enabled" ? ` ${copy.due(due)}` : ""}</p>
          {!live && state !== "none" && <p className="rt-acc__note">{copy.offline}</p>}
        </div>
      </div>
      {error && <p className="rt-acc__notice -critical" role="alert">{error}</p>}
      {canManage && !waiting && (
        <div className="rt-pws-set__actions">
          {state === "enabled"
            ? <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={openDashboard} disabled={busy} aria-busy={dashboard.isPending || undefined}>{dashboard.isPending ? copy.opening : s.action}</button>
            : <button type="button" className="button -md -purple-1 text-white" onClick={go} disabled={busy} aria-busy={connect.isPending || undefined}>{connect.isPending ? copy.opening : s.action}</button>}
        </div>
      )}
      {canManage && waiting && <p className="rt-acc__note">{copy.notApproved}</p>}
      {!canManage && state !== "enabled" && <p className="rt-acc__note">{copy.ownerOnly}</p>}
    </div>
  );
}
