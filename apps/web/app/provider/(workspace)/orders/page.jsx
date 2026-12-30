import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import ProviderOrders from "@/components/providerWorkspace/ProviderOrders";
import { CanLink } from "@/components/providerWorkspace/providerParts";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: the provider's real orders (components/providerWorkspace/ProviderOrders; API provider.orders.list, M4-35).
// New order (M5-39, /provider/orders/new) for the roles that take orders. Private, so kept out of search; proxy.js sends signed-out
// visitors to log in.
const p = pw.pages.orders;
export const metadata = pageMetadata({ title: `${p.title} | ${pw.title}`, description: p.lead, path: "/provider/orders", noindex: true });

export default function Page() {
  return (
    <ProviderShell current="orders" need="provider.orders.view" title={p.title} actions={<CanLink need="provider.orders.create" href="/provider/orders/new" className="button -md -purple-1 text-white">New order</CanLink>}>
      <ProviderOrders />
    </ProviderShell>
  );
}
