import React from "react";
import AdminShell from "@/components/admin/AdminShell";
import { AdminEnquiry } from "@/components/admin/AdminEnquiries";
import { admin as A } from "@/data/admin";
import { pageMetadata } from "@/lib/seo";

// Platform admin: one enquiry (components/admin/AdminEnquiries). Private, so kept out of search.
export async function generateMetadata(props) {
  const { ref } = await props.params;
  return pageMetadata({ title: `Enquiry | ${A.title}`, description: A.enquiries.lead, path: `/admin/enquiries/${ref}`, noindex: true });
}

export default async function Page(props) {
  const { ref } = await props.params;
  return (
    <AdminShell current="enquiries" title={A.enquiries.title} detail={decodeURIComponent(ref)}>
      <AdminEnquiry reference={decodeURIComponent(ref)} />
    </AdminShell>
  );
}
