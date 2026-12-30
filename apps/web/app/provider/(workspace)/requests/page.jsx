import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import ProviderRefundsDisputes from "@/components/providerWorkspace/ProviderRefundsDisputes";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: refunds and disputes (M5-21): a learner's refund requests (components/providerWorkspace/ProviderRequests; API
// provider.refunds, M5-13/14) and the payment disputes (ProviderDisputes; API provider.disputes, M5-21). Real records, so no demo flag.
// Private, so kept out of search; proxy.js sends signed-out visitors to log in.
const p = pw.pages.requests;
export const metadata = pageMetadata({ title: `${p.title} | ${pw.title}`, description: p.lead, path: "/provider/requests", noindex: true });

export default function Page() {
  // in the Orders group (Phase 5, Q1); either section's role opens it, each section checks its own
  return (
    <ProviderShell current="orders" need={["provider.refunds.view", "provider.finance.view"]} title={p.title}>
      <ProviderRefundsDisputes />
    </ProviderShell>
  );
}
