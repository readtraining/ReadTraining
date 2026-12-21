import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import ProviderOrders from "@/components/providerWorkspace/ProviderOrders";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: the provider's real orders (components/providerWorkspace/ProviderOrders; API provider.orders.list, M4-35).
// The New order page (/provider/orders/new) is still demo, so nothing here links to it. Private, so kept out of search; proxy.js
// sends signed-out visitors to log in.
const p = pw.pages.orders;
export const metadata = pageMetadata({ title: `${p.title} | ${pw.title}`, description: p.lead, path: "/provider/orders", noindex: true });

export default function Page() {
  return (
    <ProviderShell current="orders" need="provider.orders.view" title={p.title}>
      <ProviderOrders />
    </ProviderShell>
  );
}
