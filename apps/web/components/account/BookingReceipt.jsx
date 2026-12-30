"use client";

import React from "react";
import Link from "next/link";
import { account } from "@/data/account";
import { company } from "@/data/legal/company";
import { api } from "@/lib/trpc/react";
import { formatDay, ukDay } from "@/lib/format";
import { METHOD, bookingQuery, pounds, whenText } from "@/lib/myBookings";
import { EmptyState, ErrorState } from "@/components/states/States";
import { includedList } from "@/lib/packages";

const copy = account.receipt;
// a company detail still a [placeholder] (data/legal/company.js) is left off the receipt
const known = (v) => (v && !/^\[.*\]$/.test(v) ? v : null);

// The payment receipt of an online booking (/account/bookings/<BK-…>/receipt, M4-42, plan R1 and M9): from ReadTraining as the
// booking and payment agent, naming each training provider as the seller of its courses with its name, town and VAT number as
// they stood on the day (saved on the order at checkout), each course's places, price each and amount with its discounts as lines,
// what was paid and how, and the VAT inside a
// VAT-registered provider's prices (on the full price, M8). It is a payment receipt, not a VAT invoice. The buyer only; Print opens
// the browser's print window, where "Save as PDF" downloads it.
export default function BookingReceipt({ reference, from, page = null }) {
  const booking = api.me.bookings.get.useQuery({ ref: reference }, { retry: (n, e) => e?.data?.code !== "NOT_FOUND" && e?.data?.code !== "BAD_REQUEST" && n < 1 });
  if (booking.isLoading) return <p className="rt-acc__note" role="status">{account.detail.loading}</p>;
  const missing = (booking.error && ["NOT_FOUND", "BAD_REQUEST"].includes(booking.error.data?.code)) || (booking.data && !booking.data.money);
  if (missing) return <EmptyState large icon="icon-document" headingLevel={2} title={copy.notFound.title} text={copy.notFound.text} action={{ href: `/account/purchases${bookingQuery({ page })}`, label: copy.notFound.cta }} />;
  if (booking.error) return <ErrorState onRetry={() => booking.refetch()} />;

  const b = booking.data;
  const m = b.money;
  const back = <Link href={`/account/bookings/${b.ref}${bookingQuery({ from, page })}`} className="rt-pws__back rt-acc__back"><i className="icon-arrow-left text-10" aria-hidden="true"></i>{copy.back}</Link>;
  if (!m.receipt) {
    // why there is none: our team made it, it was paid late and refunded in full (its reason is given), or nothing was paid
    const why = m.staff ? copy.staff : m.refundReason ? copy.lateRefunded : copy.nothingPaid;
    return <div className="rt-acc__stack">{back}<EmptyState large icon="icon-document" headingLevel={2} title={why.title} text={why.text} /></div>;
  }
  const placeOf = new Map(b.places.map((p) => [p.ref, p]));
  // the lines by seller, in the booking's order
  const sellers = [];
  for (const l of m.lines) {
    const key = `${l.seller.name}|${l.seller.city || ""}|${l.seller.vatNumber || ""}`;
    let s = sellers.find((x) => x.key === key);
    if (!s) sellers.push((s = { key, seller: l.seller, lines: [] }));
    s.lines.push(l);
  }
  const agent = [company.name, known(company.number) && `Company number ${company.number}`, known(company.office)].filter(Boolean).join(" · ");
  const discounts = m.saverPence > 0 || m.couponPence > 0;
  // every table on the receipt has these columns, so the figures line up from one provider's courses to the next and the totals
  const columns = <colgroup><col /><col className="-places" /><col className="-money" /><col className="-money" /></colgroup>;
  // how it was paid, in a word or two: the card or Klarna, the wallet, both, or nothing to pay
  // (an invoice our team booked, decided 15 Dec 2026: "Invoice", as its email says "Paid by invoice")
  const outside = m.chargedPence > 0 ? (m.method === "bnpl" ? METHOD.bnpl : METHOD.card) : m.method === "invoice" ? METHOD.invoice : null;
  const methodWords = m.paidPence === 0 ? METHOD.free : outside && m.walletPence > 0 ? copy.summary.both.replace("{a}", outside).replace("{b}", METHOD.wallet.toLowerCase()) : outside || METHOD.wallet;

  return (
    <div className="rt-acc__stack">
      {back}
      <article className="rt-acc__card rt-receipt" aria-labelledby="rt-receipt-h">
        <div className="rt-receipt__head">
          <div>
            <h2 className="rt-acc__h2" id="rt-receipt-h">{copy.title}</h2>
            <p className="rt-receipt__ref">{copy.reference} <b>{b.ref}</b></p>
          </div>
          <div className="rt-receipt__from">
            <b>{company.tradingName}</b>
            <span>{agent}</span>
            <span>{company.email}</span>
          </div>
        </div>

        {/* the summary first, as receipts open: what was paid, when and how */}
        <dl className="rt-receipt__summary">
          <div><dt>{copy.summary.amount}</dt><dd>{pounds(m.paidPence)}</dd></div>
          <div><dt>{copy.summary.date}</dt><dd>{formatDay(ukDay(m.paidAt))}</dd></div>
          <div><dt>{copy.summary.method}</dt><dd>{methodWords}</dd></div>
        </dl>

        {/* who paid and who received it, each a block: a name in bold first, then one part a line (the buyer's company, street,
            town, postcode and email; ReadTraining's role) */}
        <div className="rt-receipt__parties">
          <div>
            <h3 className="rt-receipt__label">{copy.paidBy}</h3>
            <p><b>{m.buyer.name}</b>{[m.buyer.company, ...(m.buyer.address ?? []), m.buyer.email].filter(Boolean).map((x) => <span key={x}>{x}</span>)}</p>
          </div>
          <div>
            <h3 className="rt-receipt__label">{copy.agentLabel}</h3>
            <p><b>{company.tradingName}</b><span>{copy.agent}</span></p>
          </div>
        </div>

        {/* each provider's courses: its "Sold by" block (its name, town and VAT number as they stood on the day), then its own table
            (a receipt's usual Course | Places | Each | Amount, the headings right above the items), its discounts as lines with a
            minus amount, its VAT and terms under them, and its own total only when the booking has more than one provider. Every
            table, the totals' too, has the same columns, so the figures stand in one Amount column down the receipt */}
        {sellers.map((s) => {
          const vat = s.lines.reduce((n, l) => n + l.vatPence, 0);
          const paid = s.lines.reduce((n, l) => n + l.paidPence, 0);
          return (
            <section key={s.key} className="rt-receipt__seller" aria-label={`${copy.soldBy} ${s.seller.name}`}>
              <h3 className="rt-receipt__label">{copy.soldBy}</h3>
              <p className="rt-receipt__sellername"><b>{s.seller.name}</b>{s.seller.city ? ` · ${s.seller.city}` : ""}{s.seller.vatNumber ? ` · ${copy.vatNumber} ${s.seller.vatNumber}` : ""}</p>
              <table className="rt-receipt__table">
                {columns}
                <thead><tr><th scope="col">{copy.cols.course}</th><th scope="col" className="-num">{copy.cols.places}</th><th scope="col" className="-num">{copy.cols.each}</th><th scope="col" className="-num">{copy.cols.amount}</th></tr></thead>
                <tbody className="rt-receipt__group">
                  {s.lines.map((l) => {
                    const p = placeOf.get(l.ref);
                    return (
                      <React.Fragment key={l.ref}>
                        <tr className="-line">
                          <td>
                            <b>{l.title}</b>{l.packageName ? ` (${l.packageName})` : ""}{l.packageIncludes?.length ? `, includes ${includedList(l.packageIncludes)}` : ""}
                            <small>{p ? whenText(p) : ""} · {copy.order} {l.ref}</small>
                            {l.givenPence > 0 && <small>{copy.refunded.replace("{amount}", pounds(l.givenPence))}</small>}
                          </td>
                          <td className="-num -places">{l.quantity}</td>
                          <td className="-num -each">{pounds(l.unitPence)}</td>
                          <td className="-num">{pounds(l.unitPence * l.quantity)}</td>
                        </tr>
                        {/* first aid bought for learners who needed it, its own row (decided 14 Dec 2026) */}
                        {l.extras?.length > 0 && (
                          <tr className="-line">
                            <td><b>Emergency First Aid at Work</b><small>{l.extras.map((x) => `${x.learner ?? "Place"} (${x.ref}${x.refunded ? ", refunded" : ""})`).join(", ")}</small></td>
                            <td className="-num -places">{l.extras.length}</td>
                            <td className="-num -each">{pounds(l.extras[0].pricePence)}</td>
                            <td className="-num">{pounds(l.extras.reduce((n, x) => n + x.pricePence, 0))}</td>
                          </tr>
                        )}
                        {l.saverPence > 0 && <tr className="-off"><td>{copy.saver}</td><td colSpan={2}></td><td className="-num">−{pounds(l.saverPence)}</td></tr>}
                        {l.couponPence > 0 && <tr className="-off"><td>{l.couponCode ? `${copy.coupon} ${l.couponCode}` : copy.discount}</td><td colSpan={2}></td><td className="-num">−{pounds(l.couponPence)}</td></tr>}
                      </React.Fragment>
                    );
                  })}
                  <tr className="-note">
                    <td colSpan={4}>
                      {vat > 0 ? copy.vatIn.replace("{amount}", pounds(vat)).replace("{seller}", s.seller.name) : copy.noVat.replace("{seller}", s.seller.name)}{" "}
                      {s.lines.some((l) => l.seller.recorded) && (s.lines[0].seller.ownTerms ? copy.terms.own.replace("{seller}", s.seller.name) : copy.terms.ours)}
                    </td>
                  </tr>
                  {sellers.length > 1 && <tr className="-subtotal"><td></td><th scope="row" colSpan={2}>{copy.sellerTotal.replace("{seller}", s.seller.name)}</th><td className="-num">{pounds(paid)}</td></tr>}
                </tbody>
              </table>
            </section>
          );
        })}

        <table className="rt-receipt__table rt-receipt__totals">
          {columns}
          <tbody>
            {discounts && <tr><td></td><th scope="row" colSpan={2}>{copy.totals.subtotal}</th><td className="-num">{pounds(m.grossPence)}</td></tr>}
            {m.saverPence > 0 && <tr><td></td><th scope="row" colSpan={2}>{copy.saver}</th><td className="-num">−{pounds(m.saverPence)}</td></tr>}
            {m.couponPence > 0 && <tr><td></td><th scope="row" colSpan={2}>{copy.discount}</th><td className="-num">−{pounds(m.couponPence)}</td></tr>}
            <tr className="-total"><td></td><th scope="row" colSpan={2}>{copy.totals.paid}</th><td className="-num">{pounds(m.paidPence)}</td></tr>
            {m.walletPence > 0 && <tr><td></td><th scope="row" colSpan={2}>{copy.totals.wallet}</th><td className="-num">{pounds(m.walletPence)}</td></tr>}
            {m.chargedPence > 0 && <tr><td></td><th scope="row" colSpan={2}>{m.method === "bnpl" ? copy.totals.klarna : copy.totals.card}</th><td className="-num">{pounds(m.chargedPence)}</td></tr>}
            {m.method === "invoice" && m.paidPence > 0 && <tr><td></td><th scope="row" colSpan={2}>{copy.totals.invoice}</th><td className="-num">{pounds(m.paidPence)}</td></tr>}
            {m.paidPence === 0 && <tr><td></td><th scope="row" colSpan={2}>{copy.totals.how}</th><td className="-num">{METHOD.free}</td></tr>}
            {m.givenPence > 0 && <tr><td></td><th scope="row" colSpan={2}>{copy.totals.given}</th><td className="-num">−{pounds(m.givenPence)}</td></tr>}
          </tbody>
        </table>
        <p className="rt-acc__note rt-receipt__legal">{copy.notInvoice}</p>
      </article>
      {/* under the receipt's right edge, as a page's main action sits on the right */}
      <div className="rt-acc__actions rt-receipt__actions">
        <button type="button" className="button -md -purple-1 text-white" onClick={() => window.print()}>{copy.print}</button>
      </div>
    </div>
  );
}
