import React from "react";
import AdminShell from "@/components/admin/AdminShell";
import { AdminEnquiries } from "@/components/admin/AdminEnquiries";
import { admin as A } from "@/data/admin";
import { pageMetadata } from "@/lib/seo";

// Platform admin: Read Training's team training enquiries (components/admin/AdminEnquiries), real records. Private, so kept out of search.
export const metadata = pageMetadata({ title: `${A.enquiries.title} | ${A.title}`, description: A.enquiries.lead, path: "/admin/enquiries", noindex: true });

export default function Page() {
  return (
    <AdminShell current="enquiries" title={A.enquiries.title}>
      <AdminEnquiries />
    </AdminShell>
  );
}
