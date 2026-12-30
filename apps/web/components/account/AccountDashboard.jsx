"use client";

import React from "react";
import Link from "next/link";
import { account } from "@/data/account";
import { useMe } from "@/lib/useMe";
import { useSavedCourses } from "@/lib/wishlist";
import { api } from "@/lib/trpc/react";
import { bookingHref, calendarFile, directionsHref, timeText, venueAddress, whenText, whereText } from "@/lib/myBookings";
import { formatDay } from "@/lib/format";
import { PlaceCard } from "./AccountLearning";
import { Stats } from "@/components/admin/adminParts";
import { EmptyState, ErrorState } from "@/components/states/States";

const copy = account.dashboard;
const Arrow = () => <i className="icon-arrow-right text-12" aria-hidden="true"></i>;

// The dashboard's heading: "Hello, Sam" (the saved profile's first name, or the sign-in record's while it loads).
export function Greeting() {
  const { person, data } = useMe();
  const name = data?.profile.firstName || person?.firstName;
  return <>{name ? copy.greeting.replace("{name}", name) : account.title}</>;
}

// The account home (Find a course is in the page head), in the order people come for (Baymard: what is coming up first): the next
// course with its practical details and actions; four numbers that link to their pages, each with a short line; the courses after
// that one (never the next one again); quick help. The courses are the person's real bookings (API me.bookings.learning, as My
// learning shows them).
export default function AccountDashboard() {
  const learning = api.me.bookings.learning.useQuery(undefined, { staleTime: 30_000 });
  const purchases = api.me.bookings.purchases.useQuery({ page: 1 }, { staleTime: 30_000 }); // page 1, for its total (the list's first page shares it)
  // saved courses still live, as the Saved courses page counts them
  const { ids: savedIds } = useSavedCourses();
  const listings = api.catalogue.listings.useQuery(undefined, { enabled: savedIds.length > 0 });
  const live = new Set((listings.data || []).map((l) => l.id));
  const savedCount = savedIds.filter((id) => live.has(id)).length;
  if (learning.isLoading) return <p className="rt-acc__note" role="status">{account.learning.loading}</p>;
  if (learning.error) return <ErrorState title={account.learning.failed} onRetry={() => learning.refetch()} />;

  const places = learning.data.places;
  const coming = places.filter((p) => p.state !== "completed" && !p.dateCancelled);
  const next = coming.find((p) => p.startsOn) ?? coming[0];
  const later = coming.filter((p) => p !== next);
  const s = copy.stats;
  const stats = [
    { label: s.upcoming.label, value: coming.length, icon: "icon-calendar", href: "/account/learning", hint: s.upcoming.hint(next?.startsOn ? formatDay(next.startsOn) : "", coming.length) },
    { label: s.completed.label, value: places.filter((p) => p.state === "completed").length, icon: "icon-check", href: "/account/learning?tab=completed", hint: s.completed.hint },
    { label: s.purchases.label, value: purchases.data ? purchases.data.total : "–", icon: "icon-document", href: "/account/purchases", hint: s.purchases.hint },
    { label: s.saved.label, value: savedCount, icon: "icon-bookmark", href: "/account/saved", hint: s.saved.hint(savedCount) },
  ];
  const ics = next ? calendarFile(next) : null;
  const map = next ? directionsHref(next.venue) : null;
  const time = next ? timeText(next) : "";

  return (
    <div className="rt-acc__stack">
      <section className="rt-acc__card rt-acc__next" aria-labelledby="rt-acc-next-h">
        <h2 className="rt-acc__h2" id="rt-acc-next-h">{copy.next.title}</h2>
        {next ? (
          <div className="rt-acc__nextbody">
            <div>
              <p className="rt-acc__nexttitle">{next.title}</p>
              <ul className="rt-bk__facts">
                <li><i className="icon-calendar" aria-hidden="true"></i><span>{whenText(next)}{time ? ` · ${time}` : ""}</span></li>
                <li><i className="icon-location" aria-hidden="true"></i><span>{next.venue ? venueAddress(next.venue) : whereText(next)}</span></li>
                <li><i className="icon-person-3" aria-hidden="true"></i><span>Provided by {next.provider}{next.learners.length ? ` · ${next.learners.length} ${next.learners.length === 1 ? "learner" : "learners"}` : ""}</span></li>
              </ul>
              {next.joinUrl && <p className="rt-acc__note">{account.learning.join.text} <a href={next.joinUrl} target="_blank" rel="noopener noreferrer" className="fb-textlink">{account.learning.join.link}</a></p>}
              <p className="rt-acc__note">{next.mode === "self-paced" ? account.learning.selfPaced.replace("{provider}", next.provider) : account.detail.joining}</p>
            </div>
            <div className="rt-acc__actions">
              {ics && <a href={ics} download={`${next.ref}.ics`} className="button -md -outline-purple-1 text-purple-1">{account.detail.actions.calendar}</a>}
              <Link href={bookingHref(next)} className="button -md -purple-1 text-white">{account.bookings.view}</Link>
              {map && <a href={map} target="_blank" rel="noopener" className="fb-textlink">{account.detail.actions.map}<Arrow /></a>}
            </div>
          </div>
        ) : (
          <EmptyState inCard title={copy.next.none} action={{ href: copy.next.cta.href, label: copy.next.cta.label }} />
        )}
      </section>

      <Stats items={stats} iconSize={18} />

      {later.length > 0 && (
        <section className="rt-acc__card" aria-labelledby="rt-acc-up-h">
          <div className="rt-acc__cardhead">
            <h2 className="rt-acc__h2" id="rt-acc-up-h">{copy.upcoming.title}</h2>
            <Link href="/account/learning" className="fb-textlink">{copy.upcoming.all}<Arrow /></Link>
          </div>
          <div className="rt-acc__rows">{later.slice(0, 3).map((p) => <PlaceCard key={p.ref} place={p} />)}</div>
        </section>
      )}

      <section className="rt-acc__card" aria-labelledby="rt-acc-help-h">
        <h2 className="rt-acc__h2" id="rt-acc-help-h">{copy.help.title}</h2>
        <ul className="rt-acc__helplinks rt-acc__helplist">
          {copy.help.items.map((h) => (
            <li key={h.href}><Link href={h.href} className="fb-textlink">{h.label}<Arrow /></Link></li>
          ))}
        </ul>
      </section>
    </div>
  );
}
