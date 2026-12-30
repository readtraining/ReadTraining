"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { sendForm } from "@/lib/forms";
import { focusFirstError } from "@/lib/focusFirstError";
import { EMPTY, ENQUIRY_KINDS, LIMITS, MAX_PEOPLE, enquiryProblems } from "@/lib/enquiries";
import { preloadHumanCheck } from "@/lib/humanCheck";
import { TEAM } from "@/lib/teamTraining";
import { errorsFrom } from "@/lib/useMe";
import { topBar } from "@/data/home";
import FormGate from "@/components/forms/FormGate";
import TextArea from "@/components/forms/TextArea";

const w = TEAM.enquiry;

// The team training enquiry (M5-29): the kind first (at your workplace, or places on dates already running), then who is asking and
// what they need. One form for the course page's pop-up (EnquiryDialog) and /quote. The course is the page's (`course`: { id, title }),
// or a catalogue subject's name (`about`), shown by the caller and never typed here. `start`: what a link already said (kind, people,
// place). Once sent it shows the server's reference and who will reply. `onState({ dirty, busy, sent })` lets the pop-up ask before
// closing over typed answers. Sent through the `quote` switch in lib/forms.js.
function EnquiryFields({ course = null, about = null, start = {}, onState, children }) {
  const [values, setValues] = useState({ ...EMPTY, ...start });
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState("idle"); // idle | sending | sent
  const [failed, setFailed] = useState("");
  const [answer, setAnswer] = useState(null); // { ref, provider }
  const formRef = useRef(null);
  const doneRef = useRef(null);
  const first = useRef(values);
  const dirty = status !== "sent" && Object.keys(EMPTY).some((k) => values[k] !== first.current[k]);

  useEffect(preloadHumanCheck, []);
  useEffect(() => onState?.({ dirty, busy: status === "sending", sent: status === "sent" }), [dirty, status]); // eslint-disable-line react-hooks/exhaustive-deps -- onState is a setter
  // the button that sent it has gone: the answer takes the focus, so it is read out
  useEffect(() => { if (status === "sent") doneRef.current?.focus({ preventScroll: true }); }, [status]);

  const set = (k) => (e) => {
    const value = e.target.value;
    setValues((v) => ({ ...v, [k]: value }));
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (status === "sending") return;
    const found = enquiryProblems(values);
    setErrors(found);
    setFailed("");
    if (Object.keys(found).length) return focusFirstError(formRef.current);
    setStatus("sending");
    try {
      setAnswer(await sendForm("quote", { ...values, courseId: course?.id ?? null, about }));
      setStatus("sent");
    } catch (error) {
      setStatus("idle");
      const { fields, general } = errorsFrom(error);
      const known = Object.fromEntries(Object.entries(fields).filter(([k]) => k in EMPTY));
      setErrors(known);
      if (Object.keys(known).length) focusFirstError(formRef.current);
      // a refusal in the server's own words (the bot check, too many sent); anything else is ours to say
      else setFailed(error?.data || /person/.test(error?.message ?? "") ? general || w.failed : w.failed);
    }
  };

  if (status === "sent") {
    return (
      <div className="rt-q__done" role="status">
        <h2 ref={doneRef} tabIndex={-1}>{w.sent.title}</h2>
        <p className="rt-contact__ref">Your reference: <strong>{answer.ref}</strong></p>
        <p>{answer.provider ? w.sent.provider.replaceAll("{provider}", answer.provider) : w.sent.us}</p>
        {children}
      </div>
    );
  }

  const field = (name, label, props = {}, hint) => {
    const describedBy = [errors[name] && `rt-eq-${name}-e`, hint && `rt-eq-${name}-h`].filter(Boolean).join(" ") || undefined;
    const common = { id: `rt-eq-${name}`, name, value: values[name], onChange: set(name), maxLength: LIMITS[name], "aria-invalid": errors[name] ? true : undefined, "aria-describedby": describedBy };
    return (
      <div className="rt-field">
        <label htmlFor={common.id}>{label}</label>
        {hint && <small className="rt-field__hint" id={`rt-eq-${name}-h`}>{hint}</small>}
        {errors[name] && <p className="rt-q__err" id={`rt-eq-${name}-e`}><span className="rt-sr">Error: </span>{errors[name]}</p>}
        {props.as === "textarea" ? <TextArea rows={4} {...common} /> : <input type="text" {...common} {...props} />}
      </div>
    );
  };

  return (
    <form ref={formRef} className="rt-q__form" onSubmit={onSubmit} noValidate>
      <fieldset className="rt-ck__ways rt-eq__kinds" aria-describedby={errors.kind ? "rt-eq-kind-e" : undefined}>
        <legend>{w.kindLegend}</legend>
        {errors.kind && <p className="rt-q__err" id="rt-eq-kind-e"><span className="rt-sr">Error: </span>{errors.kind}</p>}
        {ENQUIRY_KINDS.map((k) => (
          <label key={k} className={`rt-ck__way${values.kind === k ? " is-on" : ""}`}>
            <input type="radio" name="kind" value={k} checked={values.kind === k} onChange={set("kind")} aria-invalid={errors.kind ? true : undefined} />
            <span><b>{w.kinds[k].title}</b><small>{w.kinds[k].text}</small></span>
          </label>
        ))}
      </fieldset>
      <div className="rt-contact__pair">
        {field("name", "Your name", { autoComplete: "name" })}
        {field("email", "Work email", { type: "email", autoComplete: "email", inputMode: "email", spellCheck: false })}
      </div>
      <div className="rt-contact__pair">
        {field("phone", "Phone (optional)", { type: "tel", autoComplete: "tel" })}
        {field("company", "Company (optional)", { autoComplete: "organization" })}
      </div>
      <div className="rt-contact__pair">
        {field("people", "Number of people", { type: "number", min: 1, max: MAX_PEOPLE, inputMode: "numeric", autoComplete: "off", maxLength: undefined })}
        {field("location", "Town or postcode (optional)", { autoComplete: "off" })}
      </div>
      {field("preferredDates", "Dates that suit you (optional)", { autoComplete: "off", placeholder: "e.g. weekdays in March" })}
      {field("message", "Anything else we should know? (optional)", { as: "textarea" }, course || about ? undefined : w.whichCourse)}
      {failed && <p className="rt-q__err" role="alert">{failed} You can also call us on <a href={topBar.phoneHref}>{topBar.phone}</a>.</p>}
      <button type="submit" className="button -md -purple-1 text-white rt-btn-block rt-q__submit" disabled={status === "sending"} aria-busy={status === "sending"}>
        {status === "sending" ? "Sending…" : w.send}
      </button>
      <p className="rt-benefit__text rt-contact__privacy">{w.privacy} <Link href="/privacy-policy" target="_blank">Privacy Policy<span className="rt-sr"> (opens in a new tab)</span></Link>.</p>
    </form>
  );
}

// shown only when its switch in lib/forms.js holds a real send (otherwise the "coming soon" panel)
export default function EnquiryForm({ inCard = false, ...props }) {
  return (
    <FormGate form="quote" inCard={inCard}>
      <EnquiryFields {...props} />
    </FormGate>
  );
}
