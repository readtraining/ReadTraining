"use client";

import React, { useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import Sheet from "@/components/testPrep/runner/Sheet";
import { useContextElement } from "@/context/Context";
import { basket as copy } from "@/data/basket";
import { bookingOf } from "@/lib/basket";
import { BASKET_HREF } from "@/lib/routes";

// "Added to your basket" (the brief: after Book now or a package, a panel with "Continue shopping" and "Go to basket"): what went in
// (the course, its date, place, delegates and package, as the basket line shows them) and how many courses the basket holds. A date
// already in the basket gets its delegates added to that line, and the panel says so. No price: the basket shows the server's,
// with the learner's own discounts (M4-16), so the panel never shows a second figure. Continue shopping, × and Esc close it and
// focus goes back to the button that booked; Go to basket opens the basket. One panel for the course page and the course cards.
// `added`: { line, merged, quantity } from addCourseToCart (context/Context.js), or null when closed.
export default function AddedPanel({ added, onClose }) {
  const { cartCourses } = useContextElement();
  // it keeps what it showed while it fades out
  const shown = useRef(null);
  if (added) shown.current = added;
  const a = added ?? shown.current;
  if (!a) return null;
  const line = { ...a.line, quantity: a.quantity };
  const n = cartCourses.length;
  const w = copy.added;
  return (
    <Sheet
      open={Boolean(added)}
      onClose={onClose}
      title={<><span className="rt-added__tick" aria-hidden="true"><i className="icon-check"></i></span>{a.merged ? w.already : w.title}</>}
      closeLabel={w.more}
      className="rt-pws-set__confirm rt-added"
    >
      <div className="rt-pws-set__confirmbody">
        <div className="rt-added__item">
          {line.imageSrc && <Image width={96} height={64} src={line.imageSrc} alt="" className="rt-added__img" />}
          <div className="rt-added__text">
            <p className="rt-added__title">{line.title}</p>
            <p className="rt-added__facts">{bookingOf(line)}</p>
            {a.merged && <p className="rt-added__facts">{w.mergedNote.replace("{n}", a.quantity).replace("{s}", a.quantity === 1 ? "" : "s")}</p>}
          </div>
        </div>
        {n > 0 && <p className="rt-added__count">{w.count.replace("{n}", n).replace("{s}", n === 1 ? "" : "s")}</p>}
        <div className="rt-pws-set__actions">
          <Link href={BASKET_HREF} className="button -md -purple-1 text-white">{w.go}</Link>
          <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={onClose}>{w.more}</button>
        </div>
      </div>
    </Sheet>
  );
}
