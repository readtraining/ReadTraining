import React from "react";
import AccountShell from "@/components/account/AccountShell";
import BookingReceipt from "@/components/account/BookingReceipt";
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
  const asked = (await props.searchParams)?.from;
  const from = asked === "learning" || asked === "notifications" ? asked : null;
  return (
    <AccountShell current={from || "purchases"} title={`Receipt ${ref}`}>
      <BookingReceipt reference={ref} from={from} />
    </AccountShell>
  );
}
