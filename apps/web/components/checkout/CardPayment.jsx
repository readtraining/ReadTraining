"use client";

import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from "react";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, ExpressCheckoutElement, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { checkout as copy } from "@/data/checkout";

// The card payment (M4-21): Stripe's Payment Element, Stripe's own secure fields in Stripe's frame, so card details never reach
// our site or our servers (the brief, step 5). It is set up without a payment yet ("deferred": mode payment, the amount and
// currency), with the total the server worked out (the quote, less any wallet credit); the payment itself is made when Pay is
// pressed (M4-26: our server creates it, then Stripe confirms it here).
// - The billing address is the checkout's own (Stripe doesn't ask for a country): M4-26 MUST pass it (with country GB) in
//   confirmPayment's payment_method_data.billing_details, or Stripe refuses the payment.
// - Methods: one at a time, the way the checkout's own choice picked (`method`, M4-52): the card's own fields, or Klarna's "Pay in 3"
//   where it is offered. Pay makes Stripe's payment for the same one way, and Stripe confirms only when the form's list and the
//   payment's are the same (QA 52-1), so the fee on the orders (card 3%, Klarna 6%) is always the way paid. Stripe's Link is off (B12).
// - Apple Pay and Google Pay are their own buttons above the choice (`WalletButtons`, CHK-1, 14 Dec 2026), never a tab in this
//   form, so "Card" shows once. They pay as a card (3%).
// - Its look follows the checkout's own fields (.rt-field: 52px, the pale fill, 10px corners, DM Sans), read from our design tokens
//   at runtime (Stripe's frame can't read our CSS); DM Sans is served from /fonts for Stripe's frame (next.config.ts lets it).
// - States: Stripe's own placeholder while it loads; "couldn't load" with Try again (offline, blocked); a copy without Stripe's
//   publishable key can't take a card and says so.
// `amountPence`: what the card pays (above 0; with nothing to pay the checkout doesn't show this). The ref's `submit()` checks
// the fields (Stripe shows its own message under each) and resolves { ok } before anything is paid.

const KEY = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "";
let stripeOnce = null; // one Stripe.js for the visit (loaded only when a checkout is shown)
export const loadOnce = (fresh = false) => {
  if (!KEY) return null;
  // a script that can't load (offline, blocked) answers null rather than failing the page
  if (!stripeOnce || fresh) stripeOnce = loadStripe(KEY).catch(() => null);
  return stripeOnce;
};

// our design tokens as the colours Stripe needs (it takes real colours, not CSS variables)
const token = (name, fallback) => {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
};
export const appearanceOf = () => {
  const text = token("--color-dark-1", "#140342");
  const muted = token("--color-light-1", "#4F547B");
  const line = token("--color-light-5", "#EDEDED");
  const fill = token("--color-light-4", "#F7F8FB");
  const danger = token("--rt-alert-critical", "#DC2626");
  return {
    theme: "stripe",
    variables: {
      colorPrimary: token("--color-purple-1", "#6440FB"),
      colorBackground: "#ffffff",
      colorText: text,
      colorTextSecondary: muted,
      colorTextPlaceholder: muted,
      colorDanger: danger,
      fontFamily: '"DM Sans", system-ui, sans-serif',
      fontSizeBase: "14px",
      borderRadius: "10px",
      spacingUnit: "4px",
    },
    rules: {
      ".Label": { fontSize: "12px", fontWeight: "600", color: text, marginBottom: "6px" },
      ".Input": { backgroundColor: fill, border: `1px solid ${line}`, boxShadow: "none", padding: "15px 14px", fontSize: "14px" },
      ".Input:focus": { backgroundColor: "#ffffff", borderColor: text, boxShadow: "none" },
      ".Input--invalid": { borderColor: danger, boxShadow: "none" },
      ".Error": { fontSize: "13px" },
      ".Tab": { border: `1px solid ${line}`, boxShadow: "none" },
    },
  };
};
// Stripe takes a font only from an https address (the preview and live sites); on a local http copy its own fallback is used
export const fontsOf = () => (typeof window === "undefined" || window.location.protocol !== "https:" ? [] : [{ family: "DM Sans", src: `url(${window.location.origin}/fonts/dm-sans-latin-wght-normal.woff2)`, weight: "100 1000" }]);

// confirm the payment our server made with what the form (or a wallet) holds
const confirmWith = async (stripe, elements, clientSecret, { billing, returnUrl }) => {
  if (!stripe || !elements) return { error: { type: "api_connection_error" } };
  const { error, paymentIntent } = await stripe.confirmPayment({ elements, clientSecret, confirmParams: { return_url: returnUrl, payment_method_data: { billing_details: billing } }, redirect: "if_required" });
  return { error: error ?? null, status: paymentIntent?.status ?? null };
};

// inside <Elements>: what the checkout's Pay asks for
const Fields = forwardRef(function Fields({ onLoadError, onReady }, ref) {
  const elements = useElements();
  const stripe = useStripe();
  useImperativeHandle(ref, () => ({
    // check the card fields (Stripe shows its own message under each) before anything is paid
    async submit() {
      if (!elements) return { ok: false };
      const { error } = await elements.submit();
      return { ok: !error, error };
    },
    // confirm the payment our server made (M4-26), with the checkout's own billing details (the form asks for no country, so it
    // goes here: GB). A card needing its bank's check shows it in place; only a payment way that leaves the site would go to
    // `returnUrl`. Resolves { error, status } (status: Stripe's for the payment, "succeeded" when the card was charged).
    confirm: (clientSecret, how) => confirmWith(stripe, elements, clientSecret, how),
    elements,
  }), [elements, stripe]);
  return (
    <PaymentElement
      id="rt-ck-card"
      // no country field: the checkout asks for the billing address itself (a UK one), and M4-26 passes it to Stripe when paying;
      // no wallets here: they are WalletButtons above
      options={{ layout: "tabs", wallets: { applePay: "never", googlePay: "never", link: "never" }, fields: { billingDetails: { address: { country: "never" } } } }}
      onLoadError={onLoadError}
      onReady={onReady}
    />
  );
});

// `customerSecret`: a signed-in learner's Stripe session (M4-43, API me.cards.checkoutSession): the form then shows their saved
// cards to pick from and offers to save a new one; Pay makes Stripe's payment for the same customer
const CardPayment = forwardRef(function CardPayment({ amountPence, method = "card", customerSecret = null }, ref) {
  const [stripe, setStripe] = useState(() => loadOnce());
  const [attempt, setAttempt] = useState(0); // Try again starts a fresh Elements (its Stripe can't be swapped once set)
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(false); // Stripe's fields are in: the room kept while loading is let go
  useEffect(() => {
    let live = true;
    stripe?.then((s) => live && !s && setFailed(true));
    return () => { live = false; };
  }, [stripe]);
  // the look and the font are read once (they don't change while the page is open)
  const look = useMemo(() => ({ appearance: appearanceOf(), fonts: fontsOf() }), []);
  if (!KEY) return <p className="rt-ck__cardnote" role="status">{copy.payment.card.notSetUp}</p>;
  if (failed) {
    return (
      <div className="rt-ck__cardnote -failed" role="alert">
        <p>{copy.payment.card.failed}</p>
        <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => { setFailed(false); setShown(false); setStripe(loadOnce(true)); setAttempt((n) => n + 1); }}>{copy.payment.card.retry}</button>
      </div>
    );
  }
  return (
    <div className={`rt-ck__card-element${shown ? "" : " -loading"}`}>
      <Elements
        key={`${attempt}:${method}${customerSecret ? ":saved" : ""}`}
        stripe={stripe}
        options={{ mode: "payment", amount: Math.round(amountPence), currency: "gbp", allowedPaymentMethodTypes: [method === "klarna" ? "klarna" : "card"], locale: "en-GB", ...(customerSecret ? { customerSessionClientSecret: customerSecret } : {}), ...look }}
      >
        <Fields ref={ref} onLoadError={() => setFailed(true)} onReady={() => setShown(true)} />
      </Elements>
    </div>
  );
});

// Apple Pay and Google Pay as their own buttons (Stripe's Express Checkout Element, CHK-1): only the ones this device offers, none
// at all elsewhere (`onShown(false)`: the checkout then leaves out the "or" line). A tap first checks the checkout's own form
// (`onCheck`: true opens the wallet, false keeps it shut and shows the form's messages); the wallet's "pay" then books exactly as
// Pay does (`onPay(via)` with this wallet's submit and confirm), paying as a card. `onPay` resolves true once paid, false when it
// wasn't (the wallet then says so).
export function WalletButtons({ amountPence, onCheck, onPay, onShown }) {
  const [stripe] = useState(() => loadOnce());
  const look = useMemo(() => ({ appearance: appearanceOf(), fonts: fontsOf() }), []);
  if (!KEY) return null;
  return (
    <Elements stripe={stripe} options={{ mode: "payment", amount: Math.round(amountPence), currency: "gbp", allowedPaymentMethodTypes: ["card"], locale: "en-GB", ...look }}>
      <Wallets onCheck={onCheck} onPay={onPay} onShown={onShown} />
    </Elements>
  );
}

function Wallets({ onCheck, onPay, onShown }) {
  const stripe = useStripe();
  const elements = useElements();
  return (
    <ExpressCheckoutElement
      id="rt-ck-wallets"
      options={{
        paymentMethods: { applePay: "auto", googlePay: "auto", link: "never", paypal: "never", amazonPay: "never", klarna: "never" },
        buttonType: { applePay: "buy", googlePay: "buy" },
        buttonHeight: 48,
        // one row of at most two (Apple Pay and Google Pay, the only ones on); no `overflow: "never"`, which Stripe refuses with a row
        // limit (QA CHK-2): two buttons in two columns never need its "more" menu
        layout: { maxColumns: 2, maxRows: 1 },
        // the checkout asks for the name, email and billing address itself, and passes them when paying
        emailRequired: false,
        phoneNumberRequired: false,
        billingAddressRequired: false,
      }}
      onReady={({ availablePaymentMethods }) => onShown(Boolean(availablePaymentMethods && Object.values(availablePaymentMethods).some(Boolean)))}
      onClick={(event) => {
        if (onCheck()) event.resolve();
      }}
      onConfirm={async (event) => {
        const via = {
          async submit() {
            const { error } = await elements.submit();
            return { ok: !error, error };
          },
          confirm: (clientSecret, how) => confirmWith(stripe, elements, clientSecret, how),
        };
        const paid = await onPay(via);
        if (!paid) event.paymentFailed({ reason: "fail" });
      }}
    />
  );
}

export default CardPayment;
export const cardPaymentReady = Boolean(KEY);
