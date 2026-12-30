import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import ProviderNewOrder from "@/components/providerWorkspace/ProviderNewOrder";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: New order (M5-39, components/providerWorkspace/ProviderNewOrder; copy: data/providerWorkspace.js newOrder; API
// provider.orders.options / quote / create). Only the roles that take orders (provider.orders.create).
// Private, so kept out of search; proxy.js sends signed-out visitors to log in.
const p = pw.pages.newOrder;
export const metadata = pageMetadata({ title: `${p.title} | ${pw.title}`, description: p.lead, path: "/provider/orders/new", noindex: true });

export default function Page() {
  return (
    <ProviderShell current="orders" need="provider.orders.create" title={p.title} back={{ label: "Orders", href: "/provider/orders" }}>
      <ProviderNewOrder />
    </ProviderShell>
  );
}
