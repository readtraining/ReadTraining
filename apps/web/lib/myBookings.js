import { formatDateRange, formatPrice } from "@/lib/format";

// The learner's real bookings as the account shows them (API me.bookings.*: My Learning, Purchase history, one booking and its
// receipt; apps/api/src/modules/me/bookings.mts). A "place" is one booked course: its date's days and times as they stand, where it
// is, and who attends. Amounts arrive in pence.

export const pounds = (pence) => formatPrice((Number(pence) || 0) / 100);

// "Tue 20 Oct to Sun 25 Oct 2026"; a self-paced course has no days; a staff booking may have its date still to be arranged
export function whenText(p) {
  if (p.mode === "self-paced") return "Self-paced: start any time";
  if (!p.startsOn) return "Date to be arranged by the provider";
  return formatDateRange(p.startsOn, p.endsOn);
}

// "09:00 to 16:30" when every day has the same hours, otherwise each day's hours are listed with the booking
export function timeText(p) {
  const hours = [...new Set((p.sessions || []).map((s) => `${s.from} to ${s.to}`))];
  return hours.length === 1 ? hours[0] : hours.length > 1 ? "Times vary by day" : "";
}

export function whereText(p) {
  if (p.venue) return [p.venue.name, p.venue.city].filter(Boolean).join(", ");
  if (p.mode === "live-online") return p.modeName || "Live online";
  if (p.mode === "self-paced") return "Online, self-paced";
  return "Venue to be confirmed";
}
export const venueAddress = (v) => (v ? [v.name, v.street, v.city, v.postcode].filter(Boolean).join(", ") : "");
export const directionsHref = (v) => (v?.postcode ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([v.street, v.city, v.postcode].filter(Boolean).join(", "))}` : null);

// each day the course meets, with its hours (a session may run several days in a row at the same hours)
export function courseDays(p) {
  const out = [];
  for (const s of p.sessions || []) {
    let d = s.date;
    for (let i = 0; d && d <= (s.end || s.date) && i < 60; i++) {
      out.push({ date: d, from: s.from, to: s.to });
      d = new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    }
  }
  return out;
}

// A place's status pill: [tone, words]. Its date cancelled by the provider shows first; a part refund says so.
export function statusOf(p) {
  if (p.dateCancelled) return ["cancelled", "Date cancelled"];
  if (p.status === "part_refunded") return ["requested", "Part refunded"];
  if (p.state === "completed") return ["completed", "Completed"];
  if (p.state === "in_progress") return ["confirmed", "In progress"];
  return ["confirmed", "Booked"];
}

// a purchase's status pill
export const PURCHASE_STATUS = { paid: ["completed", "Paid"], part_refunded: ["requested", "Part refunded"], refunded: ["cancelled", "Refunded"], cancelled: ["cancelled", "Cancelled"] };
export const METHOD = { card: "Card", bnpl: "Klarna", wallet: "Wallet credit", free: "Nothing to pay", invoice: "Invoice", payment_link: "Payment link" };

// The page a place opens: the buyer's whole booking (BK-…, or a staff booking's RT-…), a learner their own place (RT-…)
export const bookingHref = (p) => `/account/bookings/${p.bought && p.paymentRef ? p.paymentRef : p.ref}`;

// Add to calendar: an .ics file with one event per day the course meets, at its hours (UK time, written as local time, so a calendar
// in the UK shows it as the provider set it)
export function calendarFile(p) {
  const days = courseDays(p);
  if (!days.length) return null;
  const esc = (s) => String(s || "").replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
  const at = (day, hm) => `${day.replace(/-/g, "")}T${(hm || "00:00").replace(":", "")}00`;
  const where = p.venue ? venueAddress(p.venue) : p.mode === "live-online" ? p.joinUrl || "Live online" : "";
  const events = days.flatMap((d, i) => [
    "BEGIN:VEVENT",
    `UID:${p.ref}-${i + 1}@readtraining.co.uk`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART:${at(d.date, d.from)}`,
    `DTEND:${at(d.date, d.to)}`,
    `SUMMARY:${esc(p.title)}`,
    `LOCATION:${esc(where)}`,
    `DESCRIPTION:${esc(`Booking ${p.ref}. Provided by ${p.provider}.`)}`,
    "END:VEVENT",
  ]);
  const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ReadTraining//Bookings//EN", ...events, "END:VCALENDAR"].join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(body)}`;
}
