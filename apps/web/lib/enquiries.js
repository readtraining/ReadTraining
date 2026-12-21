// A team training enquiry (the course page's pop-up and /quote): its fields, their checks and sending it. The checks are the API's
// (modules/enquiries/send.mts), so a mistake is told before sending; the server checks again.
import { QUOTE_HREF } from "@/lib/routes";

export const ENQUIRY_KINDS = ["onsite", "group"];
export const MAX_PEOPLE = 1000;
export const LIMITS = { name: 100, email: 254, phone: 30, company: 120, location: 120, preferredDates: 200, message: 2000 };
export const EMPTY = { kind: "", name: "", email: "", phone: "", company: "", people: "", location: "", preferredDates: "", message: "" };

const EMAIL_RE = /^[^\s@,]+@[^\s@,]+\.[^\s@,]{2,}$/;
const LINK = /:\/\/|\bwww\./i;

/** The message for each field that needs fixing ({} when it can be sent). */
export function enquiryProblems(v) {
  const e = {};
  const phone = v.phone.trim();
  if (!ENQUIRY_KINDS.includes(v.kind)) e.kind = "Choose the kind of training.";
  if (!v.name.trim()) e.name = "Enter your name.";
  else if (LINK.test(v.name)) e.name = "Enter your name without a web address.";
  if (!v.email.trim()) e.email = "Enter your email address.";
  else if (!EMAIL_RE.test(v.email.trim())) e.email = "Enter a valid email address, like name@company.co.uk.";
  if (phone && (phone.replace(/\D/g, "").length < 10 || !/^[\d\s()+.-]+$/.test(phone))) e.phone = "Enter a phone number, like 07700 900 982, or leave it empty.";
  if (LINK.test(v.company)) e.company = "Enter the company’s name without a web address.";
  const people = String(v.people).trim();
  if (!people) e.people = "Enter how many people need training.";
  else if (!/^\d+$/.test(people) || Number(people) < 1) e.people = "Enter a whole number of 1 or more.";
  else if (Number(people) > MAX_PEOPLE) e.people = "Enter 1,000 or fewer. For more, tell us in your message.";
  return e;
}

/** What a link to /quote fills in: ?kind=, ?people= and ?where=, each only when it is one the form takes. */
export function enquiryFrom(query = {}) {
  const one = (v) => (typeof v === "string" ? v.trim() : "");
  const people = one(query.people);
  return {
    kind: ENQUIRY_KINDS.includes(one(query.kind)) ? one(query.kind) : "",
    people: /^\d{1,4}$/.test(people) && Number(people) >= 1 && Number(people) <= MAX_PEOPLE ? String(Number(people)) : "",
    location: one(query.where).slice(0, LIMITS.location),
  };
}

/** /quote with the course (its address or number), kind, people, subject or place already filled in. */
export function quoteLink(fill = {}) {
  const q = new URLSearchParams(Object.entries(fill).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)])).toString();
  return `${QUOTE_HREF}${q ? `?${q}` : ""}`;
}

// The switch in lib/forms.js (`quote`): saves it on the server, which answers { ref, provider }: the reference, and the provider who
// will reply (null: Read Training).
export async function sendEnquiry({ kind, courseId, about, name, email, phone, company, people, location, preferredDates, message, humanCheck }) {
  const { apiClient } = await import("@/lib/trpc/client");
  return apiClient.enquiries.send.mutate({ kind, courseId, about, name, email, phone, company, people: Number(people), location, preferredDates, message, humanCheck });
}
