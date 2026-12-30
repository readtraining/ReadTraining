"use client";
import { useEffect, useState } from "react";

// This basket's payment attempt (M4-26), kept for the visit in sessionStorage: the same key while the basket, code and total stay
// the same (Pay twice is one payment), a new one in place of the last when they change (the server lets the last one's places go).
// The key itself goes only to checkout.start (it can resume or replace the attempt). The price quote gets its SHA-256 instead
// (`own`, M4-32), so the places this attempt holds aren't counted against it: a buyer whose card was just declined on the last
// place still sees it as theirs, not "someone is paying for the last place".
const ATTEMPT_KEY = "rt-ck-attempt";
const CHANGED = "rt-ck-attempt-change"; // this tab's attempt changed: the quote asks again with it

const read = () => {
  try {
    return JSON.parse(window.sessionStorage.getItem(ATTEMPT_KEY) || "null");
  } catch {
    return null;
  }
};
const keep = (attempt) => {
  try {
    if (attempt) window.sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify(attempt));
    else window.sessionStorage.removeItem(ATTEMPT_KEY);
  } catch {}
  window.dispatchEvent(new Event(CHANGED));
};
const sha256 = async (text) => {
  const bytes = new Uint8Array(await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

/** The view code of a booking's page for an attempt key: what checkout.booking checks (the SHA-256 of "view:" and the key). */
const viewOf = (key) => sha256(`view:${key}`);

/**
 * The attempt for this basket (`print`: what is being paid for): { key, replaces } for checkout.start, and `view`, the code that
 * opens its booking's page (M4-33; it shows the booking only, it can't pay for or change it).
 */
export async function attemptFor(details) {
  // kept as a SHA-256, never as the details: they include the buyer's and learners' names and emails
  const print = await sha256(details);
  const last = read();
  if (last?.print === print) {
    if (!last.own || !last.view) keep({ ...last, own: await sha256(last.key), view: await viewOf(last.key) }); // kept before M4-32/33
    return { key: last.key, replaces: null, view: read()?.view ?? (await viewOf(last.key)) };
  }
  const key = window.crypto.randomUUID();
  const view = await viewOf(key);
  keep({ key, print, own: await sha256(key), view });
  return { key, replaces: last?.key ?? null, view };
}

/** One more card declined on this tab's attempt (its booking), and how many so far: the page knows the last one allowed at once,
 *  without waiting for Stripe's event to reach our server (QA L-3). Kept with the attempt: a changed basket is a new booking. */
export const countDecline = () => {
  const a = read();
  if (!a?.key) return 0;
  const n = (Number(a.declines) || 0) + 1;
  try {
    window.sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify({ ...a, declines: n }));
  } catch {}
  return n;
};

/** This tab's attempt still open (Pay pressed, not yet seen paid here): { key, view }, or null. */
export const openAttempt = () => {
  const a = read();
  return a?.key ? { key: a.key, view: a.view ?? null } : null;
};

// What the learner typed at checkout (their details, the company, the learners; never a card, which stays in Stripe's own fields),
// kept in this browser tab only (sessionStorage: gone when the tab closes), so a card or Klarna check that fails and sends them
// back finds the form as they left it (decided 10 Dec). Cleared once the booking is made, and on signing out.
const DETAILS_KEY = "rt-ck-details";
export const readDetails = () => {
  try {
    return JSON.parse(window.sessionStorage.getItem(DETAILS_KEY) || "null");
  } catch {
    return null;
  }
};
export const keepDetails = (details) => {
  try {
    window.sessionStorage.setItem(DETAILS_KEY, JSON.stringify(details));
  } catch {}
};
export const forgetDetails = () => {
  try {
    window.sessionStorage.removeItem(DETAILS_KEY);
  } catch {}
};

/** The attempt has ended (paid, or ended on the server): the next Pay starts a new one. */
export const forgetAttempt = () => keep(null);

/** The SHA-256 of this tab's attempt key, for the price quote (null when there is none); follows the attempt as it changes. */
export function useOwnAttempt() {
  const [own, setOwn] = useState(null);
  useEffect(() => {
    const update = () => setOwn(read()?.own ?? null);
    update();
    window.addEventListener(CHANGED, update);
    return () => window.removeEventListener(CHANGED, update);
  }, []);
  return own;
}
