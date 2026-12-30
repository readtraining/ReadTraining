import { redirect } from "next/navigation";

// Asking to cancel a booking online comes with refund requests (Milestone 5). Until then a booking's page says how to reach us,
// so an old link to its cancellation page opens the booking.
export default async function Page(props) {
  const { ref } = await props.params;
  redirect(`/account/bookings/${encodeURIComponent(ref)}`);
}
