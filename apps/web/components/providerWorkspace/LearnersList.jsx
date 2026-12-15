"use client";

import React, { useId, useState } from "react";
import Link from "next/link";
import { Pill } from "./providerParts";

// The provider's learners on an order or a date (decided 15 Dec 2026): on a computer one compact row each, Name | Email | Phone |
// First aid (and, on a date, the Order with its package and status: `order(l)`); on a phone short stacked lines with a thin line
// between learners. The name opens the learner's page, the email and phone are mailto: / tel: links. First aid is a small pill only
// as wide as its words: "Booked", "Has a certificate" or "Needs one" (no reference code: the order number is at the top of the page,
// and a first aid refund, the only use of its code, is our team's, in the admin). Over 10 learners: the first 10, then "Show all N".
const LIMIT = 10;

function FirstAid({ value, booked }) {
  if (value === "need" && booked) return <Pill tone="info">Booked</Pill>;
  if (value === "need") return <Pill tone="warn">Needs one</Pill>;
  if (value === "have") return <Pill tone="ok">Has a certificate</Pill>;
  return null;
}

export default function LearnersList({ learners = [], link = (href) => href, order = null }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const asks = learners.some((l) => l.firstAid);
  const shown = all ? learners : learners.slice(0, LIMIT);
  return (
    <>
      <table className={`rt-plearn${order ? " -order" : ""}`} id={id}>
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Email</th>
            <th scope="col">Phone</th>
            {asks && <th scope="col">First aid</th>}
            {order && <th scope="col">Order</th>}
          </tr>
        </thead>
        <tbody>
          {shown.map((l) => (
            <tr key={l.key}>
              <td className="rt-plearn__name"><Link href={link(`/provider/learners/${l.key}`)} className="rt-adm-strong">{l.name}</Link></td>
              <td><a href={`mailto:${l.email}`}>{l.email}</a></td>
              <td>{l.phone ? <a href={`tel:${l.phone.replace(/[^\d+]/g, "")}`}>{l.phone}</a> : <span className="rt-plearn__none">No phone</span>}</td>
              {asks && <td className="rt-plearn__facell">{l.firstAid ? <FirstAid value={l.firstAid} booked={l.firstAidRef} /> : null}</td>}
              {order && <td className="rt-plearn__order">{order(l)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {learners.length > LIMIT && (
        <button type="button" className="rt-plearn__more" aria-expanded={all} aria-controls={id} onClick={() => setAll((x) => !x)}>
          {all ? "Show fewer" : `Show all ${learners.length}`}
        </button>
      )}
    </>
  );
}
