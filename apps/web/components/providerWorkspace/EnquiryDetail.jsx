"use client";

import React, { useEffect, useState } from "react";
import { Pill, Said } from "@/components/admin/adminParts";
import { Choice } from "./providerParts";
import { formatOrderDay } from "./moneyParts";
import { Counter } from "./settingsForm";
import TextArea from "@/components/forms/TextArea";
import { enquiryWords as w } from "@/data/enquiries";
import { errorsFrom } from "@/lib/useMe";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { replyHref } from "./EnquiryList";

const d = w.detail;
const NOTE_MAX = 2000;

// One enquiry (M5-30, M5-32): everything the person sent, then the follow-up: its status and a private note, for someone who may
// change it (`note` is null for anyone else: the API never sends it). A save goes with the version read (`version`), so one saved
// somewhere else since is never overwritten: it is said, with a button to load the latest. `save(change)` saves and answers the
// enquiry as it stands; `reload()` reads it again. `children`: the page's own cards (our team's Pass to a provider), above the
// follow-up; `locked`: nothing can be changed here now (one already passed on). `named`: the admin's record pages carry their own
// h1 in the head card, where the workspace's have the page's title above.
export default function EnquiryDetail({ enquiry: e, save, reload, canChange, locked = null, named = false, children }) {
  return (
    <div className="rt-acc__stack">
      <section className="rt-acc__card" aria-labelledby="rt-eqd-ask">
        <div className="rt-acc__cardhead">
          {named ? <h1 className="rt-acc__h2" id="rt-eqd-ask">Enquiry {e.ref}</h1> : <h2 className="rt-acc__h2" id="rt-eqd-ask">{d.asked}</h2>}
          <Pill tone={w.tones[e.status]}>{w.statuses[e.status]}</Pill>
        </div>
        <dl className="rt-adm-dl">
          {!named && <div><dt>Reference</dt><dd>{e.ref}</dd></div>}
          <div><dt>Sent</dt><dd>{formatOrderDay(e.at)}</dd></div>
          <div><dt>Course</dt><dd>{e.about}</dd></div>
          <div><dt>Kind</dt><dd>{w.kindLong[e.kind]}</dd></div>
          {e.people && <div><dt>People</dt><dd>{w.people(e.people)}</dd></div>}
          {e.location && <div><dt>Where</dt><dd>{e.location}</dd></div>}
          {e.preferredDates && <div><dt>Dates that suit</dt><dd>{e.preferredDates}</dd></div>}
          <div><dt>{d.message}</dt><dd className="rt-eqd__message">{e.message || d.noMessage}</dd></div>
        </dl>
      </section>

      {e.wiped ? <p className="rt-acc__notice" role="status">{d.wiped}</p> : (
      <section className="rt-acc__card" aria-labelledby="rt-eqd-who">
        <h2 className="rt-acc__h2" id="rt-eqd-who">{d.contact}</h2>
        <dl className="rt-adm-dl">
          <div><dt>Name</dt><dd>{e.name}</dd></div>
          {e.company && <div><dt>Company</dt><dd>{e.company}</dd></div>}
          <div><dt>Email</dt><dd><a href={`mailto:${e.email}`}>{e.email}</a></dd></div>
          {e.phone && <div><dt>Phone</dt><dd><a href={`tel:${e.phone.replace(/[^\d+]/g, "")}`}>{e.phone}</a></dd></div>}
        </dl>
        <div className="rt-acc__actions rt-adm-mt"><a href={replyHref(e)} className="button -sm -outline-purple-1 text-purple-1">{d.reply}</a></div>
      </section>
      )}

      {children}

      {locked || e.wiped ? null : canChange ? <FollowUp key={e.ref} enquiry={e} save={save} reload={reload} /> : e.note != null ? (
        // a note this person may read but not change now (their provider is suspended): shown as it is
        <section className="rt-acc__card" aria-labelledby="rt-eqd-note-h2">
          <h2 className="rt-acc__h2" id="rt-eqd-note-h2">{d.note}</h2>
          <p className="rt-acc__note">{d.noteHint}</p>
          <p className="rt-eqd__message">{e.note || d.noNote}</p>
        </section>
      ) : <p className="rt-acc__note">{d.readOnly}</p>}
    </div>
  );
}

function FollowUp({ enquiry: e, save, reload }) {
  const [saved, setSaved] = useState({ status: e.status, note: e.note ?? "", version: e.version });
  const [status, setStatus] = useState(saved.status);
  const [note, setNote] = useState(saved.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null); // { text, stale, note }
  const [said, setSaid] = useState("");
  const dirty = status !== saved.status || note.trim() !== saved.note;
  useUnsavedChanges(dirty);
  const take = (x) => { setSaved({ status: x.status, note: x.note ?? "", version: x.version }); setStatus(x.status); setNote(x.note ?? ""); setError(null); };
  // read again in the background (another tab saved it): taken only while nothing here is unsaved
  useEffect(() => { if (e.version !== saved.version && !dirty && !busy) take(e); }, [e.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const onSubmit = async (ev) => {
    ev.preventDefault();
    if (busy || !dirty) return;
    setBusy(true);
    setError(null);
    setSaid("");
    try {
      take(await save({ ref: e.ref, status, note: note.trim(), seen: saved.version }));
      setSaid(d.saved);
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setError({ text: general || fields.note || d.failed, stale: err?.data?.code === "CONFLICT" });
    } finally {
      setBusy(false);
    }
  };
  const latest = async () => { const x = await reload(); if (x) take(x); };

  return (
    <section className="rt-acc__card" aria-labelledby="rt-eqd-work">
      <h2 className="rt-acc__h2" id="rt-eqd-work">{d.work}</h2>
      <form className="rt-q__form" onSubmit={onSubmit} noValidate>
        {error && (
          <div className={`rt-acc__notice ${error.stale ? "-warn" : "-critical"} rt-adm-arrange`} role="alert">
            <p>{error.text}</p>
            {error.stale && <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={latest}>{d.reload}</button>}
          </div>
        )}
        <Choice name="rt-eqd-status" legend={d.status} value={status} onChange={setStatus} options={Object.entries(w.statuses).map(([value, label]) => ({ value, label }))} disabled={busy} />
        <div className="rt-field">
          <label htmlFor="rt-eqd-note">{d.note}</label>
          <small className="rt-field__hint" id="rt-eqd-note-h">{d.noteHint}</small>
          <TextArea id="rt-eqd-note" rows={4} maxLength={NOTE_MAX} value={note} onChange={(ev) => setNote(ev.target.value)} autoComplete="off" aria-describedby="rt-eqd-note-h" />
          <Counter value={note} max={NOTE_MAX} />
        </div>
        <div className="rt-acc__actions">
          <button type="submit" className="button -md -purple-1 text-white" disabled={busy || !dirty} aria-busy={busy || undefined}>{busy ? "Saving…" : d.save}</button>
        </div>
      </form>
      <Said text={said} />
    </section>
  );
}
