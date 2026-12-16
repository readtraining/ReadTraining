"use client";

import React, { Suspense, use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useContextElement } from "@/context/Context";
import { basket as copy } from "@/data/basket";
import { basketIssues, bookingOf, bookingSteps, choosePackage, isSelected, keepAnswers, lineFor, lineKey, maxDelegates, mergeLines, needsFirstAid, needsPackage } from "@/lib/basket";
import { serverIssues, summaryOf } from "@/lib/quoteLines";
import { useQuote } from "@/lib/useQuote";
import { bookableModes, defaultMode, formatShortDate } from "@/lib/courses";
import { Confirm } from "@/components/providerWorkspace/settingsForm";
import { DatesPicker } from "@/components/courseDetail/DatesDialog";
import PackageDialog from "@/components/courseDetail/PackageChooser";
import { api } from "@/lib/trpc/react";
import { toCourseDetail } from "@/lib/catalogueData";
import BasketSteps from "./BasketSteps";
import BasketLine from "./BasketLine";
import { BasketBar, BasketSummary } from "./BasketSummary";
import HomeCourseCard from "@/components/home/HomeCourseCard";
import { useHeaderOffset } from "@/components/testPrep/subject/useHeaderOffset";
import { EmptyState } from "@/components/states/States";

const PROMO_KEY = "rt-promo";

// The course basket: the title and the booking steps, then the lines (one per course and date) beside a sticky order summary, then
// a few more courses. Everything is kept in the shared basket (context, saved in this browser): changing the delegates, the package
// or the first aid choice updates the line at once. Removing a line asks first (its bin opens a confirmation). Courses already in the basket
// are left out of "You might also like" (`recommended` is the server's promise of home's course cards, read when it arrives).
// Only the ticked lines are paid for (the summary, Proceed and what blocks it count those); "Select all" ticks or clears them all.
// A date is chosen or changed in the date pop-up on this page; the line takes the new date (merging with a line already on it).
// Every price, discount and total is the server's (API checkout.quote through lib/useQuote.js): the browser sends only the ticked
// lines' dates, packages and places, and the promo code applied (kept for the visit in sessionStorage, rt-promo).
export default function BasketPage({ recommended }) {
  const { cartCourses, setCartCourses } = useContextElement();
  const utils = api.useUtils();
  const [ready, setReady] = useState(false);
  const [promo, setPromo] = useState(null); // the promo code applied (as typed); the server says what it takes off
  const [removing, setRemoving] = useState(null); // the line whose bin was pressed, until Remove or Cancel
  const headRef = useRef(null); // where focus goes once a line is removed (its bin has gone)
  const [dates, setDates] = useState(null); // { key, detail, mode, selectedId } while the date pop-up is in use
  const [datesOpen, setDatesOpen] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [noDates, setNoDates] = useState(null); // the course whose Change date found no dates open (said, not a silent nothing)
  const allRef = useRef(null);
  useHeaderOffset();

  // The basket and the promo code are read in the browser after mount, so the server and the first client render match.
  useEffect(() => {
    try {
      setPromo(window.sessionStorage.getItem(PROMO_KEY) || null);
    } catch {}
    setReady(true);
  }, []);
  const choosePromo = (next) => {
    setPromo(next);
    try {
      next ? window.sessionStorage.setItem(PROMO_KEY, next) : window.sessionStorage.removeItem(PROMO_KEY);
    } catch {}
  };

  const change = (key, patch) => setCartCourses((list) => mergeLines(list.map((i) => (lineKey(i) === key ? keepAnswers({ ...i, ...patch }) : i))));

  // the date pop-up opens on the line's own study method (the course page's first choice for a line without one); only the line's
  // current date is marked "Selected", so nothing looks chosen that is not. The course's dates are asked for (API
  // catalogue.course, by the address the line keeps).
  const openDates = async (item) => {
    let detail = null;
    try {
      detail = toCourseDetail(await utils.catalogue.course.fetch({ slug: item.slug }));
    } catch {}
    if (!detail || !bookableModes(detail).length) return setNoDates(item.title);
    setNoDates(null);
    const mode = bookableModes(detail).includes(item.mode) ? item.mode : defaultMode(detail);
    setDates({ key: lineKey(item), detail, mode, line: { mode: item.mode, sessionId: item.sessionId } });
    setDatesOpen(true);
  };
  const pickDate = (id) => {
    const session = dates.detail.sessions.find((s) => s.id === id);
    if (!session) return;
    // delegates, each learner's first aid answer and the tick stay as they were; so does the package when the new date has one of the same name. A
    // date sold in packages without it asks "Choose your package" at once, as the course page's Book now does (the line's own
    // "Choose a package" stays for a learner who closes it without choosing)
    const was = cartCourses.find((i) => lineKey(i) === dates.key);
    const next = lineFor(dates.detail, session, was?.bundle?.key);
    if (was) next.quantity = Math.min(Math.max(1, Number(was.quantity) || 1), maxDelegates(next)); // the new date may have fewer places
    // first aid that the old package answered is asked again when the new date doesn't have that package
    if (!next.firstAid && was?.firstAid === "bundle") next.firstAid = undefined;
    // a new date is the learner's own choice: the old "the provider changed this date" notice goes with the old date (QA review)
    change(dates.key, { ...next, changed: undefined });
    setDatesOpen(false);
    setAnnounce(copy.dateChanged.replace("{date}", session.mode === "ondemand" ? session.time.toLowerCase() : formatShortDate(session.date)).replace("{place}", session.location));
    const line = { ...was, ...next };
    if (needsPackage(line)) setPkg({ open: true, key: lineKey(line), item: line });
  };
  // "Change package" / "Choose a package" on a line sold in packages: the packages it keeps, with its own date and delegates
  const [pkg, setPkg] = useState({ open: false, key: null, item: null });
  // "Change package" / "Choose a package": the date's packages as the provider has them now (the line keeps the ones it was added
  // with: a renamed or repriced package would otherwise loop back to the same old list, QA review); the saved list when the course
  // can't be read just now
  const openPackages = async (item) => {
    let packages = item.packages;
    try {
      const detail = toCourseDetail(await utils.catalogue.course.fetch({ slug: item.slug }));
      const now = detail?.sessions?.find((x) => x.id === item.sessionId)?.packages;
      if (now?.length) packages = now;
    } catch {}
    if (packages !== item.packages) change(lineKey(item), { packages });
    setPkg({ open: true, key: lineKey(item), item: { ...item, packages } });
  };
  const closePkg = () => setPkg((x) => ({ ...x, open: false }));
  const pickPackage = (pkgKey) => {
    const patch = pkg.item && choosePackage(pkg.item, pkgKey);
    if (patch) change(pkg.key, patch);
    closePkg();
  };
  // the bin asks first; Remove takes out that line (by its key: the same course on another date stays)
  const remove = () => {
    const key = removing && lineKey(removing);
    setRemoving(null);
    if (!key) return;
    setCartCourses((list) => list.filter((i) => lineKey(i) !== key));
    setAnnounce(copy.removeAsk.done.replace("{title}", removing.title));
  };

  const chosen = cartCourses.filter(isSelected);
  // every figure is the server's (API checkout.quote): the ticked lines, the code applied and, signed in, the learner's Skill Saver
  const priced = useQuote(cartCourses, promo, { unticked: true });
  const sums = summaryOf(priced.quote);
  const state = { loading: priced.loading, error: priced.error, updating: priced.updating, retry: priced.retry };
  // Proceed waits for the server's answer for this basket as it is now (not a moment ago)
  const waitingForTotal = state.loading || state.error || state.updating;
  // what stops payment: the basket's own (a date or package to choose, first aid to answer), then any reason the server gives
  // for a ticked line it can't sell (full, cancelled…), once per line
  const issues = chosen.length ? [...basketIssues(chosen), ...serverIssues(chosen, priced, copy.quote)] : [copy.select.none];
  // Proceed pressed while something is left to do: the first thing to finish (a line's question it marks with data-rt-needs,
  // otherwise the lines) is brought into view and focused, and each unanswered question then says in red what it needs
  const [tried, setTried] = useState(false);
  const goToFirst = () => {
    setTried(true);
    requestAnimationFrame(() => {
      const target = document.querySelector("[data-rt-needs]") || document.getElementById("rt-bk-lines");
      if (!target) return;
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
      // the line's own fix button (Choose a date, Choose a package, Keep the new date), else the first unanswered learner's first choice
      // (first aid), else the first control a keyboard reaches in it (never the course picture, out of the tab order: QA BSK-1)
      const field = (target.id === "rt-bk-lines" && target.querySelector("input[name='selected']:not(:checked)")) // nothing ticked: a tick box
        || target.querySelector("[data-rt-fix]") || target.querySelector("[data-rt-gap] input")
        || target.querySelector("button, a[href]:not([tabindex='-1'])") || target;
      if (field === target && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      field.focus({ preventScroll: true });
    });
  };
  const allOn = chosen.length === cartCourses.length;
  const selectAll = (on) => setCartCourses((list) => list.map((i) => ({ ...i, selected: on })));
  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = chosen.length > 0 && !allOn;
  });
  const empty = ready && cartCourses.length === 0;

  return (
    <>
      <section className="rt-bk__head">
        <div className="container">
          <div className="rt-bk__headrow">
            <div>
              <h1 className="rt-bk__h1" ref={headRef} tabIndex={-1} aria-describedby="rt-bk-count">{copy.title}</h1>
              {ready && cartCourses.length > 0 && <p className="rt-bk__count" id="rt-bk-count">{cartCourses.length} {cartCourses.length === 1 ? "course" : "courses"} in your basket</p>}
            </div>
          </div>
          <BasketSteps steps={bookingSteps(cartCourses.some((i) => i.packages?.length))} current={1} />
        </div>
      </section>

      <section className="rt-bk layout-pt-md layout-pb-lg" aria-label="Your courses">
        <div className="container">
          {empty && (
            <EmptyState large icon="icon-basket" headingLevel={2} title={copy.empty.title} text={copy.empty.text} action={{ href: copy.empty.cta.href, label: copy.empty.cta.label }} />
          )}

          {ready && cartCourses.length > 0 && (
            <div className="rt-bk__layout">
              <div className="rt-bk__lines" id="rt-bk-lines">
                {cartCourses.length > 1 && (
                  <div className="rt-bk__select">
                    <label className="rt-bk__check">
                      <input name="selectAll" type="checkbox" ref={allRef} checked={allOn} onChange={(e) => selectAll(e.target.checked)} />
                      <span>{copy.select.all}</span>
                    </label>
                    <span className="rt-bk__selcount" aria-live="polite">{copy.select.count.replace("{n}", chosen.length).replace("{total}", cartCourses.length)}</span>
                  </div>
                )}
                {noDates && <p className="rt-acc__notice -warn" role="status">{copy.noDatesOpen.replace("{title}", noDates)}</p>}
                {cartCourses.map((item) => (
                  <BasketLine key={lineKey(item)} item={item} tried={tried} quoted={priced.lineOf(item)} asked={priced.asks(item)} priced={priced.priced(item)} onChange={(patch) => change(lineKey(item), patch)} onRemove={() => setRemoving(item)} onDates={() => openDates(item)} onPackage={() => openPackages(item)} />
                ))}
                {/* back to the courses, under the list (where people look once they have checked it); the empty basket has its own button */}
                <Link href={copy.continueLink.href} className="rt-pws__back rt-bk__back"><i className="icon-arrow-left text-10" aria-hidden="true"></i>{copy.continueLink.label}</Link>
              </div>
              <BasketSummary sums={sums} state={state} issues={issues} promo={promo} onPromo={choosePromo} onFinish={goToFirst} count={{ chosen: chosen.length, total: cartCourses.length }} />
            </div>
          )}
        </div>
      </section>

      {ready && (
        <Suspense fallback={null}>
          <MoreCourses recommended={recommended} cartCourses={cartCourses} />
        </Suspense>
      )}

      {ready && cartCourses.length > 0 && <BasketBar sums={sums} issues={issues} blocked={waitingForTotal} onFinish={goToFirst} />}

      <p className="rt-sr" aria-live="polite">{announce}</p>
      <Confirm
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={removing ? copy.removeAsk.title.replace("{title}", removing.title) : ""}
        text={removing ? bookingOf(removing) : ""}
        confirmLabel={copy.removeAsk.confirm}
        onConfirm={remove}
        fallbackFocus={headRef}
        danger
      />
      <PackageDialog open={pkg.open} onClose={closePkg} course={pkg.item ? { title: pkg.item.title } : null} quantity={pkg.item?.quantity || 1} current={pkg.item?.bundle?.key ?? null} onDone={pickPackage} needsAid={pkg.item ? needsFirstAid(pkg.item) : false}
        session={pkg.item ? { mode: pkg.item.mode, date: pkg.item.date, endDate: pkg.item.endDate, time: pkg.item.time, location: pkg.item.city || "Online", packages: pkg.item.packages } : null} />
      <DatesPicker
        open={datesOpen}
        onClose={() => setDatesOpen(false)}
        course={dates?.detail}
        mode={dates?.mode}
        modes={dates ? bookableModes(dates.detail) : undefined}
        onMode={(m) => setDates((d) => ({ ...d, mode: m }))}
        selectedId={dates && dates.mode === dates.line.mode ? dates.line.sessionId : undefined}
        onPick={pickDate}
      />
    </>
  );
}

// "You might also like": the most popular live courses not already in the basket, four of them. `recommended` is the server's promise
// (app/basket/page.jsx), read when it arrives, so the basket above never waits for it.
function MoreCourses({ recommended, cartCourses }) {
  const more = use(recommended).filter((c) => !cartCourses.some((i) => i.id === c.id)).slice(0, 4);
  if (!more.length) return null;
  return (
    <section className="rt-bk__more layout-pt-lg layout-pb-lg" aria-labelledby="rt-bk-more-h">
      <div className="container">
        <div className="rt-eyebrow rt-eyebrow--pill"><span className="rt-eyebrow__dot"></span>{copy.recommended.eyebrow}</div>
        <h2 className="rt-bk__moreh" id="rt-bk-more-h">{copy.recommended.title}</h2>
        <div className="row y-gap-30 mt-30">
          {more.map((c) => <HomeCourseCard key={c.id} data={c} />)}
        </div>
      </div>
    </section>
  );
}
