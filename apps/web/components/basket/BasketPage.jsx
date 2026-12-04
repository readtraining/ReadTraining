"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MERGED_KEY, useContextElement } from "@/context/Context";
import { basket as copy } from "@/data/basket";
import { basketIssues, bookingSteps, bundleOf, lineName, choosePackage, hasDate, isSelected, lineFor, lineKey, lineParts, maxDelegates, mergeLines, modeLabel, needsFirstAid, needsPackage } from "@/lib/basket";
import { quoteLineOf, summaryOf } from "@/lib/quoteLines";
import { useQuote } from "@/lib/useQuote";
import { bookableModes, defaultMode, formatShortDate } from "@/lib/courses";
import { formatDateRange } from "@/lib/format";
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

// which booking a line is, for the remove question: its date, where, the delegates and the package ("Sun 10 Jan 2027 · London ·
// 2 delegates · Course only"), as the line shows them
const bookingOf = (item) => {
  const quantity = lineParts(item).quantity;
  const bundle = !needsPackage(item) && bundleOf(item);
  return [
    hasDate(item) && (item.mode === "ondemand" ? item.time : formatDateRange(item.date, item.endDate)),
    hasDate(item) && item.mode !== "ondemand" && (item.city || item.venue || modeLabel(item.mode)),
    `${quantity} ${quantity === 1 ? "delegate" : "delegates"}`,
    bundle?.name,
  ].filter(Boolean).join(" · ");
};

// The course basket: the title and the booking steps, then the lines (one per course and date) beside a sticky order summary, then
// a few more courses. Everything is kept in the shared basket (context, saved in this browser): changing the delegates, the package
// or the first aid choice updates the line at once. Removing a line asks first (its bin opens a confirmation). Courses already in the basket
// are left out of "You might also like" (`recommended` arrives from the server as home's course cards).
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
  const [merged, setMerged] = useState(null); // { key, title, quantity, seen }: a date booked again joined its line (context/Context.js)
  const allRef = useRef(null);
  useHeaderOffset();

  // The basket and the promo code are read in the browser after mount, so the server and the first client render match.
  useEffect(() => {
    try {
      setPromo(window.sessionStorage.getItem(PROMO_KEY) || null);
      const note = window.sessionStorage.getItem(MERGED_KEY);
      if (note) {
        window.sessionStorage.removeItem(MERGED_KEY);
        const n = JSON.parse(note);
        if (n?.key) setMerged(n);
      }
    } catch {}
    setReady(true);
  }, []);
  const choosePromo = (next) => {
    setPromo(next);
    try {
      next ? window.sessionStorage.setItem(PROMO_KEY, next) : window.sessionStorage.removeItem(PROMO_KEY);
    } catch {}
  };

  const change = (key, patch) => setCartCourses((list) => mergeLines(list.map((i) => (lineKey(i) === key ? { ...i, ...patch } : i))));

  // the date pop-up opens on the line's own study method (the course page's first choice for a line without one); only the line's
  // current date is marked "Selected", so nothing looks chosen that is not. The course's dates are asked for (API
  // catalogue.course, by the address the line keeps).
  const openDates = async (item) => {
    let detail = null;
    try {
      detail = toCourseDetail(await utils.catalogue.course.fetch({ slug: item.slug }));
    } catch {}
    if (!detail || !bookableModes(detail).length) return;
    const mode = bookableModes(detail).includes(item.mode) ? item.mode : defaultMode(detail);
    setDates({ key: lineKey(item), detail, mode, line: { mode: item.mode, sessionId: item.sessionId } });
    setDatesOpen(true);
  };
  const pickDate = (id) => {
    const session = dates.detail.sessions.find((s) => s.id === id);
    if (!session) return;
    // delegates, first aid and the tick stay as they were; so does the package when the new date has one of the same name (a
    // date without it asks for a package on the line)
    const was = cartCourses.find((i) => lineKey(i) === dates.key);
    const next = lineFor(dates.detail, session, was?.bundle?.key);
    if (was) next.quantity = Math.min(Math.max(1, Number(was.quantity) || 1), maxDelegates(next)); // the new date may have fewer places
    // first aid that the old package answered is asked again when the new date doesn't have that package
    if (!next.firstAid && was?.firstAid === "bundle") next.firstAid = undefined;
    change(dates.key, next);
    setDatesOpen(false);
    setAnnounce(copy.dateChanged.replace("{date}", session.mode === "ondemand" ? session.time.toLowerCase() : formatShortDate(session.date)).replace("{place}", session.location));
  };
  // "Change package" / "Choose a package" on a line sold in packages: the packages it keeps, with its own date and delegates
  const [pkg, setPkg] = useState({ open: false, key: null, item: null });
  const closePkg = () => setPkg((x) => ({ ...x, open: false }));
  const pickPackage = (pkgKey, aid) => {
    const patch = pkg.item && choosePackage(pkg.item, pkgKey);
    if (patch) change(pkg.key, aid && aid !== "bundle" ? { ...patch, firstAid: aid } : patch);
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

  // the "already in your basket" notice is about one line as it was then: it goes once that line is removed, its delegates change
  // or its date or package changes (its key), and never comes back (`seen`: the line was found, so a basket still loading doesn't clear it)
  const mergedLine = merged && cartCourses.find((i) => lineKey(i) === merged.key);
  const mergedNow = Boolean(mergedLine && Number(mergedLine.quantity) === merged.quantity);
  useEffect(() => {
    if (!merged) return;
    if (mergedNow) {
      if (!merged.seen) setMerged((m) => m && { ...m, seen: true });
    } else if (merged.seen) setMerged(null);
  }, [merged, mergedNow]);

  const chosen = cartCourses.filter(isSelected);
  // every figure is the server's (API checkout.quote): the ticked lines, the code applied and, signed in, the learner's Skill Saver
  const priced = useQuote(cartCourses, promo, { unticked: true });
  const sums = summaryOf(priced.quote);
  const state = { loading: priced.loading, error: priced.error, updating: priced.updating, retry: priced.retry };
  // Proceed waits for the server's answer for this basket as it is now (not a moment ago)
  const waitingForTotal = state.loading || state.error || state.updating;
  // what stops payment: the basket's own (a date or package to choose, first aid to answer), then any reason the server gives
  // for a ticked line it can't sell (full, cancelled…), once per line
  const serverIssues = chosen.flatMap((item) => {
    if (basketIssues([item]).length) return [];
    // not in the request: a date the server doesn't know the shape of (an old saved line), or past the 50 lines one request prices
    if (!priced.asks(item)) return [(quoteLineOf(item, 1) ? copy.quote.tooMany : copy.quote.notPriced).replace("{title}", lineName(item, chosen))];
    const problem = priced.lineOf(item)?.problem;
    return problem ? [`${problem.replace(/\.$/, "")}: ${lineName(item, chosen)}`] : [];
  });
  const issues = chosen.length ? [...basketIssues(chosen), ...serverIssues] : [copy.select.none];
  const allOn = chosen.length === cartCourses.length;
  const selectAll = (on) => setCartCourses((list) => list.map((i) => ({ ...i, selected: on })));
  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = chosen.length > 0 && !allOn;
  });
  const empty = ready && cartCourses.length === 0;
  const more = recommended.filter((c) => !cartCourses.some((i) => i.id === c.id)).slice(0, 4);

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
          {mergedNow && (
            <div className="rt-bk__undo" role="status">
              <span><b>{merged.title}</b> on that date was already in your basket, so it now has {merged.quantity} {merged.quantity === 1 ? "delegate" : "delegates"}.</span>
              <button type="button" onClick={() => setMerged(null)}>OK</button>
            </div>
          )}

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
                {cartCourses.map((item) => (
                  <BasketLine key={lineKey(item)} item={item} quoted={priced.lineOf(item)} asked={priced.asks(item)} priced={priced.priced(item)} onChange={(patch) => change(lineKey(item), patch)} onRemove={() => setRemoving(item)} onDates={() => openDates(item)} onPackage={() => setPkg({ open: true, key: lineKey(item), item })} />
                ))}
                {/* back to the courses, under the list (where people look once they have checked it); the empty basket has its own button */}
                <Link href={copy.continueLink.href} className="fb-textlink rt-bk__back"><i className="icon-arrow-left text-12" aria-hidden="true"></i>{copy.continueLink.label}</Link>
              </div>
              <BasketSummary sums={sums} state={state} issues={issues} promo={promo} onPromo={choosePromo} count={{ chosen: chosen.length, total: cartCourses.length }} />
            </div>
          )}
        </div>
      </section>

      {ready && more.length > 0 && (
        <section className="rt-bk__more layout-pt-lg layout-pb-lg" aria-labelledby="rt-bk-more-h">
          <div className="container">
            <div className="rt-eyebrow rt-eyebrow--pill"><span className="rt-eyebrow__dot"></span>{copy.recommended.eyebrow}</div>
            <h2 className="rt-bk__moreh" id="rt-bk-more-h">{copy.recommended.title}</h2>
            <div className="row y-gap-30 mt-30">
              {more.map((c) => <HomeCourseCard key={c.id} data={c} />)}
            </div>
          </div>
        </section>
      )}

      {ready && cartCourses.length > 0 && <BasketBar sums={sums} issues={issues} blocked={waitingForTotal} />}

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
