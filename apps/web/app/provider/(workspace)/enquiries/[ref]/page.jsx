import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import { ProviderEnquiry } from "@/components/providerWorkspace/ProviderEnquiries";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: one enquiry (API provider.enquiries.get): another provider's, or Read Training's, is not found.
export async function generateMetadata(props) {
  const { ref } = await props.params;
  return pageMetadata({ title: `Enquiry | ${pw.title}`, description: pw.pages.enquiries.lead, path: `/provider/enquiries/${ref}`, noindex: true });
}

export default async function Page(props) {
  const { ref } = await props.params;
  return (
    <ProviderShell current="enquiries" title="Enquiry" back={{ label: pw.pages.enquiries.title, href: "/provider/enquiries" }}>
      <ProviderEnquiry reference={decodeURIComponent(ref)} />
    </ProviderShell>
  );
}
