"use client";

import React from "react";
import { TEAM } from "@/lib/teamTraining";
import { useBooking } from "./BookingProvider";

// "Get a team quote", wherever it is on the course page (hero, booking card, mobile bar, the For business section): opens the enquiry
// form on the page (BookingProvider openQuote). In the editors' Preview it is off, as Book now is.
export default function TeamQuoteButton({ ref, className = "", ...props }) {
  const { course, openQuote } = useBooking();
  return (
    <button ref={ref} type="button" className={`${className}${course.preview ? " rt-btn-off" : ""}`} aria-haspopup="dialog" aria-disabled={course.preview || undefined} onClick={openQuote} {...props}>{TEAM.cta}</button>
  );
}
