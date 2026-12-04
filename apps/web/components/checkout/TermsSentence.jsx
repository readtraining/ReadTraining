import React from "react";
import Link from "next/link";
import { checkout as copy } from "@/data/checkout";
import { providerHref } from "@/lib/providers";

// The brief's one sentence before paying (M4-25, plan B15): "By booking you accept ReadTraining's terms and [Provider]'s terms",
// each provider in the basket named once, each name linked to its own terms on its profile (/providers/<slug>#terms: its own
// terms, or, when it has added none, the note that ReadTraining's terms apply to bookings with it). The providers come from the
// server's quote (each line's provider), the browser's saved copy only until it answers. Links open in a new tab, so nothing typed
// in the checkout is lost. Shown above both Pay buttons (the form's and the order summary's), so nobody pays without it in view.
// `lines`: the basket lines being booked; `lineOf`: the quote's line for one (lib/useQuote.js).
export default function TermsSentence({ lines, lineOf, className = "rt-ck__terms" }) {
  const providers = [];
  for (const item of lines) {
    const q = lineOf?.(item);
    const name = q?.provider || item.provider;
    const slug = q?.providerSlug || item.providerSlug;
    if (name && !providers.some((p) => p.name === name)) providers.push({ name, slug });
  }
  const t = copy.terms;
  const link = (href, label) => (
    <Link href={href} target="_blank" rel="noopener">{label}<span className="rt-sr"> {t.newTab}</span></Link>
  );
  const named = (p) => (p.slug ? link(`${providerHref(p.slug)}#terms`, p.name) : p.name);
  // "QA Four's terms" for one provider; "the terms of QA Four, QA PC and Acme" for several
  const theirs =
    providers.length === 1 ? (
      p1(providers[0], named, link, t)
    ) : (
      <>
        {t.termsOf}{" "}
        {providers.map((p, i) => (
          <React.Fragment key={p.name}>
            {i > 0 && (i === providers.length - 1 ? ` ${t.and} ` : ", ")}
            {named(p)}
          </React.Fragment>
        ))}
      </>
    );
  return (
    <p className={className}>
      {t.before} {link(t.ours.href, t.ours.label)}
      {providers.length > 0 && <> {t.and} {theirs}</>}.
    </p>
  );
}

// one provider: its name with "'s terms", all one link
function p1(p, named, link, t) {
  const label = t.theirs.replace("{name}", p.name);
  return p.slug ? link(`${providerHref(p.slug)}#terms`, label) : label;
}
