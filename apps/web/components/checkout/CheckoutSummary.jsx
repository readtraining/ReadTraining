import React from "react";
import { checkout as copy } from "@/data/checkout";
import { basket as basketCopy } from "@/data/basket";
import { lineKey, modeLabel } from "@/lib/basket";
import { linePrice } from "@/lib/quoteLines";
import { formatDateRange, formatPrice } from "@/lib/format";
import { IconCheck } from "@/components/marketing/parts";
import { SaverLine } from "@/components/basket/BasketSummary";
import TermsSentence from "./TermsSentence";
import Button from "@/components/common/Button";

// Every figure here is the server's (API checkout.quote, lib/useQuote.js): `sums` (lib/quoteLines.js summaryOf, null before the first
// answer), `lineOf` each line's own answer. Nothing is worked out in the browser.

// One course being booked, as the server prices it ("…" until its answer).
function Item({ item, quoted, detail }) {
  const p = linePrice(quoted);
  const quantity = p?.quantity ?? item.quantity;
  return (
    <li>
      <div className="rt-ck__itemtop"><b>{item.title}</b><span>{p ? formatPrice(p.total) : "…"}</span></div>
      {detail && <p>{item.mode === "ondemand" ? item.time : formatDateRange(item.date, item.endDate)} · {item.city || modeLabel(item.mode)}</p>}
      {p && <p>{quantity} {quantity === 1 ? "delegate" : "delegates"} × {formatPrice(p.unit)}</p>}
      {p?.firstAid?.total > 0 && <p>{basketCopy.firstAid.each.replace("{n}", p.firstAid.need).replace("{each}", formatPrice(p.firstAid.each))}</p>}
    </li>
  );
}

// Phones and tablets: the same courses and total in a fold at the top of the form (as the large checkouts do), so what is being
// paid for is in view before the details are filled in; the full summary card follows the form.
// on phones: what is left to pay (after wallet credit, and any pennies Read Training covers), as the Pay button says it (it showed the
// whole total above a smaller Pay: QA review), with the wallet's part inside
export function CheckoutMiniSummary({ lines, sums, lineOf, walletUse = 0, covered = 0, payable }) {
  const due = payable ?? sums?.total ?? 0;
  return (
    <details className="rt-ck__mini">
      <summary>
        <span>Show order summary</span>
        <strong>{sums ? formatPrice(due) : "…"}</strong>
      </summary>
      <ul className="rt-ck__items">
        {lines.map((item) => <Item key={lineKey(item)} item={item} quoted={lineOf(item)} />)}
      </ul>
      {sums && (walletUse > 0 || covered > 0) && (
        <dl className="rt-bk__sums">
          <div><dt>Total</dt><dd>{formatPrice(sums.total)}</dd></div>
          {walletUse > 0 && <div className="-promo"><dt>Wallet credit</dt><dd>−{formatPrice(walletUse)}</dd></div>}
          {covered > 0 && <div className="-promo"><dt>{copy.covered}</dt><dd>−{formatPrice(covered)}</dd></div>}
          <div><dt>To pay</dt><dd>{formatPrice(due)}</dd></div>
        </dl>
      )}
    </details>
  );
}

// The order summary beside the checkout form: every course being booked (when and where, delegates × price), the sums, the
// total, the Pay button (it submits the form) and what the customer can rely on. The basket's summary card (.rt-bk__summary),
// sticky from 992px. The promo code is the one applied in the basket: shown when it takes something off, with its reason when it
// is real but takes nothing off this booking. `state` { loading, error, retry }: Pay waits for the server's total.
export default function CheckoutSummary({ lines, sums, lineOf, state, walletUse = 0, covered = 0, payable, formId, paying }) {
  const due = payable ?? sums?.total ?? 0;
  const coupon = sums?.coupon && (sums.coupon.amount > 0 || ["elsewhere", "saver", "unavailable"].includes(sums.coupon.kind)) ? sums.coupon : null;
  const waiting = state.loading || state.error || !sums;
  return (
    <aside className="rt-bk__summary rt-ck__summary" aria-labelledby="rt-ck-sum-h" aria-busy={state.loading ? "true" : undefined}>
      <h2 id="rt-ck-sum-h">Your booking</h2>
      <ul className="rt-ck__items">
        {lines.map((item) => <Item key={lineKey(item)} item={item} quoted={lineOf(item)} detail />)}
      </ul>
      {state.loading ? (
        <p className="rt-bk__sumnote" role="status">{basketCopy.quote.working}</p>
      ) : state.error ? (
        <div className="rt-bk__quoteerr" role="alert">
          <p className="rt-q__err">{basketCopy.quote.failed}</p>
          <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={state.retry}>{basketCopy.quote.retry}</button>
        </div>
      ) : sums && (
        <>
          <dl className="rt-bk__sums">
            {sums.firstAid > 0 && <div><dt>Courses</dt><dd>{formatPrice(sums.subtotal - sums.firstAid)}</dd></div>}
            {sums.firstAid > 0 && <div><dt>{basketCopy.firstAid.summary}</dt><dd>{formatPrice(sums.firstAid)}</dd></div>}
            <div><dt>Subtotal</dt><dd>{formatPrice(sums.subtotal)}</dd></div>
            {sums.saver && <SaverLine saver={sums.saver} />}
            {coupon && <div className="-promo"><dt>{coupon.code}{coupon.problem && <span className="rt-bk__promowhy">{coupon.problem}</span>}</dt><dd>{coupon.amount > 0 ? `−${formatPrice(coupon.amount)}` : "£0.00"}</dd></div>}
            {walletUse > 0 && <div className="-promo"><dt>Wallet credit</dt><dd>−{formatPrice(walletUse)}</dd></div>}
            {covered > 0 && <div className="-promo"><dt>{copy.covered}</dt><dd>−{formatPrice(covered)}</dd></div>}
          </dl>
          <div className="rt-bk__total">
            <span>{walletUse > 0 || covered > 0 ? "To pay" : "Total"}</span>
            <strong>{formatPrice(due)}</strong>
          </div>
          {sums.saved > 0 && <p className="rt-bk__saved"><span>{basketCopy.quote.saved}</span><strong>{formatPrice(sums.saved)}</strong></p>}
          <p className="rt-bk__allinc">{sums.vatPaid > 0 ? basketCopy.quote.vat.replace("{v}", formatPrice(sums.vatPaid)) : ""}All-inclusive prices. No booking fee.</p>
        </>
      )}
      <TermsSentence lines={lines} lineOf={lineOf} className="rt-ck__terms -summary" />
      <Button type="submit" form={formId} className="button -md -purple-1 text-white rt-bk__go rt-ck__paybtn" busy={paying || state.updating} disabled={waiting}>
        {paying ? copy.paying : state.updating ? copy.updating : due === 0 ? copy.complete : `${copy.pay} ${formatPrice(due)}`}
      </Button>
      <ul className="rt-bk__trust">
        {copy.trust.map((t) => <li key={t}><span className="fb-ticks__icon" aria-hidden="true"><IconCheck /></span>{t}</li>)}
      </ul>
    </aside>
  );
}
