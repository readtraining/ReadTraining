"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { account } from "@/data/account";
import { api } from "@/lib/trpc/react";
import { cardExpired, cardExpiry } from "@/lib/cards";
import { appearanceOf, cardPaymentReady, fontsOf, loadOnce } from "@/components/checkout/CardPayment";
import { EmptyState } from "@/components/states/States";
import Toast from "@/components/courses/Toast";
import { Confirm } from "@/components/providerWorkspace/settingsForm";
import Sheet from "@/components/testPrep/runner/Sheet";

const copy = account.payments;
const RETURN_PATH = "/account/payment-methods";

// Payment methods (M4-43, the brief's step 8; plan C1–C2): the learner's saved cards, kept by Stripe on their own Stripe customer
// (API me.cards); we never hold a card number. Each card shows its brand, last 4 digits, expiry and name, with Make default and
// Remove (asked first). "Add a card" opens the name on the card and Stripe's own card field: Stripe saves it without a payment (a
// bank's check shows where the bank asks for one; one that leaves the page comes back here and is finished). The default card is
// the one the checkout's payment form shows first, beside the others saved.
// a bank card in outline, for the empty list
const CARD_ICON = (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h3" /></svg>
);

export default function AccountPayments() {
  const utils = api.useUtils();
  const list = api.me.cards.list.useQuery();
  const setDefault = api.me.cards.setDefault.useMutation();
  const remove = api.me.cards.remove.useMutation();
  const added = api.me.cards.added.useMutation();
  const [announce, setAnnounce] = useState("");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(null); // the card waiting for "Remove this card?"
  const [adding, setAdding] = useState(false);
  const addRef = useRef(null);
  const reload = (msg) => {
    setError("");
    setAnnounce(msg);
    utils.me.cards.list.invalidate();
  };
  const fail = (e) => {
    setAnnounce("");
    setError(e?.message || copy.failed);
  };

  // back from a bank's check that left the page: Stripe says how the card's saving went
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const secret = q.get("setup_intent_client_secret");
    if (!secret) return;
    window.history.replaceState(null, "", RETURN_PATH);
    loadOnce()?.then(async (stripe) => {
      const { setupIntent } = (await stripe?.retrieveSetupIntent(secret)) ?? {};
      if (setupIntent?.status === "succeeded" && typeof setupIntent.payment_method === "string") {
        await added.mutateAsync({ id: setupIntent.payment_method }).catch(() => {});
        reload(copy.added);
      } else fail({ message: copy.notAdded });
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const cards = list.data?.cards ?? null;
  return (
    <div className="rt-acc__stack">
      {/* a done action is said in the site's toast, gone after a few seconds (the list itself shows the change) */}
      <Toast toast={announce ? { message: announce } : null} onDone={() => setAnnounce("")} />
      {error && <p className="rt-acc__notice -critical" role="alert">{error}</p>}
      <section className="rt-acc__card" aria-labelledby="rt-pm-h">
        <div className="rt-acc__cardhead">
          <h2 className="rt-acc__h2" id="rt-pm-h">{copy.heading}</h2>
          {cardPaymentReady && (
            <button type="button" className="button -sm -outline-purple-1 text-purple-1" aria-haspopup="dialog" ref={addRef} onClick={() => setAdding(true)}>{copy.add}</button>
          )}
        </div>
        {list.isError ? (
          <p className="rt-acc__notice -critical" role="alert">{copy.loadFailed}</p>
        ) : cards === null ? (
          <p className="rt-acc__note" aria-busy="true">{copy.loading}</p>
        ) : cards.length ? (
          <ul className="rt-acc__cards">
            {cards.map((c) => {
              const expired = cardExpired(c);
              const name = `${c.brand} ending ${c.last4}`;
              // every saved card looks the same; the default one carries only its "Default" badge (a highlight would read as chosen)
              return (
                <li key={c.id}>
                  <span className="rt-acc__cardmark" aria-hidden="true">{{ Visa: "VISA", Mastercard: "MC", "American Express": "AMEX" }[c.brand] || "CARD"}</span>
                  <div className="rt-acc__cardinfo">
                    <b>{name}</b>
                    <span>{(expired ? copy.expired : copy.expires).replace("{date}", cardExpiry(c))}{c.name ? ` · ${c.name}` : ""}</span>
                  </div>
                  <div className="rt-acc__cardactions">
                    {c.isDefault ? (
                      <span className="rt-pill rt-acc__status -confirmed">{copy.default}</span>
                    ) : (
                      <button type="button" className="fb-textlink rt-biz__linkbtn" disabled={setDefault.isPending}
                        onClick={() => setDefault.mutateAsync({ id: c.id }).then(() => reload(copy.madeDefault.replace("{card}", name)), fail)}>
                        {copy.makeDefault}<span className="rt-sr"> {name}</span>
                      </button>
                    )}
                    {/* the bin, as the basket's lines and the workspace's rows remove things: its name for screen readers, "Remove"
                        on hover; it asks first */}
                    <button type="button" className="rt-bk__icon -danger" title={copy.remove} aria-haspopup="dialog" onClick={() => setRemoving(c)}><i className="icon-bin" aria-hidden="true"></i><span className="rt-sr">{copy.remove} {name}</span></button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          // nothing saved: a quiet card icon and one line (Add a card is in the card's head; the checkout offers to save one)
          <EmptyState inCard icon={CARD_ICON} title={copy.none} />
        )}
      </section>
      <Confirm
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={copy.removeTitle}
        text={removing ? copy.removeText.replace("{card}", `${removing.brand} ending ${removing.last4}`) : ""}
        confirmLabel={copy.removeConfirm}
        danger
        onConfirm={() => {
          const c = removing;
          setRemoving(null);
          remove.mutateAsync({ id: c.id }).then(() => reload(copy.removed.replace("{last4}", c.last4)), fail);
        }}
      />
      <Sheet open={adding} onClose={() => setAdding(false)} title={copy.addTitle} closeLabel="Close" fallbackFocus={addRef} description={copy.addLead}>
        {adding && <AddCard onDone={() => { setAdding(false); reload(copy.added); }} onCancel={() => setAdding(false)} />}
      </Sheet>
    </div>
  );
}

// "Add a card": the name on the card (ours) and Stripe's own card field, saved by Stripe without a payment
function AddCard({ onDone, onCancel }) {
  const stripe = useMemo(() => loadOnce(), []);
  const look = useMemo(() => ({ appearance: appearanceOf(), fonts: fontsOf() }), []);
  return (
    // on-session, as the server's SetupIntent is (me.cards.setup): a saved card is used at checkout with the learner there, and Stripe
    // confirms only when the form and the SetupIntent say the same (QA 43-1; the form's own default is off-session)
    <Elements stripe={stripe} options={{ mode: "setup", currency: "gbp", setupFutureUsage: "on_session", allowedPaymentMethodTypes: ["card"], locale: "en-GB", ...look }}>
      <AddCardForm onDone={onDone} onCancel={onCancel} />
    </Elements>
  );
}

function AddCardForm({ onDone, onCancel }) {
  const stripe = useStripe();
  const elements = useElements();
  const setup = api.me.cards.setup.useMutation();
  const added = api.me.cards.added.useMutation();
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const nameRef = useRef(null);
  const submit = async (e) => {
    e.preventDefault();
    if (busy || !stripe || !elements) return;
    setError("");
    const n = name.trim();
    setNameError(n ? "" : copy.nameMissing);
    const { error: fields } = await elements.submit();
    if (!n) return nameRef.current?.focus();
    if (fields) return;
    setBusy(true);
    try {
      const { clientSecret } = await setup.mutateAsync();
      const { error: refused, setupIntent } = await stripe.confirmSetup({
        elements,
        clientSecret,
        // the name on the card, and a UK card's country (the form asks for no country); shown at checkout from then on
        confirmParams: { return_url: `${window.location.origin}${RETURN_PATH}`, payment_method_data: { billing_details: { name: n, address: { country: "GB" } }, allow_redisplay: "always" } },
        redirect: "if_required",
      });
      if (refused) throw refused;
      if (typeof setupIntent?.payment_method === "string") await added.mutateAsync({ id: setupIntent.payment_method });
      onDone();
    } catch (err) {
      // a card refused or a field Stripe flags: Stripe's words, written for the learner; anything else our own (QA 43-1)
      setError(err?.type === "card_error" || err?.type === "validation_error" ? err.message || copy.notAdded : copy.notAdded);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} noValidate className="rt-acc__form">
      <div className="rt-field">
        <label htmlFor="rt-card-name">{copy.nameLabel}</label>
        {nameError && <p className="rt-q__err" id="rt-card-name-e"><span className="rt-sr">Error: </span>{nameError}</p>}
        <input id="rt-card-name" ref={nameRef} type="text" autoComplete="cc-name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={nameError ? true : undefined} aria-describedby={nameError ? "rt-card-name-e" : undefined} />
      </div>
      {/* Stripe's own secure card field: what is typed there never reaches our site */}
      <PaymentElement options={{ layout: "tabs", wallets: { applePay: "never", googlePay: "never", link: "never" }, fields: { billingDetails: { name: "never", address: { country: "never" } } } }} />
      {error && <p className="rt-acc__notice -critical" role="alert">{error}</p>}
      {/* the site's pop-up button row: on the right, Save card last (first in the markup) */}
      <div className="rt-pws-set__actions">
        <button type="submit" className="button -md -purple-1 text-white" disabled={busy || !stripe} aria-busy={busy}>{busy ? copy.saving : copy.save}</button>
        <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
