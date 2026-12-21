"use client";

import React from "react";
import EnquiryDetail from "./EnquiryDetail";
import EnquiryList from "./EnquiryList";
import { ErrorState } from "@/components/states/States";
import { enquiryWords as w } from "@/data/enquiries";
import { pw } from "@/data/providerWorkspace";
import { useProviderAccess } from "@/lib/providerAccess";
import { api } from "@/lib/trpc/react";
import { Empty, Loading } from "./providerParts";

// The provider's team training enquiries (M5-30; API provider.enquiries): sent from its own course pages, or passed on by our team. The
// owner, admin and sales roles change one's status and private note; support and assistant read (the shared permission table).
const BASE = "/provider/enquiries";

export default function ProviderEnquiries() {
  const { organisationId } = useProviderAccess();
  const useList = (input, opts) => api.provider.enquiries.list.useQuery({ organisationId, ...input }, { ...opts, enabled: Boolean(opts.enabled && organisationId) });
  return <EnquiryList useList={useList} base={BASE} none={pw.enquiries.none} />;
}

export function ProviderEnquiry({ reference }) {
  const access = useProviderAccess();
  const { organisationId } = access;
  const utils = api.useUtils();
  const query = api.provider.enquiries.get.useQuery({ organisationId, ref: reference }, { enabled: Boolean(organisationId), retry: (n, e) => !["NOT_FOUND", "BAD_REQUEST", "FORBIDDEN"].includes(e?.data?.code) && n < 1 });
  const update = api.provider.enquiries.update.useMutation();
  if (query.isLoading || !organisationId) return <Loading detail />;
  if (query.error) {
    if (["NOT_FOUND", "BAD_REQUEST"].includes(query.error.data?.code)) return <Empty title={w.detail.missing.replace("{ref}", reference.slice(0, 40))} action={{ href: BASE, label: "Back to enquiries" }} />;
    return <ErrorState onRetry={() => query.refetch()} />;
  }
  const save = async (change) => {
    const now = await update.mutateAsync({ organisationId, ...change });
    utils.provider.enquiries.get.setData({ organisationId, ref: reference }, now);
    utils.provider.enquiries.list.invalidate();
    utils.provider.enquiries.newCount.invalidate();
    return now;
  };
  return <EnquiryDetail enquiry={query.data} save={save} reload={async () => (await query.refetch()).data} canChange={access.can("provider.leads.manage")} />;
}
