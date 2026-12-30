import React from "react";
import AccountShell from "@/components/account/AccountShell";
import BookingReceipt from "@/components/account/BookingReceipt";
import { purchasesPage } from "@/lib/myBookings";
import { pageMetadata } from "@/lib/seo";

// Customer account: the payment receipt of one online booking (/account/bookings/<BK-…>/receipt). Private, so kept out of search.
export async function generateMetadata(props) {
  const { ref } = await props.params;
  return pageMetadata({ title: `Receipt ${ref} | ReadTraining`, description: "Your payment receipt.", path: `/account/bookings/${ref}/receipt`, noindex: true });
}

export default async function Page(props) {
  const { ref } = await props.params;
  // opened from My learning or Notifications (?from=learning / notifications): the menu and the back link say so; anything else
  // is Purchase history's
  const params = await props.searchParams;
  const asked = params?.from;
  const from = asked === "learning" || asked === "notifications" ? asked : null;
  // opened from Purchase history's page 2 or later (?page=): carried back to the booking's page, and from there to that page
  const page = from ? null : purchasesPage(params?.page);
  return (
    <AccountShell current={from || "purchases"} title={`Receipt ${ref}`}>
      <BookingReceipt reference={ref} from={from} page={page} />
    </AccountShell>
  );
}
