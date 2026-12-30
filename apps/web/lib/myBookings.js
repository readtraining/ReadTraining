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

// A refund Stripe couldn't make, still being sorted out by our team (API `failedRefund`, OR-9): the money is counted as given back,
// but hasn't reached the buyer, so a refunded or part-refunded booking or course reads "Refund in progress" until it is settled
const REFUND_IN_PROGRESS = ["requested", "Refund in progress"];
export const refundInProgress = (x) => Boolean(x?.failedRefund) && (x.status === "refunded" || x.status === "part_refunded");

// A place's status pill: [tone, words]. A course our team cancelled or refunded says so first, then its date cancelled by the
// provider; a part refund says so.
export function statusOf(p) {
  if (p.status === "cancelled") return ["cancelled", "Cancelled"];
  if (refundInProgress(p)) return REFUND_IN_PROGRESS;
  if (p.status === "refunded") return ["cancelled", "Refunded"];
  if (p.status === "failed") return ["cancelled", "Not booked"]; // a late payment refunded in full (AR-7)
  if (p.dateCancelled) return ["cancelled", "Date cancelled"];
  if (p.status === "part_refunded") return ["requested", "Part refunded"];
  if (p.state === "completed") return ["completed", "Completed"];
  if (p.state === "in_progress") return ["confirmed", "In progress"];
  return ["confirmed", "Booked"];
}

// A place still going ahead: its order still paid (or part refunded), its date not cancelled and not over. Only such a place
// offers Add to calendar, directions, joining details and a date change (My learning and a booking's page alike)
export const goingAhead = (p) => (p.status === "paid" || p.status === "part_refunded") && !p.dateCancelled && p.state !== "completed";

// a purchase's status pill
// late_refunded: paid after its hold ended with its places gone, refunded in full at once and never booked (plan M15, AR-7)
export const PURCHASE_STATUS = { paid: ["completed", "Paid"], part_refunded: ["requested", "Part refunded"], refunded: ["cancelled", "Refunded"], cancelled: ["cancelled", "Cancelled"], late_refunded: ["cancelled", "Refunded, not booked"] };
// a purchase's (or a booking page's) pill, from its status and any refund still in progress
export const purchaseStatus = (o) => (refundInProgress(o) ? REFUND_IN_PROGRESS : PURCHASE_STATUS[o.status] || PURCHASE_STATUS.paid);
export const METHOD = { card: "Card", bnpl: "Klarna", wallet: "Wallet credit", free: "Nothing to pay", invoice: "Invoice", payment_link: "Payment link" };

// The page a place opens: the buyer's whole booking (BK-…, or a staff booking's RT-…), a learner their own place (RT-…)
// A place's learners on its My learning card (decided 15 Dec 2026): one or two by name, the signed-in learner first as "You" ("You and
// Sam Patel"); more as a count ("you and 5 others", "6 learners"), as a group booking can hold hundreds; the booking page lists them all.
export function attendingShort(learners = []) {
  const me = learners.find((l) => l.me);
  const others = learners.filter((l) => !l.me);
  if (learners.length <= 2) return [me ? "You" : null, ...others.map((l) => l.name)].filter(Boolean).join(" and ");
  return me ? `you and ${others.length} others` : `${learners.length} learners`;
}

// Purchase history's page (?page=2), carried to a booking's page and its receipt so their back links return to it (QA 30 Dec): a
// whole number from 2 up to the list's own most (10,000, me.bookings.purchases); anything else is page 1, and needs nothing. A page
// past the last is answered with the last by the list itself.
export const purchasesPage = (v) => (typeof v === "string" && /^[1-9]\d{0,4}$/.test(v) && Number(v) >= 2 && Number(v) <= 10000 ? Number(v) : null);
// the query a booking's own pages carry: where it was opened from (My learning, Notifications), or else Purchase history's page
export const bookingQuery = ({ from = null, page = null } = {}) => (from ? `?from=${from}` : page ? `?page=${page}` : "");
export const bookingHref = (p) => `/account/bookings/${p.bought && p.paymentRef ? p.paymentRef : p.ref}`;

// The UK's time zone as a calendar file describes it (GMT, and BST from the last Sunday of March to the last Sunday of October),
// so each course time is read as UK time wherever the learner's calendar is set
const LONDON = [
  "BEGIN:VTIMEZONE", "TZID:Europe/London",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0100", "TZNAME:BST", "DTSTART:19700329T010000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0000", "TZNAME:GMT", "DTSTART:19701025T020000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
];

// Add to calendar: an .ics file with one event per day the course meets, at its hours in UK time (TZID=Europe/London: the provider
// sets them as UK times, so a calendar set to another zone shows them at the right moment in its own time)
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
    `DTSTART;TZID=Europe/London:${at(d.date, d.from)}`,
    `DTEND;TZID=Europe/London:${at(d.date, d.to)}`,
    `SUMMARY:${esc(p.title)}`,
    `LOCATION:${esc(where)}`,
    `DESCRIPTION:${esc(`Booking ${p.ref}. Provided by ${p.provider}.`)}`,
    "END:VEVENT",
  ]);
  const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ReadTraining//Bookings//EN", ...LONDON, ...events, "END:VCALENDAR"].join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(body)}`;
}
