"use client";

import React, { useId, useState } from "react";

// A booking's learners as a small table (decided 15 Dec 2026), on the booking page and the page after paying: Learner, and on an
// SIA classroom course First aid ("Booked", "Has a certificate", "Refunded", "Still needs one"), never a reference code (the order
// number and the receipt carry those). The signed-in learner first, with "(you)". Up to 5 rows, then "Show more" / "Show less", as
// the course page's lists do. `learners`: [{ name, me?, firstAid }] (firstAid: booked, refunded, have, need, or null when not asked).
const LIMIT = 5;
const FIRST_AID = { booked: "Booked", refunded: "Refunded", have: "Has a certificate", need: "Still needs one" };

export default function LearnersTable({ learners = [] }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const rows = [...learners.filter((l) => l.me), ...learners.filter((l) => !l.me)];
  const asks = rows.some((l) => l.firstAid);
  const shown = all ? rows : rows.slice(0, LIMIT);
  return (
    <div className="rt-people">
      <table className="rt-people__table" id={id}>
        <thead>
          <tr>
            <th scope="col">Learner</th>
            {asks && <th scope="col">First aid</th>}
          </tr>
        </thead>
        <tbody>
          {shown.map((l, i) => (
            <tr key={`${l.name}${i}`}>
              <td>{l.name}{l.me && <span className="rt-people__you"> (you)</span>}</td>
              {asks && <td className={`rt-people__fa -${l.firstAid || "none"}`}>{FIRST_AID[l.firstAid] || ""}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > LIMIT && (
        <button type="button" className="rt-people__more" aria-expanded={all} aria-controls={id} onClick={() => setAll((x) => !x)}>
          {all ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
