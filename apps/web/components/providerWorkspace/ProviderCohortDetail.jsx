"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Toast from "@/components/courses/Toast";
import { api } from "@/lib/trpc/react";
import { useProviderAccess } from "@/lib/providerAccess";
import { useFromLink } from "@/lib/backLink";
import { errorText } from "@/lib/useMe";
import { formatPrice } from "@/lib/format";
import { methodName } from "@/lib/taxonomy";
import { ErrorState } from "@/components/states/States";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { Empty, Loading, Pill, RowMenu, Toggle } from "./providerParts";
import { CancelSheet, CohortForm, CohortStatus, DeleteSheet, MoveSheet, Seats, cohortState, dayRange, deletable, monthShort, timeRange, todayIso, tutorOptions } from "./ProviderCohorts";
import { awaitingApproval } from "@readtraining/permissions";
import { pw } from "@/data/providerWorkspace";
import { includedList } from "@/lib/packages";
import LearnersList from "./LearnersList";

// One run of a course (Manage cohort), from the API: its course, dates and times, venue or joining link, places, price,
// whether it takes bookings and its tutor, with Edit, Move to another course, Cancel and Delete. Learners appear under it once booking opens (a later
// milestone); until then the list is empty.

const useCohort = (cohortId) => {
  const { organisationId } = useProviderAccess();
  return api.provider.cohorts.get.useQuery({ organisationId, cohortId }, { enabled: Boolean(organisationId), retry: false });
};

// The page's heading: the cohort's course and dates.
export function CohortDetailTitle({ cohortId, fallback }) {
  const k = useCohort(cohortId).data;
  return k ? `${k.courseTitle}, ${dayRange(k.startsOn, k.endsOn)}` : fallback;
}

export default function ProviderCohortDetail({ cohortId }) {
  const router = useRouter();
  const { organisationId, can, status: providerStatus, staff } = useProviderAccess();
  // a provider our team hasn't approved yet keeps its dates' bookings off until it is approved (the API refuses them too)
  const waiting = !staff && awaitingApproval(providerStatus);
  const link = useFromLink();
  const query = useCohort(cohortId);
  const utils = api.useUtils();
  const bookable = api.provider.cohorts.setBookable.useMutation();
  const assignTutor = api.provider.cohorts.setTutor.useMutation();
  // the team members who can teach (the tutor menu): for those who see every date
  const tutorsQ = api.provider.cohorts.tutors.useQuery({ organisationId }, { enabled: Boolean(organisationId) && can("provider.cohorts.view"), retry: false });
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [moving, setMoving] = useState(false);
  const [toast, setToast] = useState(null);
  const [said, setSaid] = useState(""); // bookings on or off and the tutor are on screen already, so they are only read out
  // bookings on or off shows at once, before the cohort loads again; gone again if the save fails
  const [bookableNow, setBookableNow] = useState(null);
  const k = query.data && (bookableNow === null ? query.data : { ...query.data, bookable: bookableNow });

  const [tutorError, setTutorError] = useState(""); // a refused tutor: shown under the field until it is changed again
  if (query.error?.data?.code === "NOT_FOUND") return <Empty title="This cohort was not found" text="It may have been deleted." action={{ href: "/provider/cohorts", label: "All cohorts" }} />;
  if (query.isError) return <ErrorState title="We couldn't load this cohort" text="Check your connection, then try again." onRetry={() => query.refetch()} />;
  if (!k) return <Loading detail />;

  const edit = can("provider.cohorts.edit");
  const status = cohortState(k);
  const cancelled = Boolean(k.cancelledAt);
  const refresh = () =>
    Promise.all([
      utils.provider.cohorts.get.invalidate({ organisationId, cohortId }),
      utils.provider.cohorts.list.invalidate(),
      utils.provider.courses.list.invalidate({ organisationId }),
      utils.provider.courses.get.invalidate(),
    ]);
  // the venue's name, its address under it ("6 London Street, London EC3R 7LP")
  const address = k.venue ? [k.venue.street, [k.venue.city, k.venue.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "";
  const toggle = () => {
    const to = !k.bookable;
    setBookableNow(to);
    bookable.mutate({ organisationId, cohortId, bookable: to }, {
      onSuccess: async () => { setSaid(to ? "Bookings turned on" : "Bookings turned off"); await refresh(); setBookableNow(null); },
      onError: (e) => { setBookableNow(null); setToast({ message: errorText(e), error: true }); },
    });
  };

  // only the tutor changes (nothing else on the dates is sent, so a colleague's change to them stays)
  // a refusal (the tutor teaches at the same time somewhere else) shows under the field until the tutor is changed again
  const setTutor = (v) => {
    setTutorError("");
    assignTutor.mutate({ organisationId, cohortId, tutorUserId: v || null }, {
      onSuccess: () => { setSaid(v ? "Tutor assigned" : "Tutor removed"); refresh(); },
      onError: (e) => setTutorError(errorText(e)),
    });
  };
  const tutors = tutorsQ.data || [];
  const today = todayIso();
  const running = !cancelled && k.endsOn >= today; // not cancelled or finished: its dates, bookings and course can still change
  // the head card's ⋯: the rarer actions, the destructive ones last and in red (the cohort list's ⋯ offers the same)
  const more = edit ? [
    ...(running ? [{ label: "Move to another course", onClick: () => setMoving(true) }, { label: "Cancel cohort", onClick: () => setCancelling(true), danger: true }] : []),
    ...(deletable(k, today) ? [{ label: "Delete cohort", onClick: () => setDeleting(true), danger: true }] : []),
  ] : [];
  // the bookings switch: only while it can be changed; otherwise the state as a pill, with the reason when the provider waits for approval
  const canSwitch = edit && running && !k.optionClosed && !(waiting && !k.bookable);
  const times = k.sessions.every((s) => s.from === k.sessions[0]?.from && s.to === k.sessions[0]?.to) && k.sessions[0] ? timeRange(k.sessions[0]) : "";
  const count = k.sessions.length;
  // while the cohort runs, where each session stands shows without words, as a calendar does: a finished one greyed out, the
  // one under way today with the brand's solid date tile (a cancelled or finished cohort has neither)
  const marking = status === "progress";
  const stateOf = (s) => (!marking ? "" : (s.end || s.date) < today ? "done" : s.date <= today ? "now" : "");

  return (
    <div className="rt-acc__stack">
      {/* the head card, as a course's overview: its status and summary, Edit, and the ⋯ for the rest; then what a provider checks
          and changes most (places, bookings, tutor) */}
      <section className="rt-acc__card rt-pws-cohd__head" aria-label="Cohort summary">
        <div className="rt-pws-cohd__top">
          <div className="rt-pws-cohd__meta">
            <CohortStatus k={k} status={status} bookings={false} />
            <span>{[methodName(k.method), `${count} ${count === 1 ? "session" : "sessions"}`, times].filter(Boolean).join(" · ")}</span>
          </div>
          {(more.length > 0 || (edit && running)) && (
            <div className="rt-pws-cohd__actions">
              {edit && running && <button type="button" className="button -md -purple-1 text-white" onClick={() => setEditing(true)}>Edit cohort</button>}
              {more.length > 0 && <RowMenu label="More actions" title="More actions" items={more} trigger={<span aria-hidden="true">•••</span>} triggerClass="rt-rowmenu__btn" />}
            </div>
          )}
        </div>
        {/* our own sentence, then the provider's reason on a line of its own, in quotes as typed (never run into our words) */}
        {cancelled && (
          <div className="rt-acc__notice -warn rt-pws-cohd__cancelled" role="status">
            <p>This cohort is cancelled.{k.waiting > 0 ? ` ${k.waiting === 1 ? "1 booking is waiting for its customer’s choice" : `${k.waiting} bookings are waiting for their customers’ choice`}: a full refund or another date.` : ""}</p>
            {k.cancelReason && <p>Reason given to customers: “{k.cancelReason}”</p>}
          </div>
        )}
        {/* its learning option isn't taking bookings on the course: these dates can't be booked until it takes them again */}
        {!cancelled && k.optionClosed && (
          <p className="rt-acc__notice -warn" role="status">{methodName(k.method)} isn’t taking new bookings on this course, so nobody can book these dates.{can("provider.courses.edit") && <> <Link href={link(`/provider/courses/${k.courseId}?tab=mode`)} className="rt-cd__link">Take bookings again in Learning options</Link></>}</p>
        )}
        <dl className="rt-pws-cohd__stats">
          <div>
            <dt>Places</dt>
            <dd><Seats booked={k.taken ?? 0} max={k.capacity} long /></dd>
          </div>
          <div>
            <dt>Bookings</dt>
            <dd>
              {canSwitch
                ? <Toggle id="rt-coh-det-book" checked={Boolean(k.bookable)} onChange={toggle} disabled={bookable.isPending} label={<>{k.bookable ? "Open" : "Closed"}<span className="rt-sr"> for bookings</span></>} />
                : !cancelled && k.optionClosed
                  ? <Pill tone="warn">Stopped</Pill>
                  : <Pill tone={k.bookable && running ? "ok" : "muted"}>{k.bookable && running ? "Open" : "Closed"}</Pill>}
              {edit && running && !k.optionClosed && waiting && !k.bookable && <small>{pw.notApproved.bookings}</small>}
              {/* learners book only dates still to start (dateProblem "started" in the API's lib/bookings.mts); our team can still add a place */}
              {running && k.startsOn <= today && <small>Started: learners can no longer book online.</small>}
            </dd>
          </div>
          <div>
            <dt>Tutor</dt>
            <dd>
              {edit && !cancelled && tutors.length ? (
                <div className="rt-field rt-adm-select">
                  <FieldSelect id="rt-coh-det-tutor" label="Tutor" value={k.tutorUserId || ""} onChange={setTutor} options={tutorOptions(tutors, k)} disabled={assignTutor.isPending} invalid={Boolean(tutorError)} describedBy={tutorError ? "rt-coh-det-tutor-e" : undefined} compact />
                </div>
              ) : (k.tutorName || <span className="rt-adm-muted">Not assigned</span>)}
              {tutorError && <p className="rt-q__err rt-pws-coh__tutorerr" id="rt-coh-det-tutor-e" role="alert"><span className="rt-sr">Error: </span>{tutorError}</p>}
            </dd>
          </div>
        </dl>
      </section>

      <section className="rt-acc__card" aria-labelledby="rt-coh-det-h">
        <h2 className="rt-acc__h2" id="rt-coh-det-h">Cohort details</h2>
        <dl className="rt-pws-coh__details">
          {/* every value on one line: the venue's name, a comma and its address in grey (as an address is written); the price, its
              old price crossed out, then the VAT note in grey */}
          <div><dt>Course</dt><dd><Link href={link(`/provider/courses/${k.courseId}`)} className="rt-pws-cohd__link">{k.courseTitle}</Link></dd></div>
          {k.details && <div><dt>Cohort structure</dt><dd>{k.details}</dd></div>}
          <div><dt>{k.method === "classroom" ? "Venue" : "Joining link"}</dt><dd>{k.method === "classroom" ? (k.venue ? <span className="rt-pws-cohd__line"><span>{k.venue.name}{address ? "," : ""}</span>{address && <small>{address}</small>}</span> : <span className="rt-adm-muted">Not added yet</span>) : k.joinUrl ? <a href={k.joinUrl} target="_blank" rel="noopener noreferrer" className="rt-pws-ce__url">{k.joinUrl}</a> : <span className="rt-adm-muted">Not added yet</span>}</dd></div>
          <div><dt>Price</dt><dd className="rt-pws-cohd__line"><span>{k.planId ? "From " : ""}{formatPrice(k.pricePence / 100)}</span>{k.wasPricePence ? <s>{formatPrice(k.wasPricePence / 100)}</s> : null}<small>Including any VAT you charge</small></dd></div>
        </dl>
      </section>

      <section className="rt-acc__card" aria-labelledby="rt-coh-ses-h">
        <h2 className="rt-acc__h2" id="rt-coh-ses-h">Sessions <span className="rt-pws-cohd__count">{count}</span></h2>
        {/* one row per session: the cohort list's date tile, its days and how many days, its times on the right (under the days on
            phones) */}
        <ol className="rt-pws-cohd__sessions">
          {k.sessions.map((s, i) => {
            const last = s.end || s.date;
            const days = Math.round((new Date(`${last}T00:00:00Z`) - new Date(`${s.date}T00:00:00Z`)) / 86400000) + 1;
            const state = stateOf(s);
            return (
              <li key={`${s.date}-${i}`} className={state ? `-${state}` : undefined}>
                <span className="rt-pws-coh__date" aria-hidden="true"><small>{monthShort(s.date)}</small><b>{Number(s.date.slice(8))}</b></span>
                <div>
                  <b>{dayRange(s.date, last)}</b>
                  <small>{days === 1 ? "1 day" : `${days} days`}</small>
                </div>
                <span className="rt-pws-cohd__time">{timeRange(s)}</span>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="rt-acc__card" aria-labelledby="rt-coh-ppl-h">
        <h2 className="rt-acc__h2" id="rt-coh-ppl-h">Learners</h2>
        <DateLearners cohortId={cohortId} taken={k.taken ?? 0} />
      </section>

      <CohortForm open={editing} onClose={() => setEditing(false)} cohort={k} onSaved={() => { setEditing(false); refresh(); setToast({ message: "Cohort saved" }); }} />
      <CancelSheet cohort={cancelling ? k : null} onClose={() => setCancelling(false)} onDone={(reason) => {
        // cancelled shows at once (no bookings, its reason, no more Edit, Move or Cancel); the cohort then loads again behind it
        utils.provider.cohorts.get.setData({ organisationId, cohortId }, (old) => (old ? { ...old, cancelledAt: new Date().toISOString(), cancelReason: reason, bookable: false } : old));
        setBookableNow(null);
        setCancelling(false);
        refresh();
        setToast({ message: "Cohort cancelled" });
      }} />
      <MoveSheet cohort={moving ? k : null} onClose={() => setMoving(false)} onDone={(title) => { setMoving(false); refresh(); utils.provider.courses.list.invalidate(); setToast({ message: `Moved to ${title}` }); }} />
      <DeleteSheet cohort={deleting ? k : null} onClose={() => setDeleting(false)} onCancelInstead={() => { setDeleting(false); setCancelling(true); }} onDone={() => { utils.provider.cohorts.list.invalidate(); router.push("/provider/cohorts"); }} />
      <Toast toast={toast} onDone={() => setToast(null)} />
      <p className="rt-sr" aria-live="polite">{said}</p>
    </div>
  );
}

// The learners booked on these dates (M4-35; API provider.learners.onDate): one row per place, with their order (for the roles
// that open orders) and its status; places our team booked without names are counted under them. The register, results and
// certificates come later.
function DateLearners({ cohortId, taken }) {
  const { organisationId, sees } = useProviderAccess();
  const link = useFromLink();
  const allowed = sees("provider.learners.view");
  const query = api.provider.learners.onDate.useQuery({ organisationId, cohortId }, { enabled: Boolean(organisationId) && allowed });
  if (!allowed) return <Empty inCard title={taken ? `${taken} ${taken === 1 ? "place" : "places"} booked` : "No learners yet"} />;
  if (query.isLoading) return <Loading rows={1} />;
  if (query.error) return <ErrorState inCard onRetry={() => query.refetch()} />;
  const { learners, unnamedPlaces, orders } = query.data;
  if (!learners.length && !unnamedPlaces) return <Empty inCard title="No learners yet" text="Learners booked on these dates show here." />;
  const copy = pw.orders;
  return (
    <>
      {learners.length > 0 && (
        // the same table as an order's learners, with each learner's order (its package and status) as one more column
        <LearnersList learners={learners} link={link} order={(l) => (
          <>
            {orders ? <Link href={link(`/provider/orders/${l.orderRef}`)}>{l.orderRef}</Link> : l.orderRef}
            {(l.packageName || l.packageIncludes?.length || l.status !== "paid") && (
              <small>{[l.packageName, l.packageIncludes?.length ? `Includes ${includedList(l.packageIncludes, "provider")}` : "", l.status !== "paid" ? copy.statuses[l.status] : ""].filter(Boolean).join(" · ")}</small>
            )}
          </>
        )} />
      )}
      {unnamedPlaces > 0 && <p className={`rt-acc__note${learners.length ? " rt-adm-mt" : ""}`}>{unnamedPlaces}{learners.length ? " more" : ""} {unnamedPlaces === 1 ? "place was" : "places were"} booked by our team without the learners’ names. Contact us for them.</p>}
    </>
  );
}
