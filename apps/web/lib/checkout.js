// Checkout rules. The order is placed through the checkout switch in lib/forms.js; the card is typed into Stripe's own secure fields
// (components/checkout/CardPayment.jsx), so card details never touch our site or servers; an error with `code: "card_declined"`
// shows the declined message, anything else the general one.

export const ORDER_KEY = "rt-order"; // the last paid order, for the confirmation page (this browser tab only)
export const PAY_FAILED_KEY = "rt-pay-failed"; // the last payment that did not go through, until one succeeds
// UK postcodes: the outward and inward parts, the space optional.
// Pay pressed (M4-26): the server saves the booking, holds its places 15 minutes and creates Stripe's payment (API checkout.start).
// It answers { ref, paid, clientSecret, chargePence, holdExpiresAt }: paid already (nothing for the card to pay), or Stripe's client
// secret for the card form to confirm. The checkout's `send` in lib/forms.js (switched on with M4-27); `data` carries the bot check.
export async function startCheckout(data) {
  const { apiClient } = await import("@/lib/trpc/client");
  return apiClient.checkout.start.mutate(data);
}

export const validPostcode = (value) => /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(value.trim());
