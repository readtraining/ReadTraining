import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import ProviderPayouts from "@/components/providerWorkspace/ProviderPayouts";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: Payouts (M5-24; components/providerWorkspace/ProviderPayouts; API provider.money.payouts), in the Orders group,
// for the finance roles. The payout account itself stays in Settings › Payouts. Private, so kept out of search.
const p = pw.pages.payouts;
export const metadata = pageMetadata({ title: `${p.title} | ${pw.title}`, description: p.lead, path: "/provider/payouts", noindex: true });

export default function Page() {
  return (
    <ProviderShell current="orders" need="provider.finance.view" title={p.title}>
      <ProviderPayouts />
    </ProviderShell>
  );
}
