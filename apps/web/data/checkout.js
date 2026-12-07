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
      roleHint: "Your job title at the company, like Office manager.",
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
    // signed in: the email is the account's own (the booking belongs to it)
    accountEmail: "This is your account's email. You can change it in Account settings.",
  },
  address: { title: "Billing address", country: "United Kingdom", streetHint: "Include a flat or unit number, like Flat 2, 10 High Street." },
  delegates: {
    title: "Who is attending",
    text: "Enter each person who will attend. The training provider sends joining instructions to each of them, and their certificate is in their name.",
    // the brief's "Copy From Billing Details": the billing name, email and phone into one block
    copy: "Copy from billing details",
  },
  payment: {
    title: "Payment",
    // the card form (components/checkout/CardPayment.jsx: Stripe's own secure fields); Klarna joins it with M4-52
    card: {
      failed: "Card payment couldn't load. Check your connection, or turn off anything blocking it, then try again.",
      retry: "Try again",
      notSetUp: "Card payments aren't set up on this copy of the site yet.",
    },
    wallet: "Use my wallet balance ({amount})",
    walletAll: "Your wallet covers the whole order. Nothing else to pay.",
    walletPart: "{used} from your wallet. Pay the remaining {rest} below.",
    declined: "Your card was declined. Check the details or try another card.",
    failed: "We could not take your payment. Nothing has been charged. Please try again, or call us.",
    // the booking was cancelled after too many declined cards (M4-29): the next Pay starts a fresh one
    tooManyDeclines: "Too many cards were declined for this booking, so it was cancelled. Nothing has been charged. Check your card details, then press Pay to try again.",
  },
  // the brief's one sentence before paying (components/checkout/TermsSentence.jsx): ReadTraining's terms, then each provider's
  terms: { before: "By booking you accept", ours: { label: "ReadTraining's terms", href: "/terms-and-conditions" }, and: "and", theirs: "{name}'s terms", termsOf: "the terms of", newTab: "(opens in a new tab)" },
  pay: "Pay",
  complete: "Complete booking", // when the wallet covers the whole order
  paying: "Paying",
  trust: ["No booking fee", "Approved providers only"],

  // nothing ready to pay for: arrived without a basket, or with something still to finish there
  empty: { title: "There is nothing to pay for yet", text: "Choose your courses and dates in your basket first.", cta: { label: "Go to your basket", href: BASKET_HREF } },
  unfinished: { title: "Finish your basket first", text: "Some of the courses you ticked still need a date or a choice, or have a date the provider changed. Your basket shows what is left.", cta: { label: "Back to basket", href: BASKET_HREF } },

  confirmation: {
    title: "Booking confirmed",
    reference: "Your booking reference",
    sent: "We have sent a confirmation to {email}.",
    next: {
      title: "What happens next",
      steps: [
        "The training provider emails each delegate their joining instructions before the course.",
        "Bring photo ID on the day, plus anything the joining instructions ask for.",
        "To move to another date or cancel, the training provider’s terms apply: they are linked from your booking.",
      ],
    },
    actions: [
      { label: "View in my account", href: "/account/bookings/{ref}", primary: true },
      { label: "Find more courses", href: CATALOGUE_HREF },
      { label: "Visit the Help Centre", href: "/help-centre" },
    ],
    // the same return page when the payment did not go through (a declined card, Klarna not approved, the bank's check failed)
    failed: {
      title: "Payment not completed",
      text: "Nothing has been charged and your booking has not been made. Your basket is saved, so you can try again or pay another way.",
      actions: [
        { label: "Try again", href: CHECKOUT_HREF, primary: true },
        { label: "Back to basket", href: BASKET_HREF },
        { label: "Contact us", href: "/contact-us" },
      ],
    },
    none: { title: "No recent booking to show", text: "Your confirmation email has the details of your booking.", cta: { label: "Find courses", href: CATALOGUE_HREF } },
  },
};
