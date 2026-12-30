// A payment link's pay page (M5-38): its address, what is still missing, and the two writes (through the form switch, lib/forms.js:
// each carries the bot check). Pure parts are tested in payLink.test.mjs.

/** The booking reference and pay code from the page's address (/pay/<BK-ref>?k=<code>), or nulls when either is malformed. */
export function payAddress(refParam, search) {
  const ref = typeof refParam === "string" && /^BK-\d{4}-\d{6}$/.test(decodeURIComponent(refParam)) ? decodeURIComponent(refParam) : null;
  const k = new URLSearchParams(search || "").get("k");
  const code = k && /^[0-9a-f]{64}$/.test(k) ? k : null;
  return { ref, code };
}

/** The lines the customer still has to fill in (decision H), with their position (the server's `line`). */
export const missingLines = (view) => (view?.lines ?? []).flatMap((l, i) => (l.needsLearners ? [{ line: i, quantity: l.quantity, title: l.title }] : []));

/** One blank learner per place on each missing line, keyed for React. */
export const blankLearners = (view) => missingLines(view).flatMap((m) => Array.from({ length: m.quantity }, (_, n) => ({ key: `${m.line}-${n}`, line: m.line, firstName: "", lastName: "", email: "", phone: "" })));

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Each learner's problems, by key and field, in the form's words (the server checks again). */
export function learnerProblems(learners) {
  const out = {};
  const seen = new Map();
  for (const x of learners) {
    const e = {};
    if (!x.firstName.trim()) e.firstName = "Enter their first name.";
    if (!x.lastName.trim()) e.lastName = "Enter their last name.";
    if (!EMAIL.test(x.email.trim())) e.email = "Enter an email address, like name@example.com.";
    if (x.phone.trim() && x.phone.replace(/\D/g, "").length < 10) e.phone = "Enter a phone number, like 07700 900 982, or leave it empty.";
    const on = `${x.line}`;
    const mail = x.email.trim().toLowerCase();
    if (mail && seen.get(on)?.has(mail)) e.email = "Each place needs a different person: this email is entered twice.";
    seen.set(on, (seen.get(on) ?? new Set()).add(mail));
    if (Object.keys(e).length) out[x.key] = e;
  }
  return out;
}

/** The form switch's send (lib/forms.js payLink): `action` is "learners" (save who is going) or "pay" (Stripe's payment). */
export async function payLinkSend({ action, ...data }) {
  const { apiClient } = await import("@/lib/trpc/client");
  return action === "learners" ? apiClient.checkout.payLink.learners.mutate(data) : apiClient.checkout.payLink.pay.mutate(data);
}
