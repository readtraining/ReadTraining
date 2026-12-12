"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { account } from "@/data/account";
import { api } from "@/lib/trpc/react";
import { bookingHref, calendarFile, directionsHref, goingAhead, statusOf, timeText, whenText, whereText } from "@/lib/myBookings";
import { EmptyState, ErrorState } from "@/components/states/States";

const copy = account.learning;
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", timeZone: "UTC" });
const TABS = ["upcoming", "completed"];

// The date tile of a place: its first day, or "Any time" for a self-paced course, "To be arranged" for a date not set yet
export function DateTile({ place }) {
  return (
    <div className="rt-acc__datetile" aria-hidden="true">
      {place.startsOn ? <><b>{DAY.format(new Date(`${place.startsOn}T00:00:00Z`))}</b><span>{MONTH.format(new Date(`${place.startsOn}T00:00:00Z`))}</span></> : <span className="-any">{place.mode === "self-paced" ? "Any time" : "To be arranged"}</span>}
    </div>
  );
}

// My learning (the client's "My learning", M4-41): every course the person is booked on, as the buyer or as one of its learners
// (API me.bookings.learning), one card each. Upcoming (soonest first, with those under way) and Completed (newest first). A card has
// when and where, the provider, who attends (a learner who didn't buy it sees only themself), the joining link of a live online
// course, Add to calendar and directions while it is to come, and View booking.
export default function AccountLearning() {
  const learning = api.me.bookings.learning.useQuery(undefined, { staleTime: 30_000 });
  const [tab, setTab] = useState("upcoming");
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("tab");
    if (TABS.includes(asked)) setTab(asked);
  }, []);
  if (learning.isLoading) return <p className="rt-acc__note" role="status">{copy.loading}</p>;
  if (learning.error) return <ErrorState title={copy.failed} onRetry={() => learning.refetch()} />;

  const places = learning.data.places;
  const groups = { upcoming: places.filter((p) => p.state !== "completed"), completed: places.filter((p) => p.state === "completed").reverse() };
  const pick = (t) => {
    setTab(t);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", t);
      window.history.replaceState(window.history.state, "", url);
    } catch {}
  };
  const list = groups[tab];

  return (
    <div className="rt-acc__stack">
      {!learning.data.emailConfirmed && <p className="rt-acc__notice" role="status">{copy.confirmEmail}</p>}
      <div className="rt-acc__tabs" role="group" aria-label="Show courses">
        {TABS.map((t) => (
          <button key={t} type="button" className={`rt-tr__filter${tab === t ? " is-on" : ""}`} aria-pressed={tab === t} onClick={() => pick(t)}>{copy.tabs[t]}<span className="rt-tr__filter-n">{groups[t].length}</span></button>
        ))}
      </div>
      <p className="rt-sr" aria-live="polite">{`${list.length} ${copy.tabs[tab].toLowerCase()} ${list.length === 1 ? "course" : "courses"}`}</p>
      {list.length ? (
        <div className="rt-acc__rows">
          {list.map((p) => <PlaceCard key={p.ref} place={p} />)}
        </div>
      ) : (
        <EmptyState large icon="icon-online-learning" headingLevel={2} title={copy.empty[tab].title} text={copy.empty[tab].text} action={{ href: account.dashboard.next.cta.href, label: account.dashboard.next.cta.label }} />
      )}
    </div>
  );
}

export function PlaceCard({ place: p }) {
  const [tone, words] = statusOf(p);
  const time = timeText(p);
  const toCome = goingAhead(p);
  const ics = toCome ? calendarFile(p) : null;
  const map = toCome ? directionsHref(p.venue) : null;
  return (
    <article className="rt-acc__row rt-acc__learn" aria-labelledby={`rt-ln-${p.ref}`}>
      <DateTile place={p} />
      <div className="rt-acc__rowmain">
        <h3 className="rt-acc__rowtitle" id={`rt-ln-${p.ref}`}>{p.href ? <Link href={p.href} className="rt-acc__plainlink">{p.title}</Link> : p.title}</h3>
        <p className="rt-acc__rowmeta">{whenText(p)}{time ? ` · ${time}` : ""}</p>
        <p className="rt-acc__rowmeta">{whereText(p)} · {p.provider}</p>
        {p.learners.length > 0 && <p className="rt-acc__rowsub">{account.detail.attending}: {p.learners.map((l) => (l.me ? `${l.name} (you)` : l.name)).join(", ")}</p>}
        {p.dateCancelled && <p className="rt-acc__note">{copy.dateCancelled}</p>}
        {toCome && p.joinUrl && (
          <p className="rt-acc__note">{copy.join.text} <a href={p.joinUrl} target="_blank" rel="noopener noreferrer" className="fb-textlink">{copy.join.link}<span className="rt-sr"> for {p.title}</span></a></p>
        )}
        {toCome && <p className="rt-acc__note">{p.mode === "self-paced" ? copy.selfPaced.replace("{provider}", p.provider) : account.detail.joining}</p>}
        <div className="rt-acc__lineactions">
          <Link href={`${bookingHref(p)}?from=learning`} className="fb-textlink">{copy.view}<span className="rt-sr"> {p.title}</span></Link>
          {ics && <a href={ics} download={`${p.ref}.ics`} className="fb-textlink">{account.detail.actions.calendar}<span className="rt-sr"> for {p.title}</span></a>}
          {map && <a href={map} target="_blank" rel="noopener" className="fb-textlink">{account.detail.actions.map}<span className="rt-sr"> to {p.venue.name}</span></a>}
        </div>
      </div>
      <div className="rt-acc__rowside">
        <span className={`rt-pill rt-acc__status -${tone}`}>{words}</span>
      </div>
    </article>
  );
}
