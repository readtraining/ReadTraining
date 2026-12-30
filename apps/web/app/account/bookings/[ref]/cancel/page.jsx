import { redirect } from "next/navigation";

// The old "cancel this booking" link: a booking is cancelled by asking for a refund (M5-12), so it opens the booking with Request a
// refund for that course. A course reference (RT-) is that course; a purchase's (BK-) opens its course choice.
export default async function Page(props) {
  const { ref } = await props.params;
  const target = encodeURIComponent(ref);
  redirect(/^RT-/i.test(ref) ? `/account/bookings/${target}?refund=${target}` : `/account/bookings/${target}?refund=all`);
}
