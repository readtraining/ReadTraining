"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContextElement } from "@/context/Context";
import { basket as basketCopy } from "@/data/basket";
import { checkout as copy } from "@/data/checkout";
import { basketIssues, bookingSteps, firstAidAnswers, isSelected, lineKey, lineParts, modeLabel } from "@/lib/basket";
import { MAX_DECLINES, STRIPE_MINIMUM_PENCE, confirmationHref, validPostcode } from "@/lib/checkout";
import { attemptFor, countDecline, forgetAttempt, forgetDetails, keepDetails, openAttempt, readDetails, useOwnAttempt } from "@/lib/checkoutAttempt";
import { includesNote } from "@/lib/packages";
import CardPayment, { WalletButtons, cardPaymentReady } from "./CardPayment";
import TermsSentence from "./TermsSentence";
import { sendForm } from "@/lib/forms";
import { formatDateRange, formatPrice } from "@/lib/format";
import BasketSteps from "@/components/basket/BasketSteps";
import CheckoutSummary, { CheckoutMiniSummary } from "./CheckoutSummary";
import { couponInput, linePrice, quoteLineOf, serverIssues, summaryOf } from "@/lib/quoteLines";
import { useQuote } from "@/lib/useQuote";
import { focusFirstError } from "@/lib/focusFirstError";
import { EmptyState } from "@/components/states/States";
import FormGate from "@/components/forms/FormGate";
import { useMe } from "@/lib/useMe";
import { api } from "@/lib/trpc/react";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { AUTH_ROUTES, BASKET_HREF, CHECKOUT_HREF } from "@/lib/routes";
import Button from "@/components/common/Button";

const FORM_ID = "rt-ck-form";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// no card fields: the card is typed into Stripe's own secure fields (CardPayment), never into this form. The billing address is the
// brief's street, town and postcode (one street line, as Account settings and the order keep it)
// `company` is the brief's "I am booking for a company" tick box: only then are the company's name, the booker's role and its size
// asked for and sent (plan B3)
const EMPTY = { company: false, companyName: "", companyRole: "", companySize: "", firstName: "", lastName: "", email: "", phone: "", line1: "", city: "", postcode: "" };
// what a signed-in learner's account gives the form (API me.get): their name, email, phone and address
const fromAccount = (me) => ({ firstName: me.profile?.firstName || "", lastName: me.profile?.lastName || "", phone: me.profile?.phone || "", line1: me.profile?.street || "", city: me.profile?.city || "", postcode: me.profile?.postcode || "" });
// one learner per place (the brief, plan B6): their own name, email and phone, all required (certificates need them; joining
// instructions and Skill Saver go by the email)
const NO_DELEGATE = { firstName: "", lastName: "", email: "", phone: "" };
// the basket's answer for the whole line (asked on the course page or in the basket) starts each learner's: "add" is an old "need"
const digits = (v) => v.replace(/\D/g, "");
const when = (item) => (item.mode === "ondemand" ? item.time : formatDateRange(item.date, item.endDate));
const where = (item) => (item.venue ? `${item.venue}, ${item.city}` : modeLabel(item.mode));

// What a refused Pay says (QA 26-3): the server's own words, never its raw checking output. A refusal of a field (the server checks
// the same rules as this page) gives that field's message; anything else that isn't a sentence gives a plain one.
const PLAIN = "Please check your details and try again.";
function plainReason(err) {
  const z = err?.data?.zodError;
  if (z) return [...(z.formErrors ?? []), ...Object.values(z.fieldErrors ?? {}).flat()].find((m) => typeof m === "string" && !m.startsWith("[")) || PLAIN;
  const m = typeof err?.message === "string" ? err.message.trim() : "";
  // our server couldn't be reached (no answer at all): the browser's own words ("Failed to fetch") are never shown (QA FT-3)
  if (!err?.data && /fetch|network|load failed/i.test(m)) return copy.payment.unreachable;
  return m && !m.startsWith("[") && !m.startsWith("{") ? m : PLAIN;
}

function validate(v, delegateList, delegates) {
  const e = {};
  if (!v.firstName.trim()) e.firstName = "Enter your first name.";
  if (!v.lastName.trim()) e.lastName = "Enter your last name.";
  if (!v.email.trim()) e.email = "Enter your email address.";
  else if (!EMAIL_RE.test(v.email.trim())) e.email = "Enter an email address in the correct format, like name@example.com.";
  if (digits(v.phone).length < 10) e.phone = "Enter a phone number, like 07700 900 982.";
  if (v.company) {
    if (!v.companyName.trim()) e.companyName = "Enter your company name.";
    if (!v.companyRole.trim()) e.companyRole = "Enter your role at the company.";
    if (!v.companySize) e.companySize = "Choose the company's size.";
  }
  if (!v.line1.trim()) e.line1 = "Enter your street address.";
  if (!v.city.trim()) e.city = "Enter your town or city.";
  if (!v.postcode.trim()) e.postcode = "Enter your postcode.";
  else if (!validPostcode(v.postcode)) e.postcode = "Enter a real postcode, like SW1A 1AA.";
  const seen = new Map(); // a course line's learners' emails: one person can't take two places on one date
  // short words: the field's own block already names the delegate and the course
  delegateList.forEach(({ key, date }) => {
    const d = { ...NO_DELEGATE, ...delegates[key] };
    if (!d.firstName.trim()) e[`d-${key}-firstName`] = "Enter a first name.";
    if (!d.lastName.trim()) e[`d-${key}-lastName`] = "Enter a last name.";
    const email = d.email.trim().toLowerCase();
    if (!email) e[`d-${key}-email`] = "Enter an email address.";
    else if (!EMAIL_RE.test(email)) e[`d-${key}-email`] = "Enter an email address in the correct format, like name@example.com.";
    else if (seen.get(date)?.has(email)) e[`d-${key}-email`] = "Each place on this date needs a different person. Use another email.";
    else seen.set(date, new Set([...(seen.get(date) ?? []), email]));
    if (digits(d.phone).length < 10) e[`d-${key}-phone`] = "Enter a phone number, like 07700 900 982.";
  });
  return e;
}

// The checkout: the booking steps (Pay securely is the current one), then the form in cards (your details, billing address, who is
// attending, payment) beside the order summary. Only the courses ticked in the basket are booked; arriving with nothing ready to pay
// for sends people back to the basket. The GOV.UK form patterns, as the contact form: labels above the fields, "(optional)",
// checked on submit, a message under each field (the first field with one gets the focus) and
// "Error: " in the page title. Every figure is the server's price quote (lib/useQuote.js), with the promo code applied in the basket.
// Pay (M4-26): the server starts the payment (lib/checkout.js startCheckout, through the form's switch in lib/forms.js, "coming soon"
// until M4-27): it saves the booking, holds its places and makes Stripe's payment, which the card form then confirms. A declined
// card keeps everything entered and the same payment (Pay again tries again); a basket changed since starts a new one in place of
// the old. On success the booking's reference is kept for the confirmation page, the booked courses leave the basket and the
// confirmation opens. Wallet credit (M4-44) is the learner's real wallet, ticked under Payment and spent by the server.
function CheckoutForm() {
  const router = useRouter();
  const { cartCourses, setCartCourses } = useContextElement();
  const [ready, setReady] = useState(false);
  const [promo, setPromo] = useState(null); // the promo code applied in the basket (the server says what it takes off)
  const [values, setValues] = useState(EMPTY);
  const [delegates, setDelegates] = useState({});
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState("idle"); // idle | paying | declined | failed | done
  const [payMessage, setPayMessage] = useState(""); // the server's or Stripe's reason, when it gave one
  const formRef = useRef(null);
  const payErrorRef = useRef(null);
  const payingRef = useRef(false); // a press of Pay being handled (set before anything is awaited)
  const baseTitle = useRef("");

  // Klarna or a bank's check takes the browser away mid-Pay; Back brings this page out of the browser's memory exactly as it
  // was left, still "Paying". Pay works again (the same details continue the same booking, so no place is held twice)
  useEffect(() => {
    const back = (e) => {
      if (!e.persisted) return;
      payingRef.current = false;
      setStatus((s) => (s === "paying" ? "idle" : s));
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  // what was typed before in this tab (a failed card or Klarna check sent them back): restored once, then kept as it changes
  const restored = useRef(false);
  useEffect(() => {
    try {
      setPromo(window.sessionStorage.getItem("rt-promo") || null);
    } catch {}
    const saved = readDetails();
    if (saved?.values) setValues((v) => ({ ...v, ...saved.values }));
    if (saved?.delegates) setDelegates(saved.delegates);
    restored.current = true;
    setReady(true);
  }, []);
  useEffect(() => {
    if (restored.current && status !== "done") keepDetails({ values, delegates });
  }, [values, delegates]); // eslint-disable-line react-hooks/exhaustive-deps -- kept on each change of what was typed
  useEffect(() => {
    if (!baseTitle.current) baseTitle.current = document.title.replace(/^Error: /, "");
    document.title = Object.keys(errors).length ? `Error: ${baseTitle.current}` : baseTitle.current;
  }, [errors]);

  // ---- the billing details from the account (M4-22, the brief: "filled in from the account") ----
  // Signed in: the empty fields are filled in once from the account, never over what has been typed; the email is the account's
  // own (read only: the booking, its confirmation and receipt belong to that account, plan B2). Signed out: empty, with Log in.
  const me = useMe();
  const account = me.person ? me.data : null;
  const filled = useRef(null); // the account the form was filled from
  useEffect(() => {
    if (!account || filled.current === account.id) return;
    filled.current = account.id;
    const given = fromAccount(account);
    setValues((v) => {
      const next = { ...v, email: account.email };
      for (const k of Object.keys(given)) if (!String(v[k] ?? "").trim() && given[k]) next[k] = given[k];
      return next;
    });
  }, [account]);
  const emailLocked = Boolean(account?.email);
  // signed in, the email is always the account's: what the tab kept from before (restored after the account had filled the form,
  // or kept while the account was still loading) never leaves the locked field empty or on another address
  useEffect(() => {
    if (account?.email && values.email !== account.email) setValues((v) => ({ ...v, email: account.email }));
  }, [account?.email, values.email]);
  // a signed-in learner with exactly one business account: ticking fills in its name (when the field is still empty)
  const businesses = (account?.identities || []).filter((i) => i.kind === "business" && i.name && i.status !== "rejected");
  const tickCompany = (on) => setValues((v) => ({ ...v, company: on, companyName: on && !v.companyName.trim() && businesses.length === 1 ? businesses[0].name : v.companyName }));

  const lines = useMemo(() => cartCourses.filter(isSelected), [cartCourses]);
  // every figure is the server's (API checkout.quote): the ticked lines, the code applied in the basket and, signed in, Skill Saver
  const priced = useQuote(cartCourses, promo);
  const sums = summaryOf(priced.quote);
  const total = sums?.total ?? 0;
  // wallet credit (M4-44, plan W1–W6): a signed-in learner with a balance can tick "Use my wallet balance"; it pays for all of the
  // booking or part of it, the card the rest. The server takes it from the wallet itself at Pay (checkout.start), never this figure,
  // and refuses if the balance changed since it was shown here.
  const signedInId = account?.id ?? null;
  // the credit this tab's own unfinished attempt holds (a card declined in it) counts as available: Pay uses it again (QA AR-5)
  const own = useOwnAttempt();
  const wallet = api.me.wallet.get.useQuery({ own }, { enabled: Boolean(signedInId) });
  const balancePence = signedInId ? (wallet.data?.balancePence ?? 0) + (wallet.data?.ownHeldPence ?? 0) : 0;
  const [useWallet, setUseWallet] = useState(false);
  const totalPence = Math.round(total * 100);
  const walletPence = useWallet && balancePence > 0 ? Math.min(balancePence, totalPence) : 0;
  // 1p–29p left: Stripe can't charge it, so Read Training covers it and nothing is asked of the card (as the server books it, M16)
  const leftPence = totalPence - walletPence;
  const coveredPence = leftPence > 0 && leftPence < STRIPE_MINIMUM_PENCE ? leftPence : 0;
  const payPence = leftPence - coveredPence;
  const payable = payPence / 100;
  // the card (Stripe's Payment Element, with Apple Pay and Google Pay as their own buttons above it); nothing to pay (a 100% discount, or the wallet) is booked without it
  const method = payPence === 0 ? "none" : "card";
  const cardRef = useRef(null);
  // Klarna ("Pay in 3", M4-52) beside the card where the server offers it for this amount (the quote's payLater): chosen with our own
  // choice above Stripe's form, which then shows that one way; Pay makes Stripe's payment for the same one (QA 52-1);
  // Stripe's form goes to Pay (its own fee, and Stripe's payment for that way only)
  const klarnaOffered = Boolean(sums?.payLater && payable >= sums.payLater.min && payable <= sums.payLater.max);
  const [chosen, setChosen] = useState("card");
  const payWith = klarnaOffered && chosen === "klarna" ? "klarna" : "card";
  // no saved cards at checkout (decided 14 Dec 2026: card, Klarna, Apple Pay and Google Pay only); Account › Payment methods stays.
  // Apple Pay / Google Pay buttons this device offers (none: the "or" line is left out)
  const [walletButtons, setWalletButtons] = useState(false);
  // something to finish in the basket first: its own (a date, a package, first aid) or a line the server can't sell now
  // a ticked line the server didn't price (past the 50 one quote reads) stops Pay too, as it stops the basket's Proceed: never left
  // out of the total
  // what stops it, course by course (the basket's own, then the server's reason: full, someone paying for the last place…), so the
  // panel below says the real reason (QA 32-1)
  const issues = [...basketIssues(lines), ...serverIssues(lines, priced, basketCopy.quote)];
  const unfinished = issues.length > 0 || Boolean(priced.quote && !priced.quote.ready);
  // one entry per place: { key, n, title, first } (first = the first delegate on that course, who can be "me")
  // the places priced (the server's, else the basket's own limit for the line), never the raw saved number
  const placesOf = (item) => linePrice(priced.lineOf(item))?.quantity ?? lineParts(item).quantity;
  // `firstAid`: this line's learners each answer the SIA first aid question (the server's quote decides it: QuoteLine.firstAid); the
  // answers are the basket's, one per learner in order (`answer`, decided 14 Dec 2026), shown here and sent with Pay
  const asksFirstAid = (item) => Boolean(priced.lineOf(item)?.firstAid);
  const delegateList = useMemo(() => lines.flatMap((item) => Array.from({ length: placesOf(item) }, (_, i) => ({ key: `${lineKey(item)}:${i}`, line: lineKey(item), date: item.sessionId || lineKey(item), n: i + 1, title: item.title, firstAid: asksFirstAid(item), answer: firstAidAnswers(item)[i] }))), [lines, priced.quote]);


  const set = (k, format) => (e) => {
    const value = format ? format(e.target.value) : e.target.value;
    setValues((v) => ({ ...v, [k]: value }));
  };
  const setDelegate = (key, patch) => setDelegates((all) => ({ ...all, [key]: { ...NO_DELEGATE, ...all[key], ...patch } }));
  // a message shown after Pay goes as soon as its field is put right (or changes to what is still wrong); no new ones appear
  // before the next Pay
  useEffect(() => {
    setErrors((shown) => {
      const keys = Object.keys(shown);
      if (!keys.length) return shown;
      const now = validate(values, delegateList, delegates);
      const still = keys.filter((k) => now[k]);
      return still.length === keys.length && still.every((k) => now[k] === shown[k]) ? shown : Object.fromEntries(still.map((k) => [k, now[k]]));
    });
  }, [values, delegates, delegateList]);
  // which card holds the buyer's billing email on each date: that date's other cards don't offer "Copy from billing details", which
  // could only give the same email twice on one date (refused: validate). Another date still offers it (the buyer can go to both).
  // Compared as the check compares (trimmed, any case); a card cleared or changed brings the buttons back.
  const billingHolder = useMemo(() => {
    const email = values.email.trim().toLowerCase();
    const held = new Map();
    if (!email) return held;
    delegateList.forEach(({ key, date }) => {
      if (!held.has(date) && { ...NO_DELEGATE, ...delegates[key] }.email.trim().toLowerCase() === email) held.set(date, key);
    });
    return held;
  }, [values.email, delegates, delegateList]);
  // "Clear details" on the card holding the billing details: its four fields and their messages emptied, the cursor in its first
  // name, and "Copy from billing details" back on that date's cards
  const clearCard = (key) => {
    setDelegate(key, { firstName: "", lastName: "", email: "", phone: "" });
    setErrors((all) => Object.fromEntries(Object.entries(all).filter(([k]) => !k.startsWith(`d-${key}-`))));
    requestAnimationFrame(() => document.getElementById(`ck-d-${key}-firstName`.replace(/[^\w-]/g, "-"))?.focus());
  };
  // the brief's "Copy from billing details": the billing name, email and phone into this one block (they can be changed after)
  const copyBilling = (key) => {
    setDelegate(key, { firstName: values.firstName.trim(), lastName: values.lastName.trim(), email: values.email.trim(), phone: values.phone.trim() });
    setErrors((all) => Object.fromEntries(Object.entries(all).filter(([k]) => !k.startsWith(`d-${key}-`))));
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    // one press at a time, taken at once (before Stripe checks the card fields), so a double-click or Enter held never sends twice
    // (QA 5 Dec); both Pay buttons show "Paying" from here
    if (payingRef.current || status === "done") return;
    if (!sums || !priced.quote?.ready || priced.updating) return; // never pay on a total the server hasn't given for this basket
    payingRef.current = true;
    setStatus("paying");
    try {
      await pay();
    } finally {
      payingRef.current = false;
    }
  };
  // an Apple Pay / Google Pay tap: our own form first (its messages and the focus, as Pay shows them); the wallet opens only when
  // there is nothing to fix. Then its "pay" books exactly as Pay does, paying as a card (CHK-1)
  const walletCheck = () => {
    if (payingRef.current || status === "done" || !sums || !priced.quote?.ready || priced.updating) return false;
    const found = validate(values, delegateList, delegates);
    setErrors(found);
    if (!Object.keys(found).length) return true;
    focusFirstError(formRef.current);
    return false;
  };
  const walletPay = async (via) => {
    if (payingRef.current || status === "done") return false;
    payingRef.current = true;
    setStatus("paying");
    try {
      return await pay(via);
    } finally {
      payingRef.current = false;
    }
  };
  // `via`: a wallet's own submit and confirm (WalletButtons), otherwise the card form's; resolves true once paid. `after`: the key of
  // an attempt that has just ended on the server, which this Pay replaces (below)
  const pay = async (via = null, after = null) => {
    const form = via ?? cardRef.current;
    const way = via ? "card" : payWith;
    const found = validate(values, delegateList, delegates);
    setErrors(found);
    // our own fields first: the cursor goes to the first one to fix at once, without waiting for Stripe's check (which can take
    // seconds: QA FT-5)
    if (Object.keys(found).length) focusFirstError(formRef.current);
    // the card fields are checked by Stripe (its own message under each), with ours, so every problem shows at once
    const card = method === "card" ? await form?.submit() : { ok: true };
    if (Object.keys(found).length) {
      setStatus("idle");
      // Stripe's own check can take the focus back a moment later (into its card field, or nowhere): the first of our fields with a
      // message gets it again, so Enter on Pay always lands on what needs fixing (QA FT-5)
      setTimeout(() => {
        const at = document.activeElement;
        if (!at || at === document.body || at.tagName === "IFRAME" || !at.closest?.(".rt-field, fieldset")) focusFirstError(formRef.current);
      }, 300);
      return false;
    }
    if (!card?.ok) {
      // Stripe's form refuses (an incomplete card, or the card just declined, until it is changed: QA 29-2): its own message shows
      // under the card, and the last attempt's box stays
      setStatus(status === "declined" || status === "failed" ? status : "idle");
      document.getElementById("rt-ck-pay-h")?.scrollIntoView({ block: "start", behavior: "smooth" });
      return false;
    }
    setStatus("paying");
    setPayMessage("");
    // what is booked, as the quote priced it (each line's date or course, package and places: never a price), and one learner per
    // place by the line's position (the email as the database keeps it: trimmed, small letters)
    const booked = lines.map((item) => quoteLineOf(item, placesOf(item)));
    const at = new Map(lines.map((item, i) => [lineKey(item), i]));
    const learners = delegateList.map((d) => {
      const x = { ...NO_DELEGATE, ...delegates[d.key] };
      return { line: at.get(d.line), key: d.line, firstName: x.firstName.trim(), lastName: x.lastName.trim(), email: x.email.trim().toLowerCase(), phone: x.phone.trim(), ...(d.firstAid && d.answer ? { firstAid: d.answer } : {}) };
    });
    const coupon = couponInput(promo);
    const seenTotalPence = Math.round(total * 100);
    const buyer = { firstName: values.firstName.trim(), lastName: values.lastName.trim(), email: values.email.trim().toLowerCase(), phone: values.phone.trim(), street: values.line1.trim(), city: values.city.trim(), postcode: values.postcode.trim().replace(/\s+/g, " ").toUpperCase() };
    // no card details here, ever: they stay in Stripe's fields; the company's details only when the tick box is ticked
    const company = values.company ? { name: values.companyName.trim(), role: values.companyRole.trim(), size: values.companySize } : null;
    // everything the booking saves is part of the attempt: the way of paying (so the fee and Stripe's payment match it), and the
    // buyer, company, learners and who is signed in, so details corrected after a declined card start a fresh booking in place of
    // the old one instead of paying for the old details (code review, 8 Dec); Pay pressed again with nothing changed is the same one
    const attempt = await attemptFor(JSON.stringify({ booked, coupon, seenTotalPence, payWith: way, walletPence, buyer, company, learners: learners.map(({ key: _k, ...l }) => l), who: signedInId }));
    const { key, view } = attempt;
    const replaces = attempt.replaces ?? after;
    try {
      const started = await sendForm("checkout", { key, replaces, lines: booked, coupon, seenTotalPence, useWallet: walletPence > 0, seenWalletPence: walletPence, method: way, buyer, company, learners: learners.map(({ key: _k, ...l }) => l) });
      if (!started.paid && started.clientSecret) {
        const confirmed = await form?.confirm(started.clientSecret, {
          billing: { name: `${buyer.firstName} ${buyer.lastName}`, email: buyer.email, phone: buyer.phone, address: { line1: buyer.street, city: buyer.city, postal_code: buyer.postcode, country: "GB" } },
          returnUrl: `${window.location.origin}${confirmationHref(started.ref, view)}`, // a bank's check that leaves the page comes back here
        });
        if (!confirmed || confirmed.error) {
          const e = confirmed?.error;
          // the booking was cancelled after too many declined cards (M4-29): Stripe's payment can't be used again, so the next Pay
          // starts a fresh booking
          if (e?.code === "payment_intent_unexpected_state") {
            forgetAttempt();
            setPayMessage(copy.payment.tooManyDeclines);
            setStatus("failed");
            requestAnimationFrame(() => payErrorRef.current?.focus());
            return false;
          }
          // each declined card is counted on this booking (QA L-3): the 5th cancels it on our server (M4-29) when Stripe's event
          // arrives, seconds later, so the page says so now and the next Pay starts a fresh booking; the 4th warns that one more will
          const declines = e?.type === "card_error" ? countDecline() : 0;
          if (declines >= MAX_DECLINES) {
            forgetAttempt();
            setPayMessage(copy.payment.tooManyDeclines);
            setStatus("failed");
            requestAnimationFrame(() => payErrorRef.current?.focus());
            return false;
          }
          // a card refused or a field Stripe flags: Stripe's own words, written for the learner; anything else (a payment Stripe
          // couldn't start) our own, never a developer's message (QA 52-1)
          const said = e?.type === "card_error" || e?.type === "validation_error" ? e?.message || "" : "";
          setPayMessage(declines === MAX_DECLINES - 1 ? `${said || copy.payment.declined} ${copy.payment.lastTry}` : said);
          setStatus(e?.type === "card_error" ? "declined" : "failed");
          requestAnimationFrame(() => payErrorRef.current?.focus());
          return false;
        }
      }
      // paid (or Stripe has taken the card): the booking's own page from the server (M4-33), which says "Confirming your payment…"
      // until Stripe's word arrives; the booked courses leave the basket, what was not ticked stays
      forgetAttempt();
      forgetDetails();
      try {
        window.sessionStorage.removeItem("rt-promo");
      } catch {}
      setStatus("done");
      setCartCourses((list) => list.filter((i) => !isSelected(i)));
      router.push(confirmationHref(started.ref, view));
      return true;
    } catch (err) {
      // the server's reason (a date now full, the price changed, too many tries…): shown as it says it. An attempt that has ended
      // starts afresh next time; a changed price is asked for again, so the page shows the new total
      const code = err?.data?.code;
      if (code === "PRECONDITION_FAILED") {
        const ended = openAttempt()?.key ?? null;
        forgetAttempt();
        // an attempt that simply ran out (its 15 minutes, a bank's check that timed out), not one cancelled after too many declined
        // cards: this Pay starts the new one at once, replacing the old (so the server checks its Stripe payment first), rather
        // than asking for a second press (QA, 16 Dec 2026). Once only, and from the card form only: a wallet's sheet can't be
        // confirmed twice, so Apple Pay or Google Pay is pressed again as before.
        if (!via && !after && ended && err?.message !== copy.payment.tooManyDeclines) return pay(null, ended);
      }
      // and the lines are asked about again, so one that can't be booked any more (its last place gone) says so with its fix (M4-32)
      priced.retry();
      if (signedInId) wallet.refetch();
      setPayMessage(plainReason(err));
      setStatus("failed");
      requestAnimationFrame(() => payErrorRef.current?.focus());
      return false;
    }
  };

  const field = (name, label, props = {}, hint) => {
    const id = `ck-${name}`;
    const describedBy = [hint && `${id}-hint`, errors[name] && `${id}-e`].filter(Boolean).join(" ") || undefined;
    return (
      <div className="rt-field">
        <label htmlFor={id}>{label}</label>
        {hint && <small className="rt-field__hint" id={`${id}-hint`}>{hint}</small>}
        {errors[name] && <p className="rt-q__err" id={`${id}-e`}><span className="rt-sr">Error: </span>{errors[name]}</p>}
        <input id={id} name={name} value={values[name]} onChange={set(name, props.format)} aria-invalid={errors[name] ? true : undefined} aria-describedby={describedBy} {...props} format={undefined} />
      </div>
    );
  };
  const delegateField = (key, name, label, props = {}) => {
    const id = `ck-d-${key}-${name}`.replace(/[^\w-]/g, "-");
    const err = errors[`d-${key}-${name}`];
    return (
      <div className="rt-field">
        <label htmlFor={id}>{label}</label>
        {err && <p className="rt-q__err" id={`${id}-e`}><span className="rt-sr">Error: </span>{err}</p>}
        <input id={id} value={{ ...NO_DELEGATE, ...delegates[key] }[name]} onChange={(e) => setDelegate(key, { [name]: e.target.value })} aria-invalid={err ? true : undefined} aria-describedby={err ? `${id}-e` : undefined} {...props} />
      </div>
    );
  };

  const head = (
    <section className="rt-bk__head">
      <div className="container">
        {/* the site's back link, above the heading on the left, where every "Back" sits (as the booking and basket pages) */}
        <Link href={copy.back.href} className="rt-pws__back"><i className="icon-arrow-left text-10" aria-hidden="true"></i>{copy.back.label}</Link>
        <h1 className="rt-bk__h1">{copy.title}</h1>
        <BasketSteps steps={bookingSteps(lines.some((i) => i.packages?.length))} current={2} />
      </div>
    </section>
  );

  // nothing ready to pay for (a direct visit, an empty basket, or something still to finish there)
  if (ready && status !== "done" && (lines.length === 0 || unfinished)) {
    const msg = lines.length === 0 ? copy.empty : copy.unfinished;
    return (
      <>
        {head}
        <section className="rt-bk layout-pt-md layout-pb-lg">
          <div className="container">
            <EmptyState large icon="icon-basket" headingLevel={2} title={msg.title} text={lines.length && issues.length ? issues.map((i) => (/[.!?]$/.test(i) ? i : `${i}.`)).join(" ") : msg.text} action={{ href: msg.cta.href, label: msg.cta.label }} />
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      {head}
      <section className="rt-bk layout-pt-md layout-pb-lg" aria-label="Checkout">
        <div className="container">
          {ready && (
            <div className="rt-bk__layout">
              <form id={FORM_ID} className="rt-ck__form" onSubmit={onSubmit} noValidate ref={formRef}>
                <CheckoutMiniSummary lines={lines} sums={sums} lineOf={priced.lineOf} walletUse={walletPence / 100} covered={coveredPence / 100} payable={payable} />

                <section className="rt-ck__card" aria-labelledby="rt-ck-details-h">
                  <h2 className="rt-ck__h2" id="rt-ck-details-h"><span className="rt-ck__num" aria-hidden="true">1</span>{copy.details.title}</h2>
                  {me.person === null && (
                    <p className="rt-ck__signin">{copy.details.signIn.before} <Link href={`${AUTH_ROUTES.login}?next=${encodeURIComponent(CHECKOUT_HREF)}`}>{copy.details.signIn.link}</Link> {copy.details.signIn.after}</p>
                  )}
                  <div className="rt-ck__fields">
                    <div className="rt-contact__pair">
                      {field("firstName", "First name", { type: "text", autoComplete: "given-name", maxLength: 80 })}
                      {field("lastName", "Last name", { type: "text", autoComplete: "family-name", maxLength: 80 })}
                    </div>
                    <div className="rt-contact__pair">
                      {emailLocked
                        ? field("email", "Email address", { type: "email", readOnly: true, autoComplete: "email", className: "rt-ck__locked" })
                        : field("email", "Email address", { type: "email", autoComplete: "email", inputMode: "email", spellCheck: false, maxLength: 254 })}
                      {field("phone", "Phone number", { type: "tel", autoComplete: "tel", maxLength: 30 })}
                    </div>
                    <label className="rt-bk__check rt-ck__company" htmlFor="ck-company">
                      <input id="ck-company" type="checkbox" checked={values.company} onChange={(e) => tickCompany(e.target.checked)} aria-controls="ck-company-fields" aria-expanded={values.company} />
                      <span>{copy.details.company.tick}</span>
                    </label>
                    {values.company && (
                      <div className="rt-ck__fields rt-ck__companyfields" id="ck-company-fields">
                        {field("companyName", copy.details.company.name, { type: "text", autoComplete: "organization", maxLength: 120 })}
                        <div className="rt-contact__pair">
                          {field("companyRole", copy.details.company.role, { type: "text", autoComplete: "organization-title", maxLength: 80 })}
                          <div className="rt-field">
                            <label htmlFor="ck-companySize">{copy.details.company.size}</label>
                            {errors.companySize && <p className="rt-q__err" id="ck-companySize-e"><span className="rt-sr">Error: </span>{errors.companySize}</p>}
                            <FieldSelect id="ck-companySize" label={copy.details.company.size} placeholder={copy.details.company.sizePick} value={values.companySize} onChange={(v) => setValues((x) => ({ ...x, companySize: v }))} options={copy.details.company.sizes} invalid={Boolean(errors.companySize)} describedBy={errors.companySize ? "ck-companySize-e" : undefined} />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </section>

                <section className="rt-ck__card" aria-labelledby="rt-ck-address-h">
                  <h2 className="rt-ck__h2" id="rt-ck-address-h"><span className="rt-ck__num" aria-hidden="true">2</span>{copy.address.title}</h2>
                  <div className="rt-ck__fields">
                    {field("line1", "Street address", { type: "text", autoComplete: "street-address", maxLength: 200 }, copy.address.streetHint)}
                    <div className="rt-contact__pair">
                      {field("city", "Town or city", { type: "text", autoComplete: "address-level2", maxLength: 100 })}
                      {field("postcode", "Postcode", { type: "text", autoComplete: "postal-code", autoCapitalize: "characters", spellCheck: false, className: "rt-ck__short", maxLength: 16 })}
                    </div>
                    <p className="rt-ck__country">Country: <strong>{copy.address.country}</strong></p>
                  </div>
                </section>

                <section className="rt-ck__card" aria-labelledby="rt-ck-del-h">
                  <h2 className="rt-ck__h2" id="rt-ck-del-h"><span className="rt-ck__num" aria-hidden="true">3</span>{copy.delegates.title}</h2>
                  {lines.map((item) => (
                    <div key={lineKey(item)} className="rt-ck__course">
                      <h3 className="rt-ck__h3">{item.title}{item.bundle?.name ? ` · ${item.bundle.name}` : ""}</h3>
                      <p className="rt-ck__meta">{when(item)} · {where(item)}</p>
                      {includesNote(priced.lineOf(item)?.includes, item.provider) && <p className="rt-ck__meta">{includesNote(priced.lineOf(item)?.includes, item.provider)}</p>}
                      {(() => {
                        const mine = delegateList.filter((d) => d.line === lineKey(item));
                        // one learner's card, numbered by its place on the line (the basket's numbers), whatever group it shows in
                        const card = (d, n) => (
                          <fieldset key={d.key} className="rt-ck__delegate">
                            {/* the legend first in its fieldset, so it names the block for screen readers ("Delegate 1"); the button sits beside it by CSS,
                                only where it can be used (billingHolder) */}
                            <legend>Delegate {n}<span className="rt-sr"> on {item.title}</span></legend>
                            {/* the card holding the billing details offers to clear them (the same button, its words changed, so the focus
                                stays on it); that date's other cards offer nothing; otherwise each offers to copy them */}
                            {(!billingHolder.has(d.date) || billingHolder.get(d.date) === d.key) && (
                              <button type="button" className="button -sm -outline-purple-1 text-purple-1 rt-ck__copy" onClick={() => (billingHolder.get(d.date) === d.key ? clearCard(d.key) : copyBilling(d.key))}>
                                {billingHolder.get(d.date) === d.key
                                  ? <>{copy.delegates.clear}<span className="rt-sr"> for delegate {n} on {item.title}</span></>
                                  : <>{copy.delegates.copy}<span className="rt-sr"> to delegate {n} on {item.title}</span></>}
                              </button>
                            )}
                            <div className="rt-ck__fields">
                              <div className="rt-contact__pair">
                                {delegateField(d.key, "firstName", "First name", { type: "text", autoComplete: "off", maxLength: 80 })}
                                {delegateField(d.key, "lastName", "Last name", { type: "text", autoComplete: "off", maxLength: 80 })}
                              </div>
                              <div className="rt-contact__pair">
                                {delegateField(d.key, "email", "Email address", { type: "email", inputMode: "email", spellCheck: false, autoComplete: "off", maxLength: 254 })}
                                {delegateField(d.key, "phone", "Phone number", { type: "tel", autoComplete: "off", maxLength: 30 })}
                              </div>
                            </div>
                          </fieldset>
                        );
                        // an SIA line: the learners grouped by their first aid answer from the basket (decided 14 Dec 2026), so the
                        // buyer types the people who need first aid into its group, never into a place answered for someone else
                        if (!mine.length || !mine.every((d) => d.firstAid && d.answer)) return mine.map((d) => card(d, d.n));
                        const fa = copy.delegates.firstAid;
                        const each = linePrice(priced.lineOf(item))?.firstAid?.each;
                        const need = mine.filter((d) => d.answer === "need");
                        const have = mine.filter((d) => d.answer === "have");
                        // the heading and how many only (the price is the basket's and the summary's); one line only when the provider
                        // doesn't sell first aid, as the learner must take it elsewhere
                        const groups = [
                          need.length > 0 && { key: "need", list: need, title: fa.needTitle, text: each != null ? null : fa.needOwn },
                          have.length > 0 && { key: "have", list: have, title: fa.haveTitle, text: null },
                        ].filter(Boolean);
                        return (
                          <>
                            {groups.map((g) => (
                              <div key={g.key} className={`rt-ck__group -${g.key}`} role="group" aria-labelledby={`ck-g-${g.key}-${lineKey(item)}`.replace(/[^\w-]/g, "-")}>
                                <h4 className="rt-ck__grouphead" id={`ck-g-${g.key}-${lineKey(item)}`.replace(/[^\w-]/g, "-")}>{g.title} <span className="rt-ck__count">{g.list.length}</span></h4>
                                {g.text && <p className="rt-ck__grouptext">{g.text}</p>}
                                {/* each card keeps its place's number, as the basket's ticks (Delegate 4 there is Delegate 4 here) */}
                                {g.list.map((d) => card(d, d.n))}
                              </div>
                            ))}
                            <p className="rt-ck__groupfix">{fa.wrong} <Link href={BASKET_HREF}>{fa.change}</Link></p>
                          </>
                        );
                      })()}
                    </div>
                  ))}
                </section>

                <section className="rt-ck__card" aria-labelledby="rt-ck-pay-h">
                  <h2 className="rt-ck__h2" id="rt-ck-pay-h"><span className="rt-ck__num" aria-hidden="true">4</span>{copy.payment.title}</h2>
                  {(status === "declined" || status === "failed") && (
                    <div className="rt-ck__payerr" role="alert" tabIndex={-1} ref={payErrorRef}>
                      <h3>{status === "declined" ? "Payment declined" : "Payment not taken"}</h3>
                      <p>{payMessage || (status === "declined" ? copy.payment.declined : copy.payment.failed)}</p>
                    </div>
                  )}
                  {balancePence > 0 && totalPence > 0 && (
                    <div className="rt-ck__wallet">
                      <label className="rt-bk__check" htmlFor="ck-wallet">
                        <input id="ck-wallet" type="checkbox" checked={useWallet} onChange={(e) => setUseWallet(e.target.checked)} disabled={status === "paying"} aria-describedby={useWallet ? "rt-ck-wallet-note" : undefined} />
                        <span>{copy.payment.wallet.replace("{amount}", formatPrice(balancePence / 100))}</span>
                      </label>
                      {useWallet && (
                        <p className="rt-ck__walletnote" id="rt-ck-wallet-note">
                          {payPence === 0 ? copy.payment.walletAll : copy.payment.walletPart.replace("{used}", formatPrice(walletPence / 100)).replace("{rest}", formatPrice(payable))}
                        </p>
                      )}
                    </div>
                  )}
                  {/* Stripe's own secure card fields: what is typed there never reaches our site */}
                  {method === "card" && <>
                    <div className="rt-ck__walletbtns" hidden={!walletButtons}>
                      <WalletButtons amountPence={Math.round(payable * 100)} onCheck={walletCheck} onPay={walletPay} onShown={setWalletButtons} />
                      <p className="rt-ck__or"><span>{klarnaOffered ? copy.payment.or.cardKlarna : copy.payment.or.card}</span></p>
                    </div>
                    {klarnaOffered && (
                      <fieldset className="rt-ck__ways">
                        <legend className="rt-sr">{copy.payment.ways.legend}</legend>
                        {["card", "klarna"].map((w) => (
                          <label key={w} className={`rt-ck__way${payWith === w ? " is-on" : ""}`}>
                            <input type="radio" name="rt-ck-way" value={w} checked={payWith === w} onChange={() => setChosen(w)} disabled={status === "paying"} />
                            <span><b>{copy.payment.ways[w].title}</b><small>{copy.payment.ways[w].text}</small></span>
                          </label>
                        ))}
                      </fieldset>
                    )}
                    <CardPayment ref={cardRef} amountPence={Math.round(payable * 100)} method={payWith} />
                  </>}
                  <TermsSentence lines={lines} lineOf={priced.lineOf} />
                  <Button type="submit" className="button -md -purple-1 text-white rt-ck__paybtn" busy={status === "paying" || status === "done" || priced.updating} disabled={method === "card" && !cardPaymentReady}>
                    {status === "paying" || status === "done" ? copy.paying : priced.updating ? copy.updating : payable === 0 ? copy.complete : `${copy.pay} ${formatPrice(payable)}`}
                  </Button>
                </section>
              </form>
              <CheckoutSummary lines={lines} sums={sums} lineOf={priced.lineOf} state={{ loading: priced.loading, error: priced.error, retry: priced.retry, updating: priced.updating }} walletUse={walletPence / 100} covered={coveredPence / 100} payable={payable} />
            </div>
          )}
        </div>
      </section>
    </>
  );
}

// shown only when its switch in lib/forms.js holds a real send (otherwise the "coming soon" panel)
export default function CheckoutPage(props) {
  return (
    <FormGate form="checkout" headingLevel={1}>
      <CheckoutForm {...props} />
    </FormGate>
  );
}
