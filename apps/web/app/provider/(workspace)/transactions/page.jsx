import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import ProviderTransactions from "@/components/providerWorkspace/ProviderTransactions";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: All transactions (M5-23; components/providerWorkspace/ProviderTransactions; API provider.money.transactions), in
// the Orders group of the menu, for the finance roles only. Private, so kept out of search; proxy.js sends signed-out visitors to log in.
const p = pw.pages.transactions;
export const metadata = pageMetadata({ title: `${p.title} | ${pw.title}`, description: p.lead, path: "/provider/transactions", noindex: true });

export default function Page() {
  return (
    <ProviderShell current="orders" need="provider.finance.view" title={p.title}>
      <ProviderTransactions />
    </ProviderShell>
  );
}
