// A cancelled date's choice page (M5-41): /booking/choice/<RT-ref>?k=<choice code>. The address read the same way as the pay page's,
// and the refund sent through the forms switch (lib/forms.js FORMS.dateChoice: the bot check is added there).

/** The order's reference and choice code from the page's address, or nulls when either is missing or malformed. */
export function choiceAddress(refParam, search) {
  const raw = typeof refParam === "string" ? decodeURIComponent(refParam) : "";
  const ref = /^RT-\d{4}-\d{6}$/.test(raw) ? raw : null;
  const k = new URLSearchParams(search || "").get("k");
  const code = k && /^[0-9a-f]{64}$/.test(k) ? k : null;
  return { ref, code };
}

/** The choice (API checkout.dateChoice, on the bot check): `refund` in full, or `move` to another date (M5-42, with its cohortId).
 *  Returns the booking's state after it, from the server. */
export async function dateChoiceSend({ action, ...data }) {
  const { apiClient } = await import("@/lib/trpc/client");
  return action === "move" ? apiClient.checkout.dateChoice.move.mutate(data) : apiClient.checkout.dateChoice.refund.mutate(data);
}
