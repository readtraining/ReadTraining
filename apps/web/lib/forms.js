import { topBar } from "@/data/home";
import { startCheckout } from "@/lib/checkout";
import { sendEnquiry } from "@/lib/enquiries";
import { payLinkSend } from "@/lib/payLink";
import { dateChoiceSend } from "@/lib/dateChoice";
import { getHumanCheck } from "@/lib/humanCheck";

// The website's public forms, and whether each one really sends yet. This is the ONE switch for each form:
// - `send: null`: not ready. The form is never shown: <FormGate> shows the "coming soon" panel in its place (or nothing,
//   for `hidden` forms), with the real phone and email so a visitor always has a next step.
// - `send: <function>`: ready. <FormGate> shows the form. The function must call the server, through an API procedure built
//   on publicFormProcedure (apps/api/src/trpc/trpc.mts: the Turnstile check and a per-connection limit), and return what the
//   server confirmed, e.g. { reference }. A form never makes up a reference and never shows success the server didn't confirm.
// So the day a form's endpoint exists, put its function here: the "coming soon" goes away everywhere that form is used.
// scripts/check-forms.mjs (run in CI with the typecheck) fails the build on a made-up reference, a simulated send, or a public
// form that doesn't go through <FormGate>.
// A panel's `text` names the email address once, as "{email}" (shown as its link); a text without it gets "Or email …" after it.
export const FORMS = {
  // Pay (M4-26, API checkout.start): on where online booking is (development and Preview, then the live site at launch: M4-27,
  // NEXT_PUBLIC_ONLINE_BOOKING in next.config.ts); elsewhere the "coming soon" panel
  checkout: { send: process.env.NEXT_PUBLIC_ONLINE_BOOKING === "on" ? startCheckout : null, title: "Online booking is coming soon", text: "To book a place now, call us or email {email} and we’ll arrange it for you." },
  // a payment link's pay page (M5-38, API checkout.payLink): with online booking (decision E), so off on the live site until launch
  payLink: { send: process.env.NEXT_PUBLIC_ONLINE_BOOKING === "on" ? payLinkSend : null, title: "Paying by link is coming soon", text: "To pay for your booking now, call us or email {email} and we’ll arrange it for you." },
  // a cancelled date's choice page (M5-41, API checkout.dateChoice): on everywhere, as it refunds a booking already paid
  dateChoice: { send: dateChoiceSend, title: "Choosing online is coming soon", text: "To choose a refund or another date now, call us or email {email} and we’ll arrange it." },
  contact: { send: null, title: "Our contact form is coming soon", text: "In the meantime, call us or email {email} and we’ll get back to you." },
  // the team training enquiry (M5-29): /quote, the course page's pop-up and the home page's band.
  quote: { send: sendEnquiry, title: "Online quotes are coming soon", text: "For a group or team quote now, call us or email {email} with the course, the number of people and where." },
  jobs: { send: null, title: "Online applications are coming soon", text: "To register your interest now, email {email} with your name, phone number and SIA licence details." },
  hseTest: { send: null, title: "Online test booking is coming soon", text: "To book your CITB HS&E test now, call us or email {email} with your preferred centre and dates." },
  licence: { send: null, title: "Online applications are coming soon", text: "For help with your licence or card now, call us or email {email}." },
  certificate: { send: null, title: "Certificate checks are coming soon", text: "To confirm a certificate now, email {email} with the certificate number and the holder’s full name." },
  // the provider settings that have no server yet (VAT number, email addresses, questions and answers, integrations)
  providerSettings: { send: null, title: "This setting is coming soon", text: "To set it up now, call or WhatsApp us." },
  // the Business account's Team page (signed in, not public): inviting and removing colleagues
  businessTeam: { send: null, title: "Adding colleagues here is coming soon", text: "To give a colleague access to your Business account, or remove someone, call or WhatsApp us." },
  // hidden while not ready (a "coming soon" in these places would only get in the way)
  newsletter: { send: null, hidden: true },
  testReview: { send: null, hidden: true },
  testComment: { send: null, hidden: true },
};

export const formReady = (key) => typeof FORMS[key]?.send === "function";

// A link to the contact form with its topic chosen (/contact-us?topic=…#contact-form). While the form is switched off it is
// the contact page's ways to reach us (phone, WhatsApp and email, beside the "coming soon" panel), so no link leads to a form
// that isn't there; switched on, every such link opens the form again.
// `more`: other details the form fills in (e.g. { reference }); left out while the form is off
export const contactHref = (topic, more = {}) => {
  if (!formReady("contact")) return "/contact-us#rt-contact-channels-h";
  const q = new URLSearchParams({ ...(topic ? { topic } : {}), ...more }).toString();
  return `/contact-us${q ? `?${q}` : ""}#contact-form`;
};

// Sends a ready form, with a fresh Turnstile token (`humanCheck`). Only ever called from a form <FormGate> showed, so its
// `send` exists.
export const sendForm = async (key, data) => FORMS[key].send({ ...data, humanCheck: await getHumanCheck() });

// The real ways to reach us (data/home topBar), for the "coming soon" panels
export const CONTACT = { phone: topBar.phone, phoneHref: topBar.phoneHref, whatsappHref: topBar.whatsapp.href, email: topBar.email };
