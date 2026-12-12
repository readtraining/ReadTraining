"use client";
import { useEffect, useMemo, useRef } from "react";
import { useAuthUser } from "@/lib/auth/authClient";
import { useContextElement } from "@/context/Context";
import { isSelected, lineKey, lineParts } from "@/lib/basket";
import { useOwnAttempt } from "@/lib/checkoutAttempt";
import { couponInput, dateUpdate, quoteLineOf } from "@/lib/quoteLines";
import { api } from "@/lib/trpc/react";

const MAX_LINES = 50; // the quote reads up to 50 lines (API MAX_LINES); a basket is a handful

/**
 * The server's price quote (API checkout.quote) for the ticked lines of a basket, with the coupon code typed. Every price,
 * discount, VAT figure and total the basket and checkout show comes from here; the browser never works one out. Signed in, the
 * request carries the learner's session, so their Skill Saver level is applied; signing in or out asks again.
 *
 * With `{ unticked: true }` (the basket) the lines left unticked are priced too, in a request of their own with no promo code, so
 * every price the page shows is the server's; they are shown, never counted in the totals.
 *
 * Returns:
 * - `quote`: the server's answer (null before the first one; on a change, the last one stays while the new one comes);
 * - `lineOf(item)`: the server's line for a basket line (its price, total, discounts, why it can't be bought), or null for a
 *   line that wasn't asked about (unticked, or no date yet) or has no answer yet; while the basket's new answer is on its way,
 *   the line's last answer, marked `stale` (the page fades it);
 * - `asks(item)`: whether this line is in the request (ticked, with a date the server knows);
 * - `loading`: no answer yet; `updating`: the answer shown is for the basket as it was a moment ago;
 * - `error` with `retry`: the server couldn't be reached.
 */
export function useQuote(items, typedCode = null, { unticked = false } = {}) {
  const person = useAuthUser();
  const utils = api.useUtils();
  const asked = useMemo(
    () =>
      items
        .filter(isSelected)
        .map((item) => ({ key: lineKey(item), line: quoteLineOf(item, lineParts(item).quantity) }))
        .filter((x) => x.line)
        .slice(0, MAX_LINES),
    [items],
  );
  // this tab's payment attempt still being paid (its key's SHA-256): the places it holds aren't counted against it (M4-32)
  const own = useOwnAttempt();
  const input = useMemo(() => ({ lines: asked.map((x) => x.line), coupon: couponInput(typedCode), ...(own ? { own } : {}) }), [asked, typedCode, own]);
  // the unticked lines, for their prices only (no promo code, so no coupon try is spent on them)
  const shownOnly = useMemo(
    () =>
      unticked
        ? items
            .filter((item) => !isSelected(item))
            .map((item) => ({ key: lineKey(item), line: quoteLineOf(item, lineParts(item).quantity) }))
            .filter((x) => x.line)
            .slice(0, MAX_LINES)
        : [],
    [items, unticked],
  );
  const shownInput = useMemo(() => ({ lines: shownOnly.map((x) => x.line), coupon: null }), [shownOnly]);
  const shown = api.checkout.quote.useQuery(shownInput, { enabled: shownOnly.length > 0, placeholderData: (prev) => prev, staleTime: 30_000, refetchOnWindowFocus: true });
  const q = api.checkout.quote.useQuery(input, {
    enabled: asked.length > 0,
    placeholderData: (prev) => prev, // keep the last answer on screen while the basket's new one comes
    staleTime: 30_000,
    refetchOnWindowFocus: true, // back on the tab after a while: prices and places may have changed
  });
  // signing in or out changes the answer (Skill Saver) for the same lines: ask again (not when the page first learns who it is)
  const who = person === undefined ? undefined : person?.id ?? null;
  const seen = useRef(undefined);
  useEffect(() => {
    if (who === undefined) return;
    if (seen.current !== undefined && seen.current !== who) utils.checkout.quote.invalidate();
    seen.current = who;
  }, [who, utils]);

  const current = q.data && !q.isPlaceholderData ? q.data : null;
  const currentShown = shown.data && !shown.isPlaceholderData ? shown.data : null;
  const byKey = useMemo(
    () => new Map([...(current ? asked.map((x, i) => [x.key, current.lines[i]]) : []), ...(currentShown ? shownOnly.map((x, i) => [x.key, currentShown.lines[i]]) : [])]),
    [current, asked, currentShown, shownOnly],
  );
  // each line's last answer, so a line keeps its (faded) price while a change is re-priced instead of blanking
  const last = useRef(new Map());
  useEffect(() => {
    for (const [k, l] of byKey) last.current.set(k, l);
  }, [byKey]);
  // a date the provider changed since it was added: the saved line takes the server's days, times and venue (lib/quoteLines.js
  // dateUpdate); nothing is written when every line already matches, so this settles at once
  const { setCartCourses } = useContextElement();
  useEffect(() => {
    if (!byKey.size) return;
    const patches = new Map();
    for (const item of items) {
      const q = byKey.get(lineKey(item));
      const p = q ? { ...dateUpdate(item, q) } : null;
      // the date's places left as the server has them now: the line's + button and its "this date has N places" follow it quietly
      // (it was the number when the line was added, so a date with more room still stopped at the old one: QA review); never below
      // the places the learner chose, so fewer places left never cuts their count quietly: the line keeps it and shows the server's
      // "Only N places are left" with Proceed blocked (QA B2-1)
      const room = p && !q.stale && item.sessionId === q.cohortId && q.placesLeft > 0 ? Math.max(q.placesLeft, Number(item.quantity) || 1) : null;
      if (room !== null && room !== item.places) p.places = room;
      if (p && Object.keys(p).length) patches.set(lineKey(item), p);
    }
    if (patches.size) setCartCourses((list) => list.map((i) => (patches.has(lineKey(i)) ? { ...i, ...patches.get(lineKey(i)) } : i)));
  }, [byKey]); // eslint-disable-line react-hooks/exhaustive-deps -- items are read as they are when the answer arrives
  const askedKeys = useMemo(() => new Set([...asked, ...shownOnly].map((x) => x.key)), [asked, shownOnly]);
  const tickedKeys = useMemo(() => new Set(asked.map((x) => x.key)), [asked]);
  return {
    quote: asked.length ? q.data ?? null : null,
    lineOf: (item) => {
      const key = lineKey(item);
      if (!askedKeys.has(key)) return null;
      if (byKey.has(key)) return byKey.get(key);
      const before = last.current.get(key);
      return before ? { ...before, stale: true } : null;
    },
    asks: (item) => tickedKeys.has(lineKey(item)), // this ticked line is in the request for the total
    priced: (item) => askedKeys.has(lineKey(item)), // the server prices this line (ticked, or unticked for display)
    loading: asked.length > 0 && !q.data && !q.isError,
    updating: Boolean(q.isPlaceholderData), // the basket changed and its new answer is on its way (a quiet refresh isn't shown)
    error: q.isError && !q.data,
    retry: () => q.refetch(),
    asked: asked.length,
  };
}
