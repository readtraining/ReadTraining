"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { basket as copy } from "@/data/basket";
import { formatPrice } from "@/lib/format";
import { IconCheck } from "@/components/marketing/parts";
import SaverBadge from "@/components/skillSaver/SaverBadge";

// The Skill Saver discount as a line of the sums (the basket and the checkout).
export const SaverLine = ({ saver }) => (
  <div className="-save"><dt>{copy.skillSaver.line.replace("{level}", saver.level).replace("{percent}", saver.percent)}</dt><dd>−{formatPrice(saver.amount)}</dd></div>
);

// The order summary: the sums, the promo code (hidden behind a link, so an empty box does not pull people away from paying),
// the total, Proceed and what stops it, and what the customer can rely on. Sticky beside the lines from
// 992px. Proceed is a real link when the basket is ready; otherwise a disabled button with the reasons listed under it. The sums
// are for the ticked courses only; `count` { chosen, total } says how many of the basket's courses this booking includes.
// Every figure is the server's (`sums`: lib/quoteLines.js summaryOf of API checkout.quote, null for a basket with nothing to
// price yet); `state` { loading, error, updating, retry } is the quote's (lib/useQuote.js): before its first answer the summary
// says it is working the total out, never a figure worked out in the browser. A signed-in learner's Skill Saver discount is its
// own line; a signed-out visitor with a Skill Saver course ticked is asked to log in for it, worded by what signing in gives.
// The promo code (`promo`, as typed; `onPromo` applies or removes one) is checked by the server: one that can't be used at all
// (not valid, expired, too many tries) is refused at the box with the server's words, the code left there to correct; a real one
// that takes nothing off this basket (not for these courses, or Skill Saver saves more) stays applied with its reason.
const REFUSED = ["invalid", "expired", "limit"];
const NONE = { delegates: 0, subtotal: 0, saved: 0, saver: null, coupon: null, total: 0, vatPaid: 0, signIn: null };
export function BasketSummary({ sums, state, issues, promo, onPromo, onFinish, count }) {
  const s = sums ?? NONE;
  // Proceed waits for the server's total too (said once, above, while it is being worked out or couldn't be)
  const blocked = state.loading || state.error || state.updating;
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const ready = issues.length === 0 && !blocked;

  // the server's answer for the code applied: refused, back to the box with its message; taken, the box closes
  const answer = promo && s.coupon && s.coupon.code === promo.trim().toUpperCase() && !state.updating ? s.coupon : null;
  const refused = Boolean(answer && REFUSED.includes(answer.kind));
  useEffect(() => {
    if (!answer) return;
    if (refused) {
      setOpen(true);
      setCode(promo);
      setError(answer.problem);
      onPromo(null);
    } else {
      setOpen(false);
      setCode("");
      setError("");
    }
  }, [answer, refused, promo, onPromo]);
  const apply = (e) => {
    e.preventDefault();
    const typed = code.trim();
    if (!typed) return;
    setError("");
    onPromo(typed);
  };
  // nothing ticked: the server is asked nothing, so a code applied has no answer to wait for: it shows with Remove (code review #6)
  const idle = !sums && !state.loading && !state.error && !state.updating;
  const applying = Boolean(promo) && !answer && !idle;

  return (
    <aside className={`rt-bk__summary${state.updating ? " -updating" : ""}`} aria-labelledby="rt-bk-sum-h" aria-busy={state.loading || state.updating ? "true" : undefined}>
      <h2 id="rt-bk-sum-h">Order summary</h2>
      {count && count.chosen < count.total && <p className="rt-bk__sumnote">Booking {count.chosen} of {count.total} courses</p>}
      {state.loading ? (
        <p className="rt-bk__sumnote" role="status">{copy.quote.working}</p>
      ) : state.error ? (
        <div className="rt-bk__quoteerr" role="alert">
          <p className="rt-q__err">{copy.quote.failed}</p>
          <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={state.retry}>{copy.quote.retry}</button>
        </div>
      ) : (
        <dl className="rt-bk__sums">
          {s.firstAid > 0 && <div><dt>Courses ({s.delegates} {s.delegates === 1 ? "delegate" : "delegates"})</dt><dd>{formatPrice(s.subtotal - s.firstAid)}</dd></div>}
          {s.firstAid > 0 && <div><dt>{copy.firstAid.summary}</dt><dd>{formatPrice(s.firstAid)}</dd></div>}
          <div><dt>Subtotal{s.firstAid > 0 ? "" : ` (${s.delegates} ${s.delegates === 1 ? "delegate" : "delegates"})`}</dt><dd>{formatPrice(s.subtotal)}</dd></div>
          {s.saver && <SaverLine saver={s.saver} />}
          {idle && promo && (
            <div className="-promo"><dt>{promo.trim().toUpperCase()}<button type="button" onClick={() => onPromo(null)}>Remove<span className="rt-sr"> promo code</span></button><span className="rt-bk__promowhy">{copy.promo.noneTicked}</span></dt><dd></dd></div>
          )}
          {answer && !refused && (
            <div className="-promo"><dt>{answer.code}<button type="button" onClick={() => onPromo(null)}>Remove<span className="rt-sr"> promo code</span></button>{answer.problem && <span className="rt-bk__promowhy">{answer.problem}</span>}</dt><dd>{answer.amount > 0 ? `−${formatPrice(answer.amount)}` : "£0.00"}</dd></div>
          )}
        </dl>
      )}
      {/* the brief's pay-later note (M4-52): only while Klarna is offered, from its minimum, and never above its maximum (checkout
          and the server refuse it there: QA review) */}
      {s.payLater && s.total > 0 && s.total <= s.payLater.max && <p className="rt-bk__paylater">{(s.total >= s.payLater.min ? copy.payLater.can : copy.payLater.from).replace("{min}", formatPrice(s.payLater.min))}</p>}
      {s.signIn && (
        <p className="rt-bk__saverhint">
          <SaverBadge />
          <span><Link href={copy.skillSaver.signIn.href}>{copy.skillSaver.signIn.link}</Link>{s.signIn.percent > 0 ? copy.skillSaver.signIn.after : copy.skillSaver.signIn.afterZero}</span>
        </p>
      )}

      {(!promo || applying) && (
        <div className="rt-bk__promo">
          {!open ? (
            <button type="button" className="rt-bk__promoopen" aria-expanded="false" onClick={() => setOpen(true)}>{copy.promo.prompt}</button>
          ) : (
            <form onSubmit={apply} noValidate>
              <label htmlFor="rt-bk-code" className="rt-sr">{copy.promo.label}</label>
              {error && <p id="rt-bk-code-err" className="rt-q__err rt-bk__promoerr" role="alert"><span className="rt-sr">Error: </span>{error}</p>}
              <div className="rt-bk__promorow">
                <input id="rt-bk-code" type="text" value={code} onChange={(e) => { setCode(e.target.value); setError(""); }} placeholder={copy.promo.label} autoComplete="off" maxLength={40} aria-invalid={error ? "true" : undefined} aria-describedby={error ? "rt-bk-code-err" : undefined} autoFocus />
                <button type="submit" className="button -md -outline-purple-1 text-purple-1" disabled={applying} aria-disabled={applying || undefined}>{copy.promo.apply}</button>
              </div>
            </form>
          )}
        </div>
      )}

      {!state.loading && !state.error && (
        <>
          <div className="rt-bk__total">
            <span>Total</span>
            <strong>{formatPrice(s.total)}</strong>
          </div>
          {s.saved > 0 && <p className="rt-bk__saved"><span>{copy.quote.saved}</span><strong>{formatPrice(s.saved)}</strong></p>}
          <p className="rt-bk__allinc">{s.vatPaid > 0 ? copy.quote.vat.replace("{v}", formatPrice(s.vatPaid)) : ""}All-inclusive prices. No booking fee.</p>
        </>
      )}

      {ready ? (
        <Link href={copy.checkout.href} className="button -md -purple-1 text-white rt-bk__go">{copy.checkout.label}<i className="icon-arrow-right text-13 ml-10" aria-hidden="true"></i></Link>
      ) : issues.length > 0 ? (
        // something to finish first: what, above the button in the site's warning notice, and Proceed stays a working button that
        // brings the first thing to finish into view (BasketPage goToFirst) instead of a faded one that does nothing
        <>
          <div className="rt-acc__notice -warn rt-bk__need" id="rt-bk-need" role="status">
            {issues.length === 1 ? <p>{issues[0]}</p> : (
              <>
                <p><b>{copy.finish.many.replace("{n}", issues.length)}</b></p>
                <ul>{issues.map((i, n) => <li key={n + i}>{i}</li>)}</ul>
              </>
            )}
            <button type="button" className="rt-bk__goto" onClick={onFinish}>{copy.finish.goTo}</button>
          </div>
          <button type="button" className="button -md -purple-1 text-white rt-bk__go" aria-describedby="rt-bk-need" onClick={onFinish}>{copy.checkout.label}</button>
        </>
      ) : (
        <button type="button" className="button -md -purple-1 text-white rt-bk__go" disabled aria-disabled="true">{copy.checkout.label}</button>
      )}

      <ul className="rt-bk__trust">
        {copy.trust.map((t) => <li key={t}><span className="fb-ticks__icon" aria-hidden="true"><IconCheck /></span>{t}</li>)}
      </ul>
    </aside>
  );
}

// From 992px the summary is beside the lines; below that it is under them, so this bar keeps the total and Proceed in reach.
// `blocked`: the server's total is still being worked out, or couldn't be (the summary says which).
export function BasketBar({ sums, issues, blocked, onFinish }) {
  const ready = issues.length === 0 && !blocked;
  return (
    <div className="rt-bk__bar">
      <div><span>Total</span><strong>{sums && !blocked ? formatPrice(sums.total) : "…"}</strong></div>
      {ready ? (
        <Link href={copy.checkout.href} className="button -md -purple-1 text-white">{copy.checkout.label}</Link>
      ) : !issues.length ? (
        <button type="button" className="button -md -purple-1 text-white" disabled aria-disabled="true">{copy.checkout.label}</button>
      ) : (
        <button type="button" className="button -md -purple-1 text-white" onClick={onFinish}>{issues.length === 1 ? copy.finish.one : copy.finish.some.replace("{n}", issues.length)}</button>
      )}
    </div>
  );
}
