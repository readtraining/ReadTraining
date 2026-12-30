// Checkout rules. The order is placed through the checkout switch in lib/forms.js; the card is typed into Stripe's own secure fields
// (components/checkout/CardPayment.jsx), so card details never touch our site or servers; an error with `code: "card_declined"`
// shows the declined message, anything else the general one.

// The booking's own page (M4-33, components/checkout/Confirmation.jsx): its reference and view code (lib/checkoutAttempt.js), read
// from the server, so a reload, a bank's check returning or a link opened later shows the same booking.
export const confirmationHref = (ref, view) => `/checkout/confirmation?payment=${encodeURIComponent(ref)}${view ? `&v=${view}` : ""}`;
// Stripe can't charge less than 30p: 1p–29p left to pay is covered by Read Training and booked without the card (M16, checkout.start).
export const STRIPE_MINIMUM_PENCE = 30;
// declined cards on one booking before it is cancelled (the API's MAX_DECLINES, modules/checkout/paid.mts: card testing)
export const MAX_DECLINES = 5;
// UK postcodes: the outward and inward parts, the space optional.
// Pay pressed (M4-26): the server saves the booking, holds its places 15 minutes and creates Stripe's payment (API checkout.start).
// It answers { ref, paid, clientSecret, chargePence, holdExpiresAt }: paid already (nothing for the card to pay), or Stripe's client
// secret for the card form to confirm. The checkout's `send` in lib/forms.js (switched on with M4-27); `data` carries the bot check.
export async function startCheckout(data) {
  const { apiClient } = await import("@/lib/trpc/client");
  return apiClient.checkout.start.mutate(data);
}

export const validPostcode = (value) => /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(value.trim());
