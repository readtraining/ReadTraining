"use client";

import React from "react";
import Image from "next/image";
import Link from "next/link";
import { basket as copy } from "@/data/basket";
import { MAX_DELEGATES, maxDelegates, asksFirstAid, bundleOf, firstAidAnswers, firstAidCourseHref, firstAidDone, firstAidInBundle, hasDate, isSelected, lineParts, modeLabel, needsFirstAid, needsPackage, whenWhere, withFirstAid } from "@/lib/basket";
import { useNav } from "@/lib/navContext";
import { formatDateRange, formatPrice } from "@/lib/format";
import SaverBadge from "@/components/skillSaver/SaverBadge";
import { RowMenu } from "@/components/admin/adminParts";
import { coursePath } from "@/lib/routes";
import { quoteLink } from "@/lib/enquiries";
import { fixFor, linePrice } from "@/lib/quoteLines";
import { providerHref } from "@/lib/providers";
import { includesNote } from "@/lib/packages";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { Req } from "@/components/providerWorkspace/settingsForm";

// One course on one date. Top: the picture, the title, when and where it runs, the package chosen when the date is sold in
// packages. On the right the delegates counter, the line's price and two icon buttons under it: Edit (a pencil: a
// small menu of what this line can change: the date, `onDates`; the package, `onPackage`; or straight to
// the dates when that is all it can change) and Remove (a bin; Undo follows on the page). Under it, on a course whose SIA licence needs first aid: the first
// aid question for its learners (FirstAidBox: one dropdown, always open to change); a package that includes first aid says so instead. The tick box beside the title puts the course
// in this booking or leaves it in the basket for later.
// The price is the server's (`quoted`: the line of API checkout.quote, lib/useQuote.js lineOf), for a ticked line: "…" until its
// first answer, faded while a change is re-priced (`stale`); a line the server says can't be bought shows why, with the way to
// fix it (another date, or a package) and no price. Every price shown is the server's. An unticked line is priced for display (not counted); a line the
// server can't price (no date yet) shows no price. `priced`: the server prices this line; `asked`: it is ticked and counted.
export default function BasketLine({ item, tried = false, quoted = null, asked = false, priced = false, onChange, onRemove, onDates, onPackage }) {
  const quantity = lineParts(item).quantity;
  const server = linePrice(quoted);
  const { unit, total, was } = server ?? { unit: 0, total: 0, was: 0 };
  const waiting = priced && !quoted; // no answer from the server yet
  const problem = priced && quoted?.problem ? quoted.problem : null;
  // the Skill Saver badge as the server says (off when the programme or the course's switch is off); the saved line's until then
  const saver = quoted ? quoted.skillSaver : Boolean(item.skillSaver);
  const dated = hasDate(item);
  const courseHref = coursePath(item.slug || item.id);
  const id = `bk-${item.id}-${item.sessionId || "x"}`;
  const max = maxDelegates(item);
  const setQuantity = (next) => onChange({ quantity: Math.min(max, Math.max(1, next)) });
  const on = isSelected(item);
  // the package this line was booked with (the line's price is that package's); one still to choose stops payment
  const bundle = bundleOf(item);
  const planned = Boolean(item.packages);
  const pickPackage = needsPackage(item);
  // the server's reason this line can't be bought, unless the line already asks for the same thing itself (a package to choose)
  const blocked = problem && !(pickPackage && fixFor(problem) === "package") ? problem : null;
  const fix = fixFor(blocked);
  // the first aid question (one dropdown for the line's learners, saved per learner; 29 Dec 2026): on an SIA classroom date whose
  // package doesn't include it
  const asks = asksFirstAid(item);
  // the line's own reasons come before first aid (lib/basket.js lineIssues): a date to choose, a changed date, a package
  const lineFirst = !hasDate(item) || Boolean(item.changed) || needsPackage(item);
  const aidMissing = asks && !firstAidDone(item);
  const aidHref = firstAidCourseHref(useNav().courses);
  const edits = [
    { label: copy.changeDate, onClick: onDates },
    planned && bundle && !pickPackage && { label: copy.package.change, onClick: onPackage },
  ].filter(Boolean);

  return (
    // what Proceed brings into view first on a ticked line (BasketPage goToFirst), in the order its reasons are given (lineIssues, then
    // the server's): the line itself for a date or package to choose or a changed date to keep (its fix button is focused, QA BSK-1),
    // else the first aid box, else the line for a reason the server gives (full, cancelled…)
    <article className={`rt-bk__line${on ? "" : " is-off"}`} aria-labelledby={`${id}-t`} data-rt-needs={on && (lineFirst || (blocked && !aidMissing)) ? "" : undefined}>
      <div className="rt-bk__row">
        <Link href={courseHref} className="rt-bk__thumb" tabIndex={-1} aria-hidden="true">
          {item.imageSrc && <Image width={220} height={140} src={item.imageSrc} alt="" />}
        </Link>

        <div className="rt-bk__main">
          <div className="rt-bk__titlerow">
            <label className="rt-bk__check">
              <input name="selected" type="checkbox" checked={on} onChange={(e) => onChange({ selected: e.target.checked })} />
              <span className="rt-sr">{copy.select.include.replace("{title}", item.title)}</span>
            </label>
            <h2 className="rt-bk__title" id={`${id}-t`}><Link href={courseHref}>{item.title}</Link></h2>
          </div>
          {!on && <p className="rt-bk__offnote">{copy.select.off}</p>}
          {dated ? (
            <>
              <ul className="rt-bk__facts">
                <li><i className="icon-calendar" aria-hidden="true"></i><span>{item.mode === "ondemand" ? item.time : `${formatDateRange(item.date, item.endDate)}${item.time ? ` · ${item.time}` : ""}`}</span></li>
                {item.venue && <li><i className="icon-location" aria-hidden="true"></i><span>{item.venue}{item.postcode ? `, ${item.city}, ${item.postcode}` : ""}</span></li>}
                {/* the provider's public page (a line saved before the address was kept shows the name only) */}
                {item.provider && <li><i className="icon-person-3" aria-hidden="true"></i><span>Provided by {item.providerSlug ? <Link href={providerHref(item.providerSlug)} className="rt-cd__link">{item.provider}</Link> : item.provider}</span></li>}
              </ul>
              <div className="rt-bk__tags">
                <span className="rt-pill">{modeLabel(item.mode)}</span>
                {bundle && !pickPackage && <span className="rt-pill -accent"><span className="rt-sr">{copy.package.label}: </span>{bundle.name}</span>}
                {saver && <SaverBadge />}
              </div>
              {/* what its package also includes, and that the provider arranges it after booking (M4-51): the server's answer */}
              {!pickPackage && includesNote(quoted?.includes, item.provider) && <p className="rt-bk__inc">{includesNote(quoted?.includes, item.provider)}</p>}
              {blocked && (
                <div className="rt-bk__nodate" role="status">
                  <p>{blocked}</p>
                  {fix && (
                    <button type="button" className="button -sm -purple-1 text-white" data-rt-fix="" aria-haspopup="dialog" onClick={fix === "package" ? onPackage : onDates}>
                      {fix === "package" ? copy.package.choose : copy.changeDate}<span className="rt-sr"> for {item.title}</span>
                    </button>
                  )}
                </div>
              )}
              {item.changed && !blocked && (
                <div className="rt-bk__nodate" role="status">
                  <p><strong>{copy.changed.title}</strong></p>
                  <dl className="rt-bk__changed">
                    <div><dt>{copy.changed.now}</dt><dd>{whenWhere(item)}</dd></div>
                    <div><dt>{copy.changed.was}</dt><dd>{item.changed.was}</dd></div>
                  </dl>
                  <div className="rt-bk__nodatebtns">
                    <button type="button" className="button -sm -purple-1 text-white" data-rt-fix="" onClick={() => onChange({ changed: undefined })}>{copy.changed.keep}<span className="rt-sr"> for {item.title}</span></button>
                    <button type="button" className="button -sm -outline-purple-1 text-purple-1" aria-haspopup="dialog" onClick={onDates}>{copy.changeDate}<span className="rt-sr"> for {item.title}</span></button>
                  </div>
                </div>
              )}
              {pickPackage && (
                <div className="rt-bk__nodate" role="status">
                  <p>{copy.package.none}</p>
                  <button type="button" className="button -sm -purple-1 text-white" data-rt-fix="" aria-haspopup="dialog" onClick={onPackage}>{copy.package.choose}<span className="rt-sr"> for {item.title}</span></button>
                </div>
              )}
            </>
          ) : (
            <div className="rt-bk__nodate" role="status">
              <p>{copy.noDate}</p>
              <button type="button" className="button -sm -purple-1 text-white" data-rt-fix="" aria-haspopup="dialog" onClick={onDates}>{copy.chooseDate}<span className="rt-sr"> for {item.title}</span></button>
            </div>
          )}
        </div>

        <div className="rt-bk__side">
          <div className="rt-bk__qty" role="group" aria-label={`Delegates for ${item.title}`}>
            <button type="button" aria-label="Remove one delegate" disabled={quantity <= 1} onClick={() => setQuantity(quantity - 1)}>−</button>
            <output aria-live="polite"><span className="rt-sr">Delegates: </span>{quantity}</output>
            <button type="button" aria-label="Add one delegate" disabled={quantity >= max} onClick={() => setQuantity(quantity + 1)}>+</button>
          </div>
          {!blocked && priced && (
            <>
              <p className={`rt-bk__price${quoted?.stale ? " -stale" : ""}`} aria-busy={waiting || quoted?.stale ? "true" : undefined}>
                <strong>{waiting ? "…" : formatPrice(total)}</strong>
                {!waiting && was > 0 && <s><span className="rt-sr">Was </span>{formatPrice(was)}</s>}
              </p>
              {!waiting && quantity > 1 && <p className="rt-bk__each">{formatPrice(unit)} each</p>}
            </>
          )}
          <div className="rt-bk__acts">
            {/* icon buttons: the name is for screen readers, the title shows it on hover */}
            {dated && (edits.length > 1 ? (
              <RowMenu label={`${copy.edit} ${item.title}`} title={copy.edit} trigger={<i className="icon-edit" aria-hidden="true"></i>} triggerClass="rt-bk__icon" items={edits} />
            ) : (
              <button type="button" className="rt-bk__icon" title={copy.edit} aria-haspopup="dialog" onClick={onDates}>
                <i className="icon-edit" aria-hidden="true"></i><span className="rt-sr">{copy.edit}: {copy.changeDate.toLowerCase()} for {item.title}</span>
              </button>
            ))}
            <button type="button" className="rt-bk__icon -danger" title={copy.remove} onClick={onRemove}>
              <i className="icon-bin" aria-hidden="true"></i><span className="rt-sr">{copy.remove} {item.title}</span>
            </button>
          </div>
        </div>
      </div>

      {/* not under the server's own reason ("Only 2 places are left on this date."): its count is the one that holds (QA B3-2) */}
      {quantity >= max && !problem && (
        <p className="rt-bk__note">{max < MAX_DELEGATES ? `This date has ${max} ${max === 1 ? "place" : "places"} left. Need more?` : `Need more than ${MAX_DELEGATES} places?`} <Link href={quoteLink({ course: item.slug || item.id, kind: "group", people: quantity })} className="fb-textlink">Ask for a group quote</Link></p>
      )}

      {dated && needsFirstAid(item) && firstAidInBundle(item) && (
        <p className="rt-bk__note rt-bk__inpkg"><i className="icon-check text-10" aria-hidden="true"></i>Emergency First Aid at Work is included in your {/package$/i.test(bundle?.name || "") ? bundle.name : `${bundle?.name || "chosen"} package`}.</p>
      )}

      {asks && <FirstAidBox item={item} id={id} price={server?.firstAid ?? null} waiting={waiting} href={aidHref} onChange={onChange} needed={on && !lineFirst} tried={tried} />}
    </article>
  );
}

// First aid (the user's decision, 29 Dec 2026, replacing 14 Dec's radios per learner): one required dropdown for the line's
// learners (everyone needs it, everyone has a certificate, or some), the "some" ticks one learner at a time, and the line's first aid
// total. Still saved one answer per learner (item.firstAidAnswers), so the checkout's groups, the quote and the server are as before.
// The dropdown is worked out from the saved answers (an old or account-saved basket opens as it was); "Some" is kept here while it is
// chosen. Choosing "Some" never answers for anyone unasked: it starts from the saved "need"s, or from nothing until the first tick;
// ticking every box is "everyone needs", unticking the last is "everyone has". More places: asked again (the new ones unanswered,
// QA FA14-1). One field (label, dropdown, ticks, total), so a second required course later is another copy.
function FirstAidBox({ item, id, price, waiting, href, onChange, needed = true, tried = false }) {
  const fa = copy.firstAid;
  const [rule, setRule] = React.useState(false);
  const answers = firstAidAnswers(item);
  const n = answers.length;
  const many = n > 1;
  const derived = answers.some((a) => !a) ? "" : answers.every((a) => a === "need") ? "need" : answers.every((a) => a === "have") ? "have" : "some";
  const [some, setSome] = React.useState(derived === "some");
  // places changed: back to what the answers say (more places leave the new learners unanswered, so it asks again; one place has no
  // "Some")
  const places = React.useRef(n);
  React.useEffect(() => {
    if (places.current !== n) setSome(false);
    places.current = n;
  }, [n]);
  const mode = many && some ? "some" : derived;
  const save = (next) => onChange({ firstAidAnswers: next });
  const choose = (v) => {
    if (v === "need" || v === "have") {
      setSome(false);
      return save(answers.map(() => v));
    }
    setSome(true);
    const ticked = answers.map((a) => a === "need");
    save(ticked.some(Boolean) ? ticked.map((t) => (t ? "need" : "have")) : answers.map(() => null));
  };
  const tick = (i, on) => {
    const next = answers.map((a, k) => (k === i ? on : a === "need")).map((t) => (t ? "need" : "have"));
    if (next.every((a) => a === "need") || next.every((a) => a === "have")) setSome(false);
    save(next);
  };
  const each = price?.each ?? null;
  // the server priced the line and the provider sells no first aid (not: a line the server couldn't price, which says why itself)
  const noPrice = Boolean(price) && each === null;
  const cost = each !== null ? formatPrice(each) : "";
  const done = derived !== "";
  const missing = tried && needed && !done;
  const fieldId = `${id}-fa`;
  const options = [
    { value: "need", label: many ? (cost ? fa.needEach.replace("{each}", cost) : fa.need) : cost ? fa.needOneEach.replace("{each}", cost) : fa.needOne },
    { value: "have", label: many ? fa.have : fa.haveOne },
    ...(many ? [{ value: "some", label: fa.some }] : []),
  ];
  return (
    // one field on the line, as the checkout's (DESIGN-SYSTEM.md §5): the label with the required mark, the hint with "Read the rule",
    // an error above the dropdown, then for "Some" the site's checkboxes and the note, and the total when someone needs first aid.
    // Proceed brings this field into view and focuses its dropdown (BasketPage goToFirst: [data-rt-needs], then [data-rt-gap]'s button).
    <div className="rt-field rt-bk__fa" data-rt-needs={needed && !done ? "" : undefined}>
      <label htmlFor={fieldId}>{fa.title}<Req /></label>
      <small className="rt-field__hint" id={`${fieldId}-h`}>
        {fa.short}{" "}
        <button type="button" className="rt-bk__rulelink" aria-expanded={rule} aria-controls={`${id}-fa-rule`} onClick={() => setRule((x) => !x)}>{rule ? fa.hideRule : fa.readRule}</button>
      </small>
      {rule && <ul className="rt-bk__farule" id={`${id}-fa-rule`}>{[fa.text, ...fa.haveRules].map((r) => <li key={r}>{r}</li>)}</ul>}
      {missing && <p className="rt-q__err" id={`${fieldId}-e`}><span className="rt-sr">Error: </span>{mode === "some" ? fa.tickSome : fa.chooseOne}</p>}
      <div data-rt-gap="">
        <FieldSelect id={fieldId} label={fa.title} placeholder={fa.placeholder} value={mode} onChange={choose} options={options} invalid={missing} describedBy={[`${fieldId}-h`, missing ? `${fieldId}-e` : null].filter(Boolean).join(" ")} />
      </div>
      {mode === "some" && (
        <div className="rt-bk__faticks" role="group" aria-label={fa.who}>
          <ul>
            {answers.map((a, i) => (
              <li key={i}>
                {/* the site's one checkbox (the catalogue's .rt-fp__opt / .rt-fp__check, as AuthCheck) */}
                <label className="rt-fp__opt rt-bk__fatick">
                  <input type="checkbox" className="rt-fp__check" checked={a === "need"} onChange={(e) => tick(i, e.target.checked)} />
                  <span>{fa.learner.replace("{n}", i + 1)}</span>
                </label>
              </li>
            ))}
          </ul>
          <small className="rt-field__hint">{fa.someNote}</small>
        </div>
      )}
      {noPrice && answers.includes("need") && (
        <p className="rt-bk__note">{fa.noPrice}{href && <> <Link href={href} className="fb-textlink">{fa.findCourse}</Link></>}</p>
      )}
      {price?.total > 0 && answers.includes("need") && (
        <p className="rt-bk__faline"><span>{fa.line.replace("{n}", price.need).replace("{learners}", price.need === 1 ? "learner" : "learners")}<small>{fa.arranged}</small></span><b>{formatPrice(price.total)}</b></p>
      )}
    </div>
  );
}
