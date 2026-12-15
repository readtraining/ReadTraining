import React from "react";
import AdminShell from "@/components/admin/AdminShell";
import AdminLearnerData from "@/components/admin/AdminLearnerData";
import { admin as A } from "@/data/admin";
import { pageMetadata } from "@/lib/seo";

// Platform admin: a learner's personal data for a subject access request (components/admin/AdminLearnerData). Private.
export async function generateMetadata(props) {
  const { id } = await props.params;
  return pageMetadata({ title: `${A.dataReport.title} | ${A.title}`, description: A.learners.lead, path: `/admin/learners/${id}/data`, noindex: true });
}

export default async function Page(props) {
  const { id } = await props.params;
  return (
    <AdminShell current="learners" title={A.learners.title} detail={A.dataReport.title} parent={{ label: A.dataReport.back, href: `/admin/learners/${id}` }}>
      <AdminLearnerData id={id} />
    </AdminShell>
  );
}
