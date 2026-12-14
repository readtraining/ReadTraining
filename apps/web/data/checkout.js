import { topBar } from "@/data/home";
import { BASKET_HREF, CATALOGUE_HREF, CHECKOUT_HREF } from "@/lib/routes";

// The checkout (/checkout) and the booking confirmation (/checkout/confirmation). One page, as the client's current site
// and the large booking sites do it: your details (individual or business), the billing address, the delegates for
// each place, then payment, beside the order summary. The menu is left out so nothing pulls people away mid-payment. Our own wording.

export const checkout = {
  title: "Checkout",
  back: { label: "Back to basket", href: BASKET_HREF },
  secure: "Secure checkout",
  help: { label: "Need help?", phone: topBar.phone },

  details: {
    title: "Your details",
    // the brief's tick box: only then the company's name, the booker's role and the company's size (plan B3)
    company: {
      tick: "I am booking for a company",
      name: "Company name",
      role: "Your role",
      size: "Company size",
      sizePick: "Choose a size",
      sizes: [
        { value: "1-9", label: "1 to 9 people" },
        { value: "10-49", label: "10 to 49 people" },
        { value: "50-249", label: "50 to 249 people" },
        { value: "250+", label: "250 or more people" },
      ],
    },
    // signed out: the details can come from an account (back to the checkout after logging in, the basket kept)
    signIn: { before: "Have an account?", link: "Log in", after: "and we'll fill this in." },
  },
  address: { title: "Billing address", country: "United Kingdom", streetHint: "Include a flat or unit number, like Flat 2, 10 High Street." },
  delegates: {
    title: "Who is attending",
    text: "Enter each person who will attend. We email each of them their joining instructions as soon as the booking is paid, and their certificate is in their name.",
    // the brief's "Copy From Billing Details": the billing name, email and phone into one block
    copy: "Copy from billing details",
    // SIA first aid, asked for each learner on an SIA classroom course whose package doesn't include it (decided 12 Dec 2026): the
    // learner's own declaration, kept with the booking so the provider knows who needs first aid (the provider checks the certificate)
    firstAid: {
      title: "First aid for this SIA course",
      rule: "Each learner needs an Emergency First Aid at Work certificate (or equivalent) before the course starts. Its practical parts must have been taken face to face, and it must stay valid for at least 12 months from the course start. Bring the original: the provider checks it.",
      legend: "First aid",
      // each learner's answer, given in the basket (decided 14 Dec 2026)
      have: "Has a valid certificate",
      need: "Still needs one: take Emergency First Aid at Work before this course starts",
      bought: (each) => `Emergency First Aid at Work added (${each}): the provider arranges its date with them`,
      change: "Change in basket",
      boughtAll: (n, each, total) => `${n} × Emergency First Aid at Work at ${each}: ${total}, in your total. The provider arranges each date with the learner.`,
      noneNeed: "Every learner has a valid certificate.",
      needNote: "Learners who still need one must take Emergency First Aid at Work before this course starts.",
      findCourse: "Find Emergency First Aid at Work",
    },
  },
  payment: {
    title: "Payment",
    // where Klarna is offered (M4-52), the way of paying is chosen first; Stripe's form below then shows that one way
    ways: {
      legend: "How would you like to pay?",
      card: { title: "Card", text: "Debit or credit card" },
      klarna: { title: "Klarna", text: "Pay in 3 interest-free instalments" },
    },
    // under the Apple Pay / Google Pay buttons (only where the device offers one), before the card or the Card / Klarna choice
    or: { card: "Or pay by card", cardKlarna: "Or pay by card or Klarna" },
    // the payment form (components/checkout/CardPayment.jsx: Stripe's own secure fields)
    card: {
      failed: "Card payment couldn't load. Check your connection, or turn off anything blocking it, then try again.",
      retry: "Try again",
      notSetUp: "Card payments aren't set up on this copy of the site yet.",
    },
    wallet: "Use my wallet balance ({amount})",
    walletAll: "Your wallet covers the whole order. Nothing else to pay.",
    walletPart: "{used} from your wallet. Pay the remaining {rest} below.",
    declined: "Your card was declined. Check the details or try another card.",
    unreachable: "We couldn't reach ReadTraining to start your payment. Nothing has been charged. Check your connection, then press Pay again.",
    failed: "We could not take your payment. Nothing has been charged. Please try again, or call us.",
    // the booking was cancelled after too many declined cards (M4-29): the next Pay starts a fresh one
    // after the 4th declined card on one booking (the 5th cancels it: MAX_DECLINES)
    lastTry: "If one more card is declined, this booking will be cancelled and you'll need to start again.",
    tooManyDeclines: "Too many cards were declined for this booking, so it was cancelled. Nothing has been charged. Check your card details, then press Pay to try again.",
  },
  // the brief's one sentence before paying (components/checkout/TermsSentence.jsx): ReadTraining's terms, then each provider's
  terms: { before: "By booking you accept", ours: { label: "ReadTraining's terms", href: "/terms-and-conditions" }, and: "and", theirs: "{name}'s terms", termsOf: "the terms of", newTab: "(opens in a new tab)" },
  pay: "Pay",
  complete: "Complete booking", // when the wallet covers the whole order
  covered: "Covered by ReadTraining", // 1p–29p left to pay, too little for a card (M16)
  paying: "Paying",
  updating: "Updating the total…",
  trust: ["No booking fee", "Approved providers only"],

  // nothing ready to pay for: arrived without a basket, or with something still to finish there
  empty: { title: "There is nothing to pay for yet", text: "Choose your courses and dates in your basket first.", cta: { label: "Go to your basket", href: BASKET_HREF } },
  unfinished: { title: "Finish your basket first", text: "Some of the courses you ticked still need a date or a choice, or have a date the provider changed. Your basket shows what is left.", cta: { label: "Back to basket", href: BASKET_HREF } },

  confirmation: {
    title: "Booking confirmed",
    checking: "Checking your booking…",
    reference: "Your booking reference",
    // until the booking email exists (M4-37), the page doesn't say one was sent
    keep: "Keep this reference: you'll need it if you contact us or the training provider about this booking.",
    paid: { card: "Paid by card", klarna: "Paid with Klarna", wallet: "Paid from your wallet", total: "Total paid", nothing: "Nothing to pay" },
    // booked without signing in (M4-55): the booking is saved to an account for the email; a link to set its password goes there
    account: {
      title: "Your booking is saved to an account",
      text: "We saved this booking to a ReadTraining account for the email you booked with. Set a password to log in and see your bookings.",
      button: "Email me a link to set my password",
      sending: "Sending…",
      sent: "We’ve sent a link to {email}. It works once, for 24 hours.",
    },
    // Stripe has taken the card but its word (the webhook) isn't here yet
    confirming: {
      title: "Confirming your payment…",
      text: "This usually takes a few seconds. Please keep this page open.",
      slow: "This is taking longer than usual. You don't need to pay again: if your payment went through, your booking is confirmed or refunded in full. You can close this page and contact us with your reference.",
    },
    next: {
      title: "What happens next",
      steps: [
        "We email each delegate their joining instructions as soon as the booking is paid.",
        "Bring photo ID on the day, plus anything the joining instructions ask for.",
        "To move to another date or cancel, the training provider’s terms apply: they are linked from your booking.",
      ],
    },
    // no "View in my account" until the account's bookings are real (M4-41/42; today they are demo records: QA 33-1)
    actions: [
      { label: "Find more courses", href: CATALOGUE_HREF, primary: true },
      { label: "Visit the Help Centre", href: "/help-centre" },
    ],
    // the payment didn't go through (a bank's check failed and Stripe sent the learner back, or the booking ended): M4-34
    failed: {
      title: "Payment not completed",
      text: "Your payment didn't go through. Nothing was booked and nothing has been charged. Your basket is saved, so you can try again.",
      // the booking's time to pay ran out (not a refused card): in the rare case the money was taken anyway, it is booked or refunded
      unsure: "Your payment wasn't completed in time, so nothing was booked. If your card was charged, we'll book your place or refund you in full within a day. Your basket is saved, so you can try again.",
      actions: [
        { label: "Try again", href: CHECKOUT_HREF, primary: true },
        { label: "Back to basket", href: BASKET_HREF },
        { label: "Contact us", href: "/contact-us" },
      ],
    },
    // paid after the last place had gone (plan M15): refunded in full at once
    refunded: {
      title: "Payment refunded",
      text: "The last place went before your payment came through, so nothing was booked and we refunded the full amount to your card. Refunds usually show within 5 to 10 working days.",
      actions: [
        { label: "Choose another date", href: BASKET_HREF, primary: true },
        { label: "Contact us", href: "/contact-us" },
      ],
    },
    none: { title: "No booking to show", text: "Open the link from your booking, or sign in to the account you booked with.", cta: { label: "Find courses", href: CATALOGUE_HREF } },
    notFound: { title: "We can’t find this booking", text: "Check the link, or sign in to the account you booked with.", failed: "We couldn’t load your booking just now. Check your connection, then reload this page.", cta: { label: "Find courses", href: CATALOGUE_HREF } },
  },
};
