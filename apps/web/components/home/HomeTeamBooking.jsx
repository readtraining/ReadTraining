"use client";
import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { teamBooking as d } from "@/data/home";
import { useNav } from "@/lib/navContext";
import { ENQUIRY_KINDS, MAX_PEOPLE, quoteLink } from "@/lib/enquiries";
import { TEAM } from "@/lib/teamTraining";
import FormGate from "@/components/forms/FormGate";

// For employers: dark band with a short intro on the left and a "team quote" mini form on the right.
export default function HomeTeamBooking() {
  const router = useRouter();
  const icons = ["icon-person-3", "icon-save-money", "icon-location"];
  // the subjects with live courses (useNav)
  const { subjects } = useNav();
  const [form, setForm] = useState({ subject: "", people: "6", kind: "onsite", where: "" });
  const subject = form.subject || subjects[0]?.name || "";
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = (e) => {
    e.preventDefault();
    router.push(quoteLink({ about: subject, people: form.people, kind: form.kind, where: form.where.trim() })); // the form there takes these as they are
  };

  return (
    <section id="employers" className="layout-pt-lg layout-pb-lg rt-band">
      <div className="container">
        <div className="row y-gap-40 justify-between items-center">
          <div className="col-xl-5 col-lg-6">
            <div className="rt-eyebrow rt-eyebrow--pill -onDark"><span className="rt-eyebrow__dot"></span>{d.eyebrow}</div>
            <h2 className="sectionTitle__title text-white mt-20" style={{ maxWidth: "20ch" }}>{d.title}</h2>
            <p className="sectionTitle__text" style={{ color: "rgba(255,255,255,0.72)", maxWidth: 520 }}>{d.text}</p>

            <div className="rt-band__list mt-30">
              {d.features.map((f, i) => (
                <div key={f.id} className="rt-band__row">
                  <span className="rt-band__ico"><i className={`${icons[i]} text-16`}></i></span>
                  <div>
                    <div className="rt-band__rowTitle">{f.title}</div>
                    <div className="rt-band__rowText">{f.text}</div>
                  </div>
                </div>
              ))}
            </div>

          </div>

          <div className="col-xl-6 col-lg-6">
            <FormGate form="quote">
            <form onSubmit={submit} className="rt-quote" noValidate>
              <div className="rt-quote__head">
                <div>
                  <div className="rt-quote__title">Get a team quote</div>
                  <div className="rt-quote__text">Tell us what you need. We reply within one working day.</div>
                </div>
                <span className="rt-quote__badge"><i className="icon-wall-clock text-12 mr-5"></i>Free, no obligation</span>
              </div>

              <div className="rt-quote__grid">
                <label className="rt-field">
                  <span>Course subject</span>
                  <select name="subject" value={subject} onChange={set("subject")}>
                    {subjects.map((s) => <option key={s.slug}>{s.name}</option>)}
                  </select>
                </label>
                <label className="rt-field">
                  <span>Number of learners</span>
                  <input name="people" type="number" min={1} max={MAX_PEOPLE} inputMode="numeric" value={form.people} onChange={set("people")} />
                </label>
                <label className="rt-field">
                  <span>What you need</span>
                  <select name="kind" value={form.kind} onChange={set("kind")}>
                    {ENQUIRY_KINDS.map((k) => <option key={k} value={k}>{TEAM.enquiry.kinds[k].title}</option>)}
                  </select>
                </label>
                <label className="rt-field">
                  <span>Location or postcode</span>
                  <input name="where" value={form.where} onChange={set("where")} placeholder="e.g. Manchester or M1" />
                </label>
              </div>

              <div className="rt-quote__foot">
                <button type="submit" className="button -md -purple-1 text-white">
                  {d.secondary} <i className="icon-arrow-right text-13 ml-10"></i>
                </button>
                <Link href={d.href} className="rt-quote__alt">Or book online for your team <i className="icon-arrow-right text-11 ml-5"></i></Link>
              </div>

              <div className="rt-quote__next">
                {d.next.map((n, i) => (
                  <div key={n.title} className="rt-quote__step">
                    <span className="rt-quote__stepNum">{i + 1}</span>
                    <div>
                      <div className="rt-quote__stepTitle">{n.title}</div>
                      <div className="rt-quote__stepText">{n.text}</div>
                    </div>
                  </div>
                ))}
              </div>
            </form>
            </FormGate>
          </div>
        </div>
      </div>
    </section>
  );
}
