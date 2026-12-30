"use client";

import { Empty } from "./providerParts";

import React, { useState } from "react";
import Link from "next/link";
import { getHelpSearchIndex, getHelpTopic } from "@/lib/help";
import { topBar } from "@/data/home";
import { useProviderAccess } from "@/lib/providerAccess";

// Help (M5-33): a search across every help article, the provider guides as a list, and the ways to get help beside it: a problem
// with a booking (by email, its subject asking for the order number we need, or phone), payouts for the roles that see money, the
// guides, the help centre and our team. Videos and live chat wait for the client (C5): a chat widget also needs its addresses in the CSP.
const email = (subject) => `mailto:${topBar.email}?subject=${encodeURIComponent(subject)}`;
const WAYS = [
  { icon: "icon-basket", title: "Report a problem with a booking", text: `Tell us the order number (it starts RT-) and what went wrong. Email us, or call ${topBar.phone}, ${topBar.hoursLong}.`, href: email("A problem with booking RT-"), cta: "Email us about a booking", call: true },
  { icon: "icon-save-money", title: "Payouts and bank details", text: "Stripe pays you and keeps your bank details. Your payout settings show where your account stands and open Stripe.", href: "/provider/settings?tab=payouts", cta: "Open payout settings", can: "provider.finance.view" },
  { icon: "icon-book", title: "How-to guides", text: "Step by step: listing a course, running cohorts, orders and earnings.", href: "/help-centre/training-providers", cta: "Open the guides" },
  { icon: "icon-document", title: "Help and support", text: "Every help article, from publishing your first course to refunds.", href: "/help-centre", cta: "Visit the help centre" },
  { icon: "icon-message", title: "Contact our team", text: `Message our provider team, ${topBar.hoursLong}. We reply within one working day.`, href: "/contact-us", cta: "Contact the team" },
];
const INDEX = getHelpSearchIndex();
const GUIDES = getHelpTopic("training-providers")?.articles || [];

export default function ProviderHelp() {
  const access = useProviderAccess();
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const results = words.length ? INDEX.filter((a) => words.every((w) => `${a.title} ${a.summary} ${a.topic}`.toLowerCase().includes(w))).slice(0, 6) : [];

  return (
    <div className="rt-acc__stack">
      <section className="rt-hp-search" aria-labelledby="rt-hp-h">
        <h2 className="rt-hp-search__title" id="rt-hp-h">How can we help?</h2>
        <div className="rt-hp-search__box" role="search">
          <i className="icon-search text-16" aria-hidden="true"></i>
          <label htmlFor="rt-hp-q" className="rt-sr">Search help articles</label>
          <input id="rt-hp-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search for refunds, payouts, cohorts…" autoComplete="off" aria-describedby="rt-hp-n" />
        </div>
        <p className="rt-sr" id="rt-hp-n" aria-live="polite">{words.length ? `${results.length} ${results.length === 1 ? "article" : "articles"} found` : ""}</p>
        {words.length > 0 && (
          results.length ? (
            <ul className="rt-hp-results">
              {results.map((a) => (
                <li key={a.href}><Link href={a.href}><b>{a.title}</b><small>{a.topic} · {a.summary}</small><i className="icon-arrow-right text-12" aria-hidden="true"></i></Link></li>
              ))}
            </ul>
          ) : <Empty inCard icon="search" title={`No articles match “${q.trim()}”.`} action={{ href: "/contact-us", label: "Ask our provider team" }} />
        )}
      </section>

      <div className="rt-hp-grid">
        <section className="rt-acc__card" aria-labelledby="rt-hp-guides">
          <h2 className="rt-hp-h" id="rt-hp-guides">Guides for providers</h2>
          <ul className="rt-hp-guides">
            {GUIDES.map((a) => (
              <li key={a.slug}>
                <Link href={a.href}>
                  <span className="rt-hp-guides__icon" aria-hidden="true"><i className="icon-document text-14"></i></span>
                  <span><b>{a.title}</b><small>{a.summary}</small></span>
                  <i className="icon-chevron-right text-10" aria-hidden="true"></i>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className="rt-acc__card" aria-labelledby="rt-hp-ways">
          <h2 className="rt-hp-h" id="rt-hp-ways">Get help</h2>
          <ul className="rt-hp-ways">
            {WAYS.filter((w) => !w.can || access.can(w.can)).map((w) => (
              <li key={w.title}>
                <span className="rt-hp-ways__icon" aria-hidden="true"><i className={`${w.icon} text-18`}></i></span>
                <div>
                  <h3 className="rt-hp-ways__title">{w.title}</h3>
                  <p className="rt-acc__note">{w.text}</p>
                  {w.href.startsWith("mailto:") ? <a href={w.href} className="rt-cd__link">{w.cta}</a> : <Link href={w.href} className="rt-cd__link">{w.cta}<span className="rt-sr">: {w.title}</span></Link>}
                  {w.call && <a href={topBar.phoneHref} className="rt-cd__link rt-hp-ways__call">Call us</a>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
