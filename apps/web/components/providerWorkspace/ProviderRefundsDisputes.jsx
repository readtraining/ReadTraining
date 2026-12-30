"use client";

import React, { useEffect, useState } from "react";
import { pw } from "@/data/providerWorkspace";
import { useProviderAccess } from "@/lib/providerAccess";
import { Tabs, getQuery, setQuery } from "./providerParts";
import ProviderAllRefunds from "./ProviderAllRefunds";
import ProviderDisputes from "./ProviderDisputes";
import ProviderRequests from "./ProviderRequests";

// Refunds and disputes (M5-21, decided 21 Dec): one page, three sections, each by its own permission: the learners' refund requests
// (`provider.refunds.view`: owner, admin, support, accounts, assistant) and the payment disputes (`provider.finance.view`: owner,
// admin, accounts, assistant), and all refunds (M5-22, finance too). The page opens for either role (ProviderShell PAGE_NEEDS); `?view=`
// disputes or refunds opens those.
const copy = pw.disputes;

export default function ProviderRefundsDisputes() {
  const access = useProviderAccess();
  const sections = [
    access.can("provider.refunds.view") && { key: "requests", label: copy.sections.requests },
    access.can("provider.finance.view") && { key: "disputes", label: copy.sections.disputes },
    // every refund, cancellation and lost dispute, from the ledger (M5-22)
    access.can("provider.finance.view") && { key: "refunds", label: copy.sections.refunds },
  ].filter(Boolean);
  const [view, setView] = useState(null);
  useEffect(() => setView(["disputes", "refunds"].includes(getQuery("view")) ? getQuery("view") : "requests"), []);
  const current = sections.find((s) => s.key === view)?.key ?? sections[0]?.key;
  const pick = (k) => {
    setView(k);
    // each section keeps its own filters in the address; switching starts the other afresh
    for (const q of ["view", "tab", "status", "page", "ref", "kind", "from", "to"]) setQuery(q, "");
    if (k !== "requests") setQuery("view", k);
  };
  if (!view || !current) return null;
  return (
    <div className="rt-acc__stack">
      {sections.length > 1 && <Tabs sections tabs={sections} value={current} onChange={pick} label={copy.sectionsLabel} />}
      {current === "disputes" ? <ProviderDisputes key="disputes" /> : current === "refunds" ? <ProviderAllRefunds key="refunds" /> : <ProviderRequests key="requests" />}
    </div>
  );
}
