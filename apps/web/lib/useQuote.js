"use client";
import { useEffect, useMemo, useRef } from "react";
import { useAuthUser } from "@/lib/auth/authClient";
import { isSelected, lineKey, lineParts } from "@/lib/basket";
import { couponInput, quoteLineOf } from "@/lib/quoteLines";
import { api } from "@/lib/trpc/react";

const MAX_LINES = 50; // the quote reads up to 50 lines (API MAX_LINES); a basket is a handful

/**
 * The server's price quote (API checkout.quote) for the ticked lines of a basket, with the coupon code typed. Every price,
 * discount, VAT figure and total the basket and checkout show comes from here; the browser never works one out. Signed in, the
 * request carries the learner's session, so their Skill Saver level is applied; signing in or out asks again.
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
export function useQuote(items, typedCode = null) {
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
  const input = useMemo(() => ({ lines: asked.map((x) => x.line), coupon: couponInput(typedCode) }), [asked, typedCode]);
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
  const byKey = useMemo(() => new Map(current ? asked.map((x, i) => [x.key, current.lines[i]]) : []), [current, asked]);
  // each line's last answer, so a line keeps its (faded) price while a change is re-priced instead of blanking
  const last = useRef(new Map());
  useEffect(() => {
    for (const [k, l] of byKey) last.current.set(k, l);
  }, [byKey]);
  const askedKeys = useMemo(() => new Set(asked.map((x) => x.key)), [asked]);
  return {
    quote: asked.length ? q.data ?? null : null,
    lineOf: (item) => {
      const key = lineKey(item);
      if (!askedKeys.has(key)) return null;
      if (byKey.has(key)) return byKey.get(key);
      const before = last.current.get(key);
      return before ? { ...before, stale: true } : null;
    },
    asks: (item) => askedKeys.has(lineKey(item)),
    loading: asked.length > 0 && !q.data && !q.isError,
    updating: Boolean(q.isPlaceholderData), // the basket changed and its new answer is on its way (a quiet refresh isn't shown)
    error: q.isError && !q.data,
    retry: () => q.refetch(),
    asked: asked.length,
  };
}
