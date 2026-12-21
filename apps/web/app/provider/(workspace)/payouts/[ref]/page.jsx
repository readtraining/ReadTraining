import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import ProviderPayout from "@/components/providerWorkspace/ProviderPayout";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: one sent payout and the bookings inside it (M5-24; API provider.money.payout). Private, so kept out of search.
const p = pw.pages.payouts;
export async function generateMetadata(props) {
  const { ref } = await props.params;
  return pageMetadata({ title: `${decodeURIComponent(ref)} | ${pw.title}`, description: p.lead, path: `/provider/payouts/${ref}`, noindex: true });
}

export default async function Page(props) {
  const { ref } = await props.params;
  const payoutRef = decodeURIComponent(ref);
  return (
    <ProviderShell current="orders" need="provider.finance.view" title={payoutRef} back={{ label: p.title, href: "/provider/payouts" }}>
      <ProviderPayout payoutRef={payoutRef} />
    </ProviderShell>
  );
}
