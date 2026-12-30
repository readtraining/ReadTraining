import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import ProviderOrder from "@/components/providerWorkspace/ProviderOrder";
import ProviderSampleOrder from "@/components/providerWorkspace/ProviderSampleOrder";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: one order. A real order (RT-2026-123456, or an older or test order's own number) opens through the API
// (components/providerWorkspace/ProviderOrder; provider.orders.get, M4-35); a demo record's number (NF-24811: the New order page,
// sample cohorts and requests still make and link them) opens the sample page, as before with its Demo tag. Private, so kept out
// of search.
const p = pw.pages.order;
const SAMPLE = /^NF-\d+$/;
export async function generateMetadata(props) {
  const { ref } = await props.params;
  return pageMetadata({ title: `${p.title} | ${pw.title}`, description: pw.pages.orders.lead, path: `/provider/orders/${ref}`, noindex: true });
}

export default async function Page(props) {
  const { ref } = await props.params;
  const real = !SAMPLE.test(ref);
  return (
    <ProviderShell demo={real ? false : pw.demo.orders} current="orders" need="provider.orders.view" title={p.title} back={{ label: "Orders", href: "/provider/orders" }}>
      {real ? <ProviderOrder reference={decodeURIComponent(ref)} /> : <ProviderSampleOrder reference={ref} />}
    </ProviderShell>
  );
}
