// The Business account's demo purchases: where a booking card sits (components/account/BookingRow). The learner's own bookings
// (lib/myBookings.js, API me.bookings.*), saved cards (API me.cards) and wallet (API me.wallet, M4-44) are real.

const today = () => new Date().toISOString().slice(0, 10);

// Where a booking sits: cancelled, waiting on a cancellation, still to come (a course has not finished) or past.
export function bookingState(b) {
  if (b.status === "cancelled") return "cancelled";
  if (b.cancellation) return "requested";
  return b.lines.some((l) => (l.endDate || l.date) >= today()) ? "upcoming" : "past";
}
export const statusOf = (b) => ({ cancelled: "cancelled", requested: "requested", upcoming: "confirmed", past: "completed" })[bookingState(b)];
export const firstDate = (b) => b.lines.map((l) => l.date).sort()[0];
