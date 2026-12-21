import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import ProviderEnquiries from "@/components/providerWorkspace/ProviderEnquiries";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: its team training enquiries (components/providerWorkspace/ProviderEnquiries; API provider.enquiries, M5-30).
// Real records. Private, so kept out of search; proxy.js sends signed-out visitors to log in.
const p = pw.pages.enquiries;
export const metadata = pageMetadata({ title: `${p.title} | ${pw.title}`, description: p.lead, path: "/provider/enquiries", noindex: true });

export default function Page() {
  return (
    <ProviderShell current="enquiries" title={p.title}>
      <ProviderEnquiries />
    </ProviderShell>
  );
}
