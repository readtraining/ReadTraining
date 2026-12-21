"use client";

import React, { useEffect, useState } from "react";
import { pw } from "@/data/providerWorkspace";
import { useProviderAccess } from "@/lib/providerAccess";
import { Tabs, getQuery, setQuery } from "./providerParts";
import ProviderDisputes from "./ProviderDisputes";
import ProviderRequests from "./ProviderRequests";

// Refunds and disputes (M5-21, decided 21 Dec): one page, two sections, each by its own permission: the learners' refund requests
// (`provider.refunds.view`: owner, admin, support, accounts, assistant) and the payment disputes (`provider.finance.view`: owner,
// admin, accounts, assistant). The page opens for either (ProviderShell PAGE_NEEDS); `?view=disputes` opens the second.
const copy = pw.disputes;

export default function ProviderRefundsDisputes() {
  const access = useProviderAccess();
  const sections = [
    access.can("provider.refunds.view") && { key: "requests", label: copy.sections.requests },
    access.can("provider.finance.view") && { key: "disputes", label: copy.sections.disputes },
  ].filter(Boolean);
  const [view, setView] = useState(null);
  useEffect(() => setView(getQuery("view") === "disputes" ? "disputes" : "requests"), []);
  const current = sections.find((s) => s.key === view)?.key ?? sections[0]?.key;
  const pick = (k) => {
    setView(k);
    // each section keeps its own filters in the address; switching starts the other afresh
    for (const q of ["view", "tab", "status", "page", "ref"]) setQuery(q, "");
    if (k === "disputes") setQuery("view", "disputes");
  };
  if (!view || !current) return null;
  return (
    <div className="rt-acc__stack">
      {sections.length > 1 && <Tabs sections tabs={sections} value={current} onChange={pick} label={copy.sectionsLabel} />}
      {current === "disputes" ? <ProviderDisputes key="disputes" /> : <ProviderRequests key="requests" />}
    </div>
  );
}
