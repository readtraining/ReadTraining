import React from "react";
import AccountShell from "@/components/account/AccountShell";
import BookingDetail from "@/components/account/BookingDetail";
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
  const asked = (await props.searchParams)?.from;
  const from = asked === "learning" || asked === "notifications" ? asked : null;
  return (
    <AccountShell current={from || "purchases"} title={`Booking ${ref}`}>
      <BookingDetail reference={ref} from={from} />
    </AccountShell>
  );
}
