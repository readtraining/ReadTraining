"use client";

import React from "react";
import Image from "next/image";
import Link from "next/link";
import { basket as copy } from "@/data/basket";
import { MAX_DELEGATES, maxDelegates, asksFirstAid, bundleOf, firstAidAnswers, firstAidCourseHref, firstAidInBundle, hasDate, isSelected, lineParts, modeLabel, needsFirstAid, needsPackage, whenWhere, withFirstAid } from "@/lib/basket";
import { useNav } from "@/lib/navContext";
import { formatDateRange, formatPrice } from "@/lib/format";
import SaverBadge from "@/components/skillSaver/SaverBadge";
import { RowMenu } from "@/components/admin/adminParts";
import { QUOTE_HREF, coursePath } from "@/lib/routes";
import { fixFor, linePrice } from "@/lib/quoteLines";
import { providerHref } from "@/lib/providers";
import { includesNote } from "@/lib/packages";

// One course on one date. Top: the picture, the title, when and where it runs, the package chosen when the date is sold in
// packages. On the right the delegates counter, the line's price and two icon buttons under it: Edit (a pencil: a
// small menu of what this line can change: the date, `onDates`; the package, `onPackage`; or straight to
// the dates when that is all it can change) and Remove (a bin; Undo follows on the page). Under it, on a course whose SIA licence needs first aid: each
// learner's answer to the first aid question (FirstAidBox, always open to change); a package that includes first aid says so instead. The tick box beside the title puts the course
// in this booking or leaves it in the basket for later.
// The price is the server's (`quoted`: the line of API checkout.quote, lib/useQuote.js lineOf), for a ticked line: "…" until its
// first answer, faded while a change is re-priced (`stale`); a line the server says can't be bought shows why, with the way to
// fix it (another date, or a package) and no price. Every price shown is the server's. An unticked line is priced for display (not counted); a line the
// server can't price (no date yet) shows no price. `priced`: the server prices this line; `asked`: it is ticked and counted.
export default function BasketLine({ item, quoted = null, asked = false, priced = false, onChange, onRemove, onDates, onPackage }) {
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
  // the first aid question, one answer per learner (decided 14 Dec 2026): on an SIA classroom date whose package doesn't include it
  const asks = asksFirstAid(item);
  const aidHref = firstAidCourseHref(useNav().courses);
  const edits = [
    { label: copy.changeDate, onClick: onDates },
    planned && bundle && !pickPackage && { label: copy.package.change, onClick: onPackage },
  ].filter(Boolean);

  return (
    <article className={`rt-bk__line${on ? "" : " is-off"}`} aria-labelledby={`${id}-t`}>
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
                    <button type="button" className="button -sm -purple-1 text-white" aria-haspopup="dialog" onClick={fix === "package" ? onPackage : onDates}>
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
                    <button type="button" className="button -sm -purple-1 text-white" onClick={() => onChange({ changed: undefined })}>{copy.changed.keep}<span className="rt-sr"> for {item.title}</span></button>
                    <button type="button" className="button -sm -outline-purple-1 text-purple-1" aria-haspopup="dialog" onClick={onDates}>{copy.changeDate}<span className="rt-sr"> for {item.title}</span></button>
                  </div>
                </div>
              )}
              {pickPackage && (
                <div className="rt-bk__nodate" role="status">
                  <p>{copy.package.none}</p>
                  <button type="button" className="button -sm -purple-1 text-white" aria-haspopup="dialog" onClick={onPackage}>{copy.package.choose}<span className="rt-sr"> for {item.title}</span></button>
                </div>
              )}
            </>
          ) : (
            <div className="rt-bk__nodate" role="status">
              <p>{copy.noDate}</p>
              <button type="button" className="button -sm -purple-1 text-white" aria-haspopup="dialog" onClick={onDates}>{copy.chooseDate}<span className="rt-sr"> for {item.title}</span></button>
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
        <p className="rt-bk__note">{max < MAX_DELEGATES ? `This date has ${max} ${max === 1 ? "place" : "places"} left. Need more?` : `Need more than ${MAX_DELEGATES} places?`} <Link href={`${QUOTE_HREF}?course=${item.id}`} className="fb-textlink">Ask for a group quote</Link></p>
      )}

      {dated && needsFirstAid(item) && firstAidInBundle(item) && (
        <p className="rt-bk__note rt-bk__inpkg"><i className="icon-check text-10" aria-hidden="true"></i>Emergency First Aid at Work is included in your {/package$/i.test(bundle?.name || "") ? bundle.name : `${bundle?.name || "chosen"} package`}.</p>
      )}

      {asks && <FirstAidBox item={item} id={id} price={server?.firstAid ?? null} waiting={waiting} href={aidHref} onChange={onChange} />}
    </article>
  );
}

// The first aid question on an SIA classroom line (decided 14 Dec 2026): one place, the two choices on the line;
// several, one row per learner with how many are answered and "everyone" shortcuts. "I need a first aid course" adds the provider's
// own price for that learner (the server's: `price.each`); a provider who doesn't sell it gets the learner told to take it first.
// Every learner answers before payment (lib/basket.js lineIssues).
function FirstAidBox({ item, id, price, waiting, href, onChange }) {
  const fa = copy.firstAid;
  const answers = firstAidAnswers(item);
  const set = (i, answer) => onChange({ firstAidAnswers: withFirstAid(item, i, answer) });
  const each = price?.each ?? null;
  const done = answers.filter(Boolean).length;
  const many = answers.length > 1;
  const needLabel = each !== null ? fa.needPriced.label : fa.need.label;
  const needNote = each !== null ? fa.needPriced.note : fa.noPrice;
  const choices = (i) => (
    <div className="rt-bk__opts">
      <label className={`rt-bk__opt${answers[i] === "need" ? " is-on" : ""}`}>
        <input type="radio" name={`${id}-fa-${i}`} value="need" checked={answers[i] === "need"} onChange={() => set(i, "need")} />
        <span><b>{needLabel}</b>{!many && <small>{needNote}</small>}</span>
        <span className="rt-bk__optprice">{each !== null ? `+${formatPrice(each)}` : waiting ? "…" : ""}</span>
      </label>
      <label className={`rt-bk__opt${answers[i] === "have" ? " is-on" : ""}`}>
        <input type="radio" name={`${id}-fa-${i}`} value="have" checked={answers[i] === "have"} onChange={() => set(i, "have")} />
        <span><b>{fa.have.label}</b>{!many && <small>{fa.have.note}</small>}</span>
        <span className="rt-bk__optprice">{formatPrice(0)}</span>
      </label>
    </div>
  );
  return (
    <fieldset className={`rt-bk__fs rt-bk__req${done < answers.length ? " is-open" : ""}`}>
      <legend>{fa.title}</legend>
      <p className="rt-bk__reqtext">{fa.text} {fa.haveRules.join(". ")}.</p>
      {many ? (
        <>
          <div className="rt-bk__fahead">
            <span className="rt-bk__faprog" role="status">{fa.progress.replace("{done}", done).replace("{n}", answers.length)}</span>
            <span className="rt-bk__faall">
              <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => set(null, "need")}>{fa.allNeed}</button>
              <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => set(null, "have")}>{fa.allHave}</button>
            </span>
          </div>
          {each !== null && <p className="rt-bk__note">{fa.needPriced.note}</p>}
          <ol className="rt-bk__falist">
            {answers.map((a, i) => (
              <li key={i} className="rt-bk__farow">
                <span className="rt-bk__faname">{fa.learner.replace("{n}", i + 1)}</span>
                {choices(i)}
              </li>
            ))}
          </ol>
        </>
      ) : choices(0)}
      {each === null && !waiting && answers.includes("need") && (
        <p className="rt-bk__note">{fa.noPrice}{href && <> <Link href={href} className="fb-textlink">{fa.findCourse}</Link></>}</p>
      )}
      {price?.total > 0 && <p className="rt-bk__faline">{fa.line.replace("{n}", price.need).replace("{each}", formatPrice(each))}: <b>{formatPrice(price.total)}</b></p>}
      {done < answers.length && <p className="rt-bk__reqwarn" role="status">{many ? "Answer for each learner to continue." : "Choose one to continue."}</p>}
    </fieldset>
  );
}
