"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { IN_HOUSE_NOTE, enquireHref, useBooking } from "./BookingProvider";
import TeamQuoteButton from "./TeamQuoteButton";
import { ALL_FULL, NO_DATES, modeLabel } from "@/lib/courseModes";
import { TEAM } from "@/lib/teamTraining";
import { formatPrice, formatWeekdayDate } from "@/lib/format";

// Fixed bar at 991px and under. It appears only once the booking card's button has scrolled out of view above the screen.
// Team training follows the card: no price, and the button becomes "Get a team quote". A course with dates shows its lowest price and how
// many dates there are, and Book now opens them, as the card's (nothing is chosen for the learner).
export default function MobileBuyBar() {
  const { course, session, mode, isInHouse, undated, full, status, cardButtonRef, price, fromPrice, bookNow, summaryFor } = useBooking();
  const [visible, setVisible] = useState(false);

  // Visible once the card's button is fully above the top of the screen. A scroll check (rAF-throttled) is used instead of
  // an IntersectionObserver because the observer stays silent when the page jumps from below the button to above it
  // (for example after tapping a section link), which would leave the bar hidden.
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      const btn = cardButtonRef.current;
      if (btn) setVisible(btn.getBoundingClientRect().bottom < 0);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    check();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [cardButtonRef, isInHouse]);

  const label = status === "loading" ? "Booking" : status === "error" ? "Try again" : "Book now";
  if (!mode || (!isInHouse && !undated && !session)) return null;
  const sum = !isInHouse && mode !== "ondemand" ? summaryFor(mode) : null;

  return (
    <div className={`rt-cd__bar${visible ? " is-visible" : ""}`} aria-hidden={!visible} inert={!visible}>
      {undated || full ? (
        // the chosen option has no dates yet, or every date is full: it says so, with Enquire
        <>
          <div className="rt-cd__bar-info">
            <strong>{modeLabel(mode)}</strong>
            <span>{undated ? NO_DATES : ALL_FULL}</span>
          </div>
          <Link href={enquireHref()} className="button -md -purple-1 text-white rt-bar__btn" tabIndex={visible ? 0 : -1}>Enquire</Link>
        </>
      ) : isInHouse ? (
        <>
          <div className="rt-cd__bar-info">
            <strong>{TEAM.barTitle}</strong>
            <span>{IN_HOUSE_NOTE}</span>
          </div>
          <TeamQuoteButton className="button -md -purple-1 text-white rt-bar__btn" tabIndex={visible ? 0 : -1} />
        </>
      ) : (
        <>
          <div className="rt-cd__bar-info">
            <strong>{(sum ? sum.from : fromPrice) ? "From " : ""}{formatPrice(sum ? sum.price : price)}</strong>
            <span>{sum ? `${sum.count} ${sum.count === 1 ? "date" : "dates"} · next ${formatWeekdayDate(sum.next.date)}` : session.time}</span>
          </div>
          <button type="button" className={`button -md -purple-1 text-white rt-bar__btn${course.preview ? " rt-btn-off" : ""}`} onClick={bookNow} aria-haspopup={sum ? "dialog" : undefined} aria-disabled={course.preview || undefined} disabled={status === "loading"} tabIndex={visible ? 0 : -1}>
            {label}
          </button>
        </>
      )}
    </div>
  );
}
