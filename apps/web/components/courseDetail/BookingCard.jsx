"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { IN_HOUSE_NOTE, enquireHref, useBooking } from "./BookingProvider";
import TeamQuoteButton from "./TeamQuoteButton";
import { TEAM } from "@/lib/teamTraining";
import { toItem, trackEvent } from "@/lib/analytics";
import { SAVED_HREF, useWishlist } from "@/lib/wishlist";
import { formatPrice, formatWeekdayDate, savePercent } from "@/lib/format";
import { Check, Icon } from "./Icon";
import { ALL_FULL, NO_DATES, allFull, hasDates, isOpen, modeLabel } from "@/lib/courseModes";


// The heart has no icon-font glyph, so it stays a line SVG (the same one as the listing card).
const Heart = ({ filled }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z" /></svg>
);

// Trust points come from course/site data only. An item with no data is not shown, and nothing is invented.
export function trustItems(course) {
  const t = course.trust || {};
  return [
    t.noBookingFee && "No booking fee",
    t.approvedProviders && "Approved providers only",
  ].filter(Boolean);
}

// Collapses to nothing in 200ms. While collapsed it is inert: nothing inside it can be focused. It stays in the DOM.
function Fold({ hidden, children, className = "" }) {
  return (
    <div className={`rt-bk__fold${hidden ? " is-hidden" : ""} ${className}`} inert={hidden}>
      <div className="rt-bk__fold-in">{children}</div>
    </div>
  );
}

// The card's footer with "Save for later": signed-in people only (lib/wishlist.js), the same list as the heart on the course
// cards, so a course saved there shows as saved here. Nothing (not an empty footer) for a visitor.
function SaveFooter() {
  const { course, notify } = useBooking();
  const { canSave, saved, toggle: toggleSaved } = useWishlist(course.id);
  if (!canSave) return null;
  const toggle = () => {
    try {
      const saving = toggleSaved();
      notify(saving ? { message: "Saved to your list", href: SAVED_HREF, label: "View" } : "Removed from your list");
      if (saving) trackEvent("add_to_wishlist", { items: [toItem(course)] });
    } catch {
      notify({ message: "We could not update your list. Please try again.", error: true });
    }
  };
  return (
    <div className="rt-bf">
      <button type="button" className={`rt-bf__save${saved ? " is-saved" : ""}`} aria-pressed={saved} onClick={toggle}>
        <Heart filled={saved} />
        <span>{saved ? "Saved to your list" : "Save for later"}</span>
      </button>
    </div>
  );
}

const QUOTE_TEXT = TEAM.quoteText;
const SAVER_DATE = "In Skill Saver: Skill Saver levels get their discount";
const IN_HOUSE_LINE = TEAM.line;

// The booking card: nothing is chosen for the learner. The SELECTED study method on top: its lowest price ("From",
// with that date's was-price), how many dates at how many venues and the next one, the towns, and Book now, which opens the dates
// (venue, date, package, first aid, then the basket); a self-paced course shows "Start any time" and goes on to its steps. Then
// one row for every other option the course offers (choosing a row selects it everywhere), then a grey footer with Save.
// FULL (title visible): course image first, trust items under the button. COMPACT (desktop, title out of view): the image and
// the trust items collapse; everything else stays. Tablet and mobile: always FULL.
// The card for a course with nothing to book yet: no dates are open and team training isn't offered.
function NoDatesCard({ course }) {
  return (
    <div className="rt-bk">
      {course.imageSrc && (
        <div className="rt-bk__img">
          <Image src={course.imageSrc} alt={course.imageAlt || course.title} width={440} height={248} style={{ width: "100%", height: "100%" }} priority />
        </div>
      )}
      <div className="rt-bs">
        <p className="rt-bs__name">New dates coming soon</p>
        <p className="rt-bs__quote">No dates are open for booking yet. Ask us about it, or check back soon.</p>
        <Link href="/contact-us" className="button -md -outline-purple-1 text-purple-1 rt-btn-block">Ask about this course</Link>
      </div>
      <SaveFooter />
    </div>
  );
}

export default function BookingCard() {
  const { course, modes, mode, isInHouse, undated, full, setMode, session, status, cardButtonRef, barOn, flash, price, wasPrice, fromPrice, bookNow, summaryFor } = useBooking();
  const [desktop, setDesktop] = useState(false);
  const [flashing, setFlashing] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 992px)");
    const sync = () => setDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // A choice made on the page flashes the selected section for 600ms (the CSS turns this off for reduced motion).
  useEffect(() => {
    if (!flash) return;
    setFlashing(true);
    const t = setTimeout(() => setFlashing(false), 600);
    return () => clearTimeout(t);
  }, [flash]);

  const compact = barOn && desktop;
  // nothing to book yet: no dates and no team training
  if (!mode) return <NoDatesCard course={course} />;
  const label = status === "loading" ? "Booking" : status === "error" ? "Try again" : "Book now";
  const trust = trustItems(course);
  const onDemand = mode === "ondemand";
  const selfPaced = course.sessions.filter((s) => s.mode === "ondemand" && isOpen(s)); // several on a shared page: the learner chooses
  // a dated study method: the summary of its dates (the card never shows one date as chosen)
  const sum = !isInHouse && !onDemand && !undated && !full ? summaryFor(mode) : null;
  const shown = sum ? { price: sum.price, was: sum.wasPrice, from: sum.from } : { price, was: wasPrice, from: fromPrice };
  const save = isInHouse ? 0 : savePercent(shown.price, shown.was);
  const towns = sum ? (sum.towns.length > 3 ? `${sum.towns.slice(0, 3).join(", ")} +${sum.towns.length - 3} more` : sum.towns.join(", ")) : "";
  const fromFor = (m) => Math.min(...course.sessions.filter((s) => s.mode === m && isOpen(s)).map((s) => s.price));
  const others = modes.filter((m) => m !== mode);
  // a self-paced course in Skill Saver on some offers only: say when this one is
  const saverDate = course.skillSaver === "some" && session?.skillSaver;

  return (
    <div className={`rt-bk${compact ? " is-compact" : ""}`}>
      {course.imageSrc && (
        <Fold hidden={compact} className="rt-bk__fold--img">
          <div className="rt-bk__img">
            <Image src={course.imageSrc} alt={course.imageAlt || course.title} width={440} height={248} style={{ width: "100%", height: "100%" }} priority />
          </div>
        </Fold>
      )}

      <fieldset className="rt-bs__group">
        <legend className="rt-cd__sr">How do you want to learn?</legend>

        <div className={`rt-bs${flashing ? " is-flash" : ""}`} aria-live="polite">
          <label className="rt-bs__head">
            <input type="radio" name="rt-bk-mode" value={mode} checked onChange={() => {}} />
            <span className="rt-bs__radio is-on" aria-hidden="true" />
            <span className="rt-bs__name">{modeLabel(mode)}</span>
          </label>

          {isInHouse ? (
            <p className="rt-bs__quote">{QUOTE_TEXT}</p>
          ) : undated || full ? (
            <p className="rt-bs__quote">{undated ? NO_DATES : ALL_FULL}</p>
          ) : (
            <div className="rt-bs__price">
              {/* the lowest price ("From" when dates or packages differ); Book now asks the rest */}
              <strong>{shown.from ? <small className="rt-bs__from">From </small> : null}{formatPrice(shown.price)}</strong>
              {shown.was > shown.price && <s><span className="rt-cd__sr">was </span>{formatPrice(shown.was)}</s>}
              {save > 0 && <span className="rt-bs__off">{save}% off</span>}
            </div>
          )}

          {!undated && !full && <ul className="rt-bs__info">
            {isInHouse ? (
              <>
                <li><Icon name="friend" /><span>{IN_HOUSE_NOTE}</span></li>
                <li><Icon name="calendar" /><span>{IN_HOUSE_LINE}</span></li>
              </>
            ) : onDemand ? (
              <>
                <li><Icon name="calendar" /><span>{session.time}</span></li>
                {selfPaced.length > 1
                  ? <li><Icon name="person-3" /><span>{selfPaced.length} providers to choose from</span></li>
                  : session.provider && <li><Icon name="person-3" /><span>Provided by {session.provider}</span></li>}
                {saverDate && <li><Icon name="star" /><span>{SAVER_DATE}</span></li>}
                <li><Icon name="coupon" /><span>All-inclusive price</span></li>
              </>
            ) : (
              <>
                {/* how many dates (at how many venues) and the next one; the learner chooses in the dates pop-up */}
                <li><Icon name="calendar" /><span>{sum.count} {sum.count === 1 ? "date" : "dates"}{mode === "classroom" ? ` at ${sum.venues} ${sum.venues === 1 ? "venue" : "venues"}` : ""}<br />Next course: {formatWeekdayDate(sum.next.date)}</span></li>
                <li><Icon name="location" /><span>{mode === "classroom" ? towns : "Live online"}</span></li>
                {course.skillSaver === "some" && <li><Icon name="star" /><span>Skill Saver on some dates</span></li>}
                <li><Icon name="coupon" /><span>All-inclusive price</span></li>
              </>
            )}
          </ul>}

          {isInHouse ? (
            <TeamQuoteButton ref={cardButtonRef} className="button -md -purple-1 text-white rt-btn-block" />
          ) : undated || full ? (
            <Link ref={cardButtonRef} href={enquireHref()} className="button -md -purple-1 text-white rt-btn-block">Enquire</Link>
          ) : (
            <button
              ref={cardButtonRef}
              type="button"
              className={`button -md -purple-1 text-white rt-btn-block${course.preview ? " rt-btn-off" : ""}`}
              onClick={bookNow}
              aria-haspopup={onDemand && selfPaced.length < 2 ? undefined : "dialog"}
              aria-disabled={course.preview || undefined}
              disabled={status === "loading"}
              aria-busy={status === "loading"}
            >
              {label}
            </button>
          )}

          {trust.length > 0 && !isInHouse && !undated && !full && (
            <Fold hidden={compact} className="rt-bk__fold--trust">
              <ul className="rt-bs__trust">
                {trust.map((t) => (
                  <li key={t}><Check /> <span>{t}</span></li>
                ))}
              </ul>
            </Fold>
          )}
        </div>

        {others.map((m) => (
          <label key={m} className="rt-br">
            <input type="radio" name="rt-bk-mode" value={m} checked={false} onChange={() => setMode(m)} />
            <span className="rt-bs__radio" aria-hidden="true" />
            <span className="rt-br__text">
              <span className="rt-br__name">{modeLabel(m)}</span>
              <strong className="rt-br__from">{m === "inhouse" ? QUOTE_TEXT : !hasDates(course, m) ? NO_DATES : allFull(course, m) ? ALL_FULL : `From ${formatPrice(fromFor(m))}`}</strong>
            </span>
          </label>
        ))}
      </fieldset>

      <SaveFooter />
    </div>
  );
}
