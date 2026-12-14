"use client";

import React from "react";
import Link from "next/link";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { Empty, FirstAidMark, Loading, Pill, RowMenu, Stats } from "./providerParts";
import { ErrorState } from "@/components/states/States";
import { formatOrderDay } from "./moneyParts";
import { dateLine, venueLine } from "./ProviderOrder";
import { initials } from "./ProviderLearners";
import { useProviderAccess } from "@/lib/providerAccess";
import { useFromLink } from "@/lib/backLink";
import { includedList } from "@/lib/packages";

const copy = pw.orders;
const useLearner = (key) => {
  const { organisationId } = useProviderAccess();
  return api.provider.learners.get.useQuery({ organisationId, key }, { enabled: Boolean(organisationId), retry: (n, e) => !["NOT_FOUND", "BAD_REQUEST"].includes(e?.data?.code) && n < 1 });
};

// The page title (ProviderShell's h1): the learner's name once it has loaded.
export function LearnerTitle({ learnerId, fallback }) {
  return useLearner(learnerId).data?.learner.name || fallback;
}

// One real learner (M4-35; API provider.learners.get): their details and every booking with this provider, newest first, as a
// timeline: the course, its date as it stands and where, the order and its status. A tutor sees only the dates they teach, and
// can't open orders. The address holds one of their booking rows, never their email.
export default function ProviderLearner({ learnerId }) {
  const query = useLearner(learnerId);
  const link = useFromLink();
  if (query.isLoading) return <Loading detail />;
  if (query.error) {
    if (["NOT_FOUND", "BAD_REQUEST"].includes(query.error.data?.code)) return <Empty title="This learner was not found" action={{ href: "/provider/learners", label: "Back to learners" }} />;
    return <ErrorState onRetry={() => query.refetch()} />;
  }
  const { learner: l, bookings, orders } = query.data;
  const live = bookings.filter((b) => b.status === "paid" || b.status === "part_refunded");
  const stats = [
    { label: "Bookings", value: bookings.length, icon: "icon-calendar" },
    { label: "Courses", value: new Set(bookings.map((b) => b.course.id)).size, icon: "icon-book" },
    { label: "Booked now", value: live.length, icon: "icon-check" },
    { label: "Last booked", value: formatOrderDay(bookings[0].at), icon: "icon-document" },
  ];

  return (
    <div className="rt-acc__stack">
      <section className="rt-acc__card rt-lr-head" aria-label="Learner">
        <div className="rt-lr-head__top">
          <span className="rt-lr-avatar -lg" aria-hidden="true">{initials(l.name)}</span>
          <div className="rt-lr-head__who">
            <ul className="rt-lr-head__contact">
              <li><span>Phone</span>{l.phone ? <a href={`tel:${l.phone.replace(/\s/g, "")}`}>{l.phone}</a> : "—"}</li>
              <li><span>Email</span><a href={`mailto:${l.email}`}>{l.email}</a></li>
            </ul>
          </div>
        </div>
      </section>
      <Stats items={stats} label="This learner's bookings" />

      <section aria-labelledby="rt-pws-lrn-bk">
        <h2 className="rt-lr-h" id="rt-pws-lrn-bk">Bookings</h2>
        <ol className="rt-lr-timeline">
          {bookings.map((b) => {
            const off = b.status === "refunded" || b.status === "cancelled";
            return (
              <li key={b.orderRef} className={off ? "is-cancelled" : undefined}>
                <span className="rt-lr-timeline__dot" aria-hidden="true"></span>
                <article className="rt-acc__card rt-lr-booking">
                  <div className="rt-lr-booking__head">
                    <div>
                      <p className="rt-lr-booking__when">{b.date ? dateLine(b.date) : "No date: self-paced, or to be arranged"}</p>
                      <h3 className="rt-lr-booking__course"><Link href={link(`/provider/courses/${b.course.id}/overview`)}>{b.course.title}</Link></h3>
                    </div>
                    <div className="rt-lr-booking__side">
                      <Pill tone={copy.tones[b.status]}>{copy.statuses[b.status]}</Pill>
                      <RowMenu label={`Actions for ${b.course.title}`} items={[
                        ...(b.date ? [{ label: "View cohort", href: `/provider/cohorts/${b.date.id}` }] : []),
                        ...(orders ? [{ label: "Order details", href: `/provider/orders/${b.orderRef}` }] : []),
                      ]} />
                    </div>
                  </div>
                  <dl className="rt-lr-booking__facts">
                    {b.date && <div className="-wide"><dt>Venue</dt><dd>{b.date.venue ? venueLine(b.date.venue) : b.date.methodName || "Live online"}</dd></div>}
                    <div><dt>Order number</dt><dd>{orders ? <Link href={link(`/provider/orders/${b.orderRef}`)}>{b.orderRef}</Link> : b.orderRef}</dd></div>
                    <div><dt>Booked</dt><dd>{formatOrderDay(b.at)}</dd></div>
                    {b.packageName && <div><dt>Package</dt><dd>{b.packageName}</dd></div>}
                    {b.firstAid && <div><dt>First aid</dt><dd><FirstAidMark value={b.firstAid} booked={b.firstAidRef} /></dd></div>}
                    {b.packageIncludes?.length > 0 && <div><dt>Includes</dt><dd>{includedList(b.packageIncludes, "provider")}</dd></div>}
                    {b.date?.cancelled && <div><dt>Dates</dt><dd>Cancelled</dd></div>}
                  </dl>
                </article>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
