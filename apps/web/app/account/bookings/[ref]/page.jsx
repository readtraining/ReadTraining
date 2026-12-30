import React from "react";
import AccountShell from "@/components/account/AccountShell";
import BookingDetail from "@/components/account/BookingDetail";
import { purchasesPage } from "@/lib/myBookings";
import { pageMetadata } from "@/lib/seo";

// Customer account: one booking (/account/bookings/<reference>). Private, so kept out of search.
export async function generateMetadata(props) {
  const { ref } = await props.params;
  return pageMetadata({ title: `Booking ${ref} | ReadTraining`, description: "Your booking.", path: `/account/bookings/${ref}`, noindex: true });
}

export default async function Page(props) {
  const { ref } = await props.params;
  // opened from My learning or Notifications (?from=learning / notifications): the menu and the back link say so; anything else
  // is Purchase history's
  const params = await props.searchParams;
  const asked = params?.from;
  const from = asked === "learning" || asked === "notifications" ? asked : null;
  // opened from Purchase history's page 2 or later (?page=): its back link returns there
  const page = from ? null : purchasesPage(params?.page);
  // ?refund=<course reference>: open Request a refund for that course (the old /cancel link sends it); anything else is ignored
  const refund = params?.refund === "all" ? "all" : typeof params?.refund === "string" && /^RT-\d{4}-\d{4,6}$/i.test(params.refund) ? params.refund.toUpperCase() : null;
  return (
    <AccountShell current={from || "purchases"} title={`Booking ${ref}`}>
      <BookingDetail reference={ref} from={from} page={page} refund={refund} />
    </AccountShell>
  );
}
