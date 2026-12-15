"use client";

import React from "react";
import { Choice } from "@/components/providerWorkspace/providerParts";
import { admin as A } from "@/data/admin";
import { Req } from "./adminParts";
import { describedBy, field } from "./contentParts";

const b = A.orders.bookSheet;
export const BLANK_LEARNER = { firstName: "", lastName: "", email: "", phone: "", firstAid: "" };

/** The list resized to `n` places: new blocks empty, the last ones dropped. */
export const sizedLearners = (list, n) => (n > list.length ? [...list, ...Array.from({ length: n - list.length }, () => ({ ...BLANK_LEARNER }))] : list.slice(0, n));

const EMAIL = /^\S+@\S+\.\S+$/;
/** Each block's problems, keyed `l<i>.<field>` (the server checks the same again). `asks`: the SIA first aid question is asked. */
export function learnerErrors(learners, asks) {
  const found = {};
  const emails = learners.map((l) => l.email.trim().toLowerCase());
  learners.forEach((l, i) => {
    if (!l.firstName.trim()) found[`l${i}.firstName`] = b.errFirstName;
    if (!l.lastName.trim()) found[`l${i}.lastName`] = b.errLastName;
    if (!EMAIL.test(l.email.trim())) found[`l${i}.email`] = b.errEmail;
    else if (emails.indexOf(emails[i]) !== i) found[`l${i}.email`] = b.errTwice;
    if (l.phone.trim() && l.phone.replace(/\D/g, "").length < 10) found[`l${i}.phone`] = b.errPhone;
    if (asks && !l.firstAid) found[`l${i}.firstAid`] = b.errFirstAid;
  });
  return found;
}

// Book for a customer's learners (decided 15 Dec 2026): one block per place with first name, last name, email and an optional phone,
// and on an SIA course's classroom date each learner's first aid answer, as the checkout asks them. "Copy from customer" fills a block
// with the customer (they often attend), offered until one block holds the customer's email (one person once per date).
export default function BookLearners({ learners, onChange, errors, clearError, buyer, firstAid }) {
  const buyerEmail = buyer.email.trim().toLowerCase();
  const canCopy = buyer.name.trim().length > 1 && EMAIL.test(buyerEmail) && !learners.some((l) => l.email.trim().toLowerCase() === buyerEmail);
  const set = (i, k, value) => {
    onChange(learners.map((l, n) => (n === i ? { ...l, [k]: value } : l)));
    clearError(`l${i}.${k}`);
  };
  const copy = (i) => {
    const [first, ...rest] = buyer.name.trim().split(/\s+/);
    onChange(learners.map((l, n) => (n === i ? { ...l, firstName: first ?? "", lastName: rest.join(" "), email: buyer.email.trim() } : l)));
    ["firstName", "lastName", "email"].forEach((k) => clearError(`l${i}.${k}`));
  };
  const input = (i, k, props = {}) => {
    const id = `rt-bk-l${i}-${k}`;
    const err = errors[`l${i}.${k}`];
    return field(id, <>{b[k]}{k !== "phone" && <Req />}</>, null, err,
      <input id={id} value={learners[i][k]} onChange={(e) => set(i, k, e.target.value)} aria-invalid={err ? true : undefined} aria-describedby={describedBy(id, null, err)} autoComplete="off" {...props} />);
  };
  return (
    <section className="rt-adm-book__learners" aria-labelledby="rt-bk-learners-h">
      <h3 id="rt-bk-learners-h" className="rt-adm-book__lh">{b.learners}</h3>
      <p className="rt-acc__note">{b.learnersIntro}</p>
      {firstAid && <p className="rt-acc__note">{firstAid}</p>}
      {errors.learners && <p className="rt-q__err" id="rt-bk-learners-e" role="alert"><span className="rt-sr">Error: </span>{errors.learners}</p>}
      {learners.map((l, i) => (
        <fieldset key={i} className="rt-adm-book__learner">
          <legend>{b.learner(i + 1, learners.length)}</legend>
          {canCopy && <button type="button" className="rt-adm-book__copy" onClick={() => copy(i)}>{b.copyBuyer}</button>}
          <div className="rt-adm-couponform__two">
            {input(i, "firstName", { type: "text" })}
            {input(i, "lastName", { type: "text" })}
          </div>
          <div className="rt-adm-couponform__two">
            {input(i, "email", { type: "email" })}
            {input(i, "phone", { type: "tel" })}
          </div>
          {firstAid !== null && firstAid !== undefined && (
            <Choice name={`rt-bk-l${i}-firstAid`} legend={b.firstAid} value={l.firstAid} onChange={(v) => set(i, "firstAid", v)}
              options={["have", "need"].map((v) => ({ value: v, label: b.firstAidOptions[v] }))} error={errors[`l${i}.firstAid`]} />
          )}
        </fieldset>
      ))}
    </section>
  );
}
