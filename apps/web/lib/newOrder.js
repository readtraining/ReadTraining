// The provider's New order (M5-39, components/providerWorkspace/ProviderNewOrder.jsx): the form's own rules, kept here so they are
// tested (newOrder.test.mjs). The server prices and checks everything again (API provider.orders.quote / create); these only say
// what is missing before sending, in the form's words.

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;
const digits = (v) => (v || "").replace(/\D/g, "");

let n = 0;
export const newKey = () => `k${(n += 1)}`;
export const blankPerson = () => ({ key: newKey(), first: "", last: "", email: "", phone: "", firstAid: "" });
// `when`: a date's id, or "self-paced"; `later`: on a payment link, the customer fills in who is going on the pay page
export const blankLine = () => ({ key: newKey(), courseId: "", when: "", package: "", places: "1", later: false, people: [blankPerson()] });
export const emptyCustomer = { first: "", last: "", email: "", phone: "", company: "", street: "", city: "", postcode: "" };

/** A line's learners sized to its places (1 to 500): new ones empty, the last ones dropped. */
export function sizedPeople(people, places) {
  const count = Math.max(1, Math.min(500, places));
  if (people.length === count) return people;
  return people.length > count ? people.slice(0, count) : [...people, ...Array.from({ length: count - people.length }, blankPerson)];
}

export const placesOf = (line) => (/^\d+$/.test(line.places) ? Number(line.places) : 0);

// ---- "Paste a list": learners pasted as text, one a line ("Abdul Wahab, abdul@example.com, 07700 900 982", a spreadsheet's
// copied rows with tabs, or "Abdul Wahab <abdul@example.com>") ---------------------------------------------------------------------
// an email inside a pasted line: its own part may hold an apostrophe (mary.o'brien@…), though not start with one (a quote around
// it), its domain never
const EMAIL_IN = /[^\s@<>,;"'()][^\s@<>,;"()]*@[^\s@<>,;"'()]+\.[^\s@<>,;"'()]{2,}/g;
const PHONE_CELL = /^\+?[\d\s().-]+$/;

/**
 * The learners in pasted text: each line's email (anywhere in it), a phone number of at least 10 digits if there is one, and the
 * name from what is left: two cells are the first and last name, one cell is split at its first space. A name of one word, or none,
 * leaves the rest empty for the row to ask for. `bad` keeps, as typed, each line without an email; a heading line ("Name, Email") is
 * skipped.
 */
export function parseLearners(text) {
  const people = [];
  const bad = [];
  const twice = []; // a line with two emails: never guessed which is the learner's
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const row = raw.trim();
    if (!row) continue;
    const mails = row.match(EMAIL_IN) ?? [];
    if (!mails.length) {
      if (!row.includes("@") && /\b(e-?mail|name)\b/i.test(row)) continue;
      bad.push(raw);
      continue;
    }
    if (mails.length > 1) {
      twice.push(raw);
      continue;
    }
    const mail = mails;
    const cells = row.replace(mail[0], "\t").split(/\t|,|;/).map((c) => c.replace(/[<>"]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
    const phone = cells.find((c) => PHONE_CELL.test(c) && digits(c).length >= 10) ?? "";
    const names = cells.filter((c) => c !== phone && /\p{L}/u.test(c)); // a cell with no letter (a short number) is no name
    const words = names.length === 1 ? names[0].split(" ") : names;
    const first = words[0] ?? "";
    const last = words.slice(1).join(" ");
    people.push({ ...blankPerson(), first: first.slice(0, 80), last: last.slice(0, 80), email: mail[0].toLowerCase().slice(0, 254), phone: phone.slice(0, 30) });
  }
  return { people, bad, twice };
}

/** A learner row nothing has been typed into. */
export const isBlank = (p) => !p.first.trim() && !p.last.trim() && !p.email.trim() && !p.phone.trim();
/** `added` put into a line's empty learner rows from the top, then after its last row, up to `max` rows; `left`: what didn't fit. */
export function fillPeople(people, added, max = 500) {
  const out = [...people];
  let i = 0;
  for (let j = 0; j < out.length && i < added.length; j += 1) if (isBlank(out[j])) out[j] = added[i++];
  while (i < added.length && out.length < max) out.push(added[i++]);
  return { people: out, left: added.slice(i) };
}
/** How many of these learners still need a first or last name typed. */
export const unnamed = (people) => people.filter((p) => !p.first.trim() || !p.last.trim()).length;

/** What one line asks of the server: its date (or self-paced course), package and places; never a price. */
export function lineInput(line, firstAidNeed = 0) {
  if (!line.courseId || !line.when) return null;
  const places = placesOf(line);
  if (!places) return null;
  return {
    ...(line.when === "self-paced" ? { courseId: Number(line.courseId) } : { cohortId: line.when }),
    ...(line.package ? { package: line.package } : {}),
    quantity: places,
    ...(firstAidNeed ? { firstAidNeed } : {}),
  };
}

/**
 * What is missing or wrong, by field id (the page's ids: c-first, l0-course, l0-p1-email…). `asks(i)`: line i's learners answer the
 * first aid question (the server's quote says; never on a free order); `packagesOf(i)`: line i's packages, when it is sold in them;
 * `left(i)`: the places left on line i's date (null: self-paced).
 */
export function orderProblems({ customer: c, lines, method }, { asks = () => false, packagesOf = () => null, left = () => null } = {}) {
  const e = {};
  if (!c.first.trim()) e["c-first"] = "Enter the customer’s first name.";
  if (!c.last.trim()) e["c-last"] = "Enter the customer’s last name.";
  if (!EMAIL.test(c.email.trim())) e["c-email"] = "Enter the customer’s email address, like name@example.com.";
  if (digits(c.phone).length < 10) e["c-phone"] = "Enter the customer’s phone number, like 07700 900 982.";
  if (c.postcode.trim() && !POSTCODE.test(c.postcode.trim())) e["c-postcode"] = "Enter a real postcode, like SW1A 1AA, or leave it empty.";
  // one person once per date (or self-paced course) across the order's lines
  const seen = new Map();
  lines.forEach((l, i) => {
    const p = `l${i}`;
    if (!l.courseId) e[`${p}-course`] = "Choose a course.";
    else if (!l.when) e[`${p}-when`] = "Choose the dates, or self-paced.";
    if (packagesOf(i)?.length && !l.package) e[`${p}-package`] = "Choose a package.";
    const places = placesOf(l);
    if (!places || places > 500) e[`${p}-places`] = "Enter a whole number of places from 1 to 500.";
    else if (left(i) !== null && places > left(i)) e[`${p}-places`] = left(i) > 0 ? `Only ${left(i)} ${left(i) === 1 ? "place is" : "places are"} left on these dates.` : "These dates are full. Choose other dates.";
    if (method === "payment_link" && l.later && !asks(i)) return; // the customer fills them in
    const on = l.when && l.when !== "self-paced" ? `date:${l.when}` : `course:${l.courseId}`;
    const emails = seen.get(on) ?? new Set();
    l.people.forEach((x, j) => {
      const q = `${p}-p${j}`;
      if (!x.first.trim()) e[`${q}-first`] = "Enter the learner’s first name.";
      if (!x.last.trim()) e[`${q}-last`] = "Enter the learner’s last name.";
      const mail = x.email.trim().toLowerCase();
      if (!EMAIL.test(mail)) e[`${q}-email`] = "Enter the learner’s email. Their joining instructions go there.";
      else if (emails.has(mail)) e[`${q}-email`] = "This person is already on these dates in this order. Each place needs a different person.";
      if (x.phone.trim() && digits(x.phone).length < 10) e[`${q}-phone`] = "Enter a phone number, like 07700 900 982, or leave it empty.";
      if (asks(i) && !x.firstAid) e[`${q}-firstAid`] = "Answer the first aid question for this learner.";
      if (mail) emails.add(mail);
    });
    seen.set(on, emails);
  });
  return e;
}

/** The order as the server takes it (provider.orders.create): `asks(i)` as above. */
export function orderInput({ customer: c, lines, method, sendReceipt, sendJoining }, { asks = () => false, key, seenTotalPence, organisationId }) {
  const trim = (v) => v.trim() || undefined;
  return {
    organisationId,
    method,
    key,
    seenTotalPence,
    sendReceipt,
    sendJoining,
    buyer: { firstName: c.first.trim(), lastName: c.last.trim(), email: c.email.trim().toLowerCase(), phone: c.phone.trim(), company: trim(c.company), street: trim(c.street), city: trim(c.city), postcode: trim(c.postcode) },
    lines: lines.map((l, i) => lineInput(l, method === "free" || !asks(i) ? 0 : l.people.filter((x) => x.firstAid === "need").length)),
    learners: lines.flatMap((l, i) => (method === "payment_link" && l.later && !asks(i) ? [] : l.people.map((x) => ({
      line: i, firstName: x.first.trim(), lastName: x.last.trim(), email: x.email.trim().toLowerCase(), ...(x.phone.trim() ? { phone: x.phone.trim() } : {}), ...(method !== "free" && asks(i) ? { firstAid: x.firstAid } : {}),
    })))),
  };
}
