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

/** The attempt for this basket (`print`: what is being paid for): { key, replaces } for checkout.start. */
export async function attemptFor(print) {
  const last = read();
  if (last?.print === print) {
    if (!last.own) keep({ ...last, own: await sha256(last.key) }); // kept before M4-32
    return { key: last.key, replaces: null };
  }
  const key = window.crypto.randomUUID();
  keep({ key, print, own: await sha256(key) });
  return { key, replaces: last?.key ?? null };
}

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
