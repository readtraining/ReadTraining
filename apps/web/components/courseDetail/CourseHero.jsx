import React from "react";
import BookNow from "./BookNow";
import Crumbs from "./Crumbs";
import SaverBadge from "@/components/skillSaver/SaverBadge";
import { formatPrice, getSubjectLabel, getSubLabel, savePercent } from "@/lib/courses";
import Link from "next/link";
import { CATALOGUE_HREF, QUOTE_HREF, coursePath } from "@/lib/routes";
import { trustFigures } from "@/lib/siteContent";
import { TEAM } from "@/lib/teamTraining";
import RatingStars from "./RatingStars";
import { ALL_FULL, isOpen } from "@/lib/courseModes";

const CATALOGUE = CATALOGUE_HREF;

// Hero, in this order: breadcrumb, badge, title, summary, provider link, the price row with Book now and "Get a team quote" (a
// quote for this course, lib/teamTraining.js), then Read Training's rating (the site's trust numbers, Admin › Site content: our Google rating and its
// number of reviews, worded as ours, not the course's; left out until an admin has entered one). With reviews
// on the page (`hasReviews`: the course's own, or a few general ones), the rating is a link down to them.
// `heroTitle`: a course guide's heading for the hero (its shared page's Course guide, lib/courseGuide.js); without one, the course's own name.
// `trust`: a course guide's trust strip (short lines, shown with dots between them under the buttons).
export default function CourseHero({ course, hasReviews = false, heroTitle = null, trust: strip = null }) {
  const subject = getSubjectLabel(course);
  const sub = getSubLabel(course);
  // the lowest price that can be booked: a full date (no places left) sets none; every date full says so
  const lowest = course.sessions.filter(isOpen).reduce((best, s) => (!best || s.price < best.price ? s : best), null);
  const full = !lowest && course.sessions.length > 0;
  const pct = lowest ? savePercent(lowest.price, lowest.wasPrice) : 0;
  const trust = trustFigures();

  return (
    <div className="rt-cd__hero">
      <div className="rt-cd__hero-text">
        <Crumbs
          crumbs={[
            subject && { label: subject, href: `${CATALOGUE}/${course.subject}` },
            subject && sub && { label: sub, href: `${CATALOGUE}/${course.subject}?sub=${course.sub}` },
            { label: course.title },
          ].filter(Boolean)}
        />

        {/* in Skill Saver on every date, or on some (the dates pop-up and the booking card then mark which) */}
        {course.skillSaver && <SaverBadge href="/skill-saver" className="rt-cd__saver" label={course.skillSaver === "some" ? "Skill Saver on some dates" : undefined} />}
        {/* a compliance course (our team's answer on the page): training required by law, regulation or an employer's policy */}
        {course.compliance && <span className="rt-sv-badge rt-cd__saver rt-cd__comply" title="Training required by law, regulation or an employer's policy"><i className="icon-check" aria-hidden="true"></i>Compliance training</span>}
        <h1 className="rt-cd__title" id="rt-cd-title">{heroTitle || course.title}</h1>
        <p className="rt-cd__summary">{course.summary}</p>

        {/* the counts are in the bar under the hero; a provider's course on a shared page links to every date for that course */}
        {course.parent && <p className="rt-cd__providers"><Link href={coursePath(course.parent.slug)} className="rt-cd__link">See every date for {course.parent.title}</Link></p>}

        <div className="rt-cd__hrow">
          {lowest ? (
            <p className="rt-cd__hprice">
              <span className="rt-cd__hprice-from">From</span>
              <strong className="rt-cd__hprice-now">{formatPrice(lowest.price)}</strong>
              <span className="rt-cd__hprice-inc">All inclusive</span>
              {lowest.wasPrice > lowest.price && <s className="rt-cd__hprice-was"><span className="rt-cd__sr">was </span>{formatPrice(lowest.wasPrice)}</s>}
              {pct > 0 && <span className="rt-cd__hprice-off">{pct}% off</span>}
            </p>
          ) : (
            <p className="rt-cd__hprice"><strong className="rt-cd__hprice-soon">{full ? ALL_FULL : "New dates coming soon"}</strong></p>
          )}
          <div className="rt-cd__hctas">
            <BookNow />
            <Link href={`${QUOTE_HREF}?course=${course.slug}`} className="button -md -outline-white text-white rt-cd__hteam">{TEAM.cta}</Link>
          </div>
        </div>

        {strip?.length > 0 && <p className="rt-cd__htrust">{strip.join(" · ")}</p>}

        {trust.rating && trust.reviews && (
          <p className="rt-cd__htrust">
            <RatingStars rating={trust.rating} />
            {hasReviews ? (
              <a href="#course-reviews" className="rt-cd__htrust-link">
                <strong>{trust.ratingOutOf}</strong> from {trust.reviews} {trust.source ? `${trust.source} ` : ""}reviews of Read Training
              </a>
            ) : (
              <span>
                <strong>{trust.ratingOutOf}</strong> from {trust.reviews} {trust.source ? `${trust.source} ` : ""}reviews of Read Training
              </span>
            )}
          </p>
        )}

      </div>
    </div>
  );
}
