"use client";

import React from "react";
import { formatDateRange, formatPrice } from "@/lib/format";
import { Icon } from "./Icon";
import PopShell from "./PopShell";
import { includesNote } from "@/lib/packages";

// The step between a date's Book now and the basket: "Choose your package" when the date is sold in packages (a provider's price
// plan). The SIA first aid question is the basket's, asked for each learner (decided 14 Dec 2026).

const when = (s) => (s.mode === "ondemand" ? s.time : formatDateRange(s.date, s.endDate));

// `step`: "Step 2 of 2" while booking a date goes through the dates and then the package
function Head({ titleId, title, sub, step, onBack, backLabel, onClose }) {
  return (
    <div className="rt-dd__head">
      <div className="rt-dd__heading">
        {onBack && (
          <button type="button" className="rt-pk__back" onClick={onBack}>
            <Icon name="arrow-left" /> {backLabel}
          </button>
        )}
        {step && <p className="rt-dd__step">{step}</p>}
        <h2 id={titleId} className="rt-dd__title" tabIndex={-1}>{title}</h2>
        <p className="rt-dd__sub">{sub}</p>
      </div>
      <button type="button" className="rt-icon-btn rt-dd__close" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
    </div>
  );
}


// The packages side by side: each one's full price per delegate (and was-price, from its "Save £"), its tagline, "Most popular"
// on one, and its features, each included (✓) or not (✗). The other courses a package includes are named with how they are
// arranged: one taught on dates is arranged with the learner by the provider after booking (M4-51, plan B11; `provider`: its name,
// when known). `current`: the package a basket line already has. Also the price plan editor's learner preview (`onSelect` none: its
// buttons show but do nothing), so the two never differ.
export function PackageCards({ list, quantity = 1, current = null, onSelect = null, provider = null }) {
  const n = Math.min(4, Math.max(2, list.length));
  return (
    <ul className={`rt-pk__grid -n${n}`}>
      {list.map((p) => {
        const was = p.wasPrice > p.price ? p.wasPrice : null;
        const mine = current === p.key;
        return (
          <li key={p.key} className={`rt-pk__card${p.popular ? " -popular" : ""}${mine ? " is-current" : ""}`}>
            {p.popular && <span className="rt-pk__badge">Most popular</span>}
            <h3 className="rt-pk__name">{p.name}</h3>
            <p className="rt-pk__price">
              <strong>{formatPrice(p.price)}</strong>
              {was && <s><span className="rt-cd__sr">was </span>{formatPrice(was)}</s>}
            </p>
            <p className="rt-pk__per">
              {quantity > 1 ? `${formatPrice(p.price * quantity)} for ${quantity} delegates, before discounts` : "per delegate"}
              {was && <span className="rt-pk__save"> · Save {formatPrice(was - p.price)}</span>}
            </p>
            {p.tagline && <p className="rt-pk__tag">{p.tagline}</p>}
            {includesNote(p.includes, provider) && <p className="rt-pk__inc">{includesNote(p.includes, provider)}</p>}
            {p.features.length > 0 && (
              <ul className="rt-pk__features">
                {p.features.map((f, i) => (
                  <li key={i} className={f.included ? "-yes" : "-no"}>
                    <span className="rt-pk__mark" aria-hidden="true"><Icon name={f.included ? "check" : "close"} /></span>
                    <span>
                      <span className="rt-cd__sr">{f.included ? "Included: " : "Not included: "}</span>
                      {f.title}
                      {f.value && <>: <strong>{f.value}</strong></>}
                      {f.description && <small>{f.description}</small>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className={`button -md ${mine ? "-outline-purple-1 text-purple-1" : "-purple-1 text-white"} rt-btn-block rt-pk__select`} onClick={onSelect ? () => onSelect(p.key) : undefined}
              aria-disabled={onSelect ? undefined : true} tabIndex={onSelect ? undefined : -1}
              aria-label={mine ? `Keep ${p.name}, your package` : `Select ${p.name}, ${formatPrice(p.price)} per delegate`}>
              {mine ? "Your package" : "Select package"}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function PackagePanel({ titleId, sub, step, session, quantity, current, onSelect, onBack, onClose }) {
  return (
    <>
      <Head titleId={titleId} title="Choose your package" sub={sub} step={step} onBack={onBack} backLabel="Back to dates" onClose={onClose} />
      <div className="rt-dd__list rt-pk__list">
        <PackageCards list={session.packages || []} quantity={quantity} current={current} onSelect={onSelect} provider={session.provider} />
        <p className="rt-pk__note">Prices are per delegate, all inclusive.</p>
      </div>
    </>
  );
}

// The steps for one date: its package, `onDone(packageKey, firstAid)` ("bundle" when the package includes first aid, so the basket
// doesn't ask; otherwise the basket asks each learner, decided 14 Dec 2026). `onBack`: back to the dates (inside the dates pop-up,
// which is then step 1). `current`: the basket line's package ("Change package").
export function BookingSteps({ titleId, course, session, quantity = 1, current = null, onDone, onBack, onClose }) {
  // the course, date, time and venue repeated at the top (brief 11.2; QA L-1): the venue's name and town for a classroom date, "Live
  // online" for an online one, the self-paced line's own words
  const place = session.mode === "ondemand" ? "" : session.venue ? [session.venue, session.city].filter(Boolean).join(", ") : session.location;
  const sub = [course.title, when(session), session.mode !== "ondemand" ? session.time : "", place, quantity > 1 ? `${quantity} delegates` : ""].filter(Boolean).join(" · ");
  return (
    <PackagePanel titleId={titleId} sub={sub} step={onBack ? "Step 2 of 2" : null} session={session} quantity={quantity} current={current} onBack={onBack} onClose={onClose}
      onSelect={(k) => onDone(k, session.packages.find((p) => p.key === k)?.firstAid ? "bundle" : null)} />
  );
}

// The steps on their own pop-up: the booking card's and mobile bar's Book now, a self-paced course, and the basket's "Change
// package". `session` stays set while it closes; a new opening starts again from the first step.
export default function PackageDialog({ open, onClose, course, session, quantity, current, onDone }) {
  return (
    <PopShell open={open && Boolean(session)} onClose={onClose} labelledBy="rt-pk-title" book wide={session?.packages?.length || 0}>
      {() => (session ? <BookingSteps key={`${session.id}:${current ?? ""}`} titleId="rt-pk-title" course={course} session={session} quantity={quantity} current={current} onDone={onDone} onClose={onClose} /> : null)}
    </PopShell>
  );
}
