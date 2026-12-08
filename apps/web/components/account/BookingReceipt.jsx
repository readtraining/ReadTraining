"use client";

import React from "react";
import Link from "next/link";
import { account } from "@/data/account";
import { company } from "@/data/legal/company";
import { api } from "@/lib/trpc/react";
import { formatDay } from "@/lib/format";
import { METHOD, pounds, whenText } from "@/lib/myBookings";
import { EmptyState, ErrorState } from "@/components/states/States";
import { includedList } from "@/lib/packages";

const copy = account.receipt;
const ukDay = (at) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(at));
// a company detail still a [placeholder] (data/legal/company.js) is left off the receipt
const known = (v) => (v && !/^\[.*\]$/.test(v) ? v : null);

// The payment receipt of an online booking (/account/bookings/<BK-…>/receipt, M4-42, plan R1 and M9): from ReadTraining as the
// booking and payment agent, naming each training provider as the seller of its courses with its name, town and VAT number as
// they stood on the day (saved on the order at checkout), what was paid for each course and how, and the VAT inside a
// VAT-registered provider's prices (on the full price, M8). It is a payment receipt, not a VAT invoice. The buyer only; Print opens
// the browser's print window, where "Save as PDF" downloads it.
export default function BookingReceipt({ reference }) {
  const booking = api.me.bookings.get.useQuery({ ref: reference }, { retry: (n, e) => e?.data?.code !== "NOT_FOUND" && e?.data?.code !== "BAD_REQUEST" && n < 1 });
  if (booking.isLoading) return <p className="rt-acc__note" role="status">{account.detail.loading}</p>;
  const missing = (booking.error && ["NOT_FOUND", "BAD_REQUEST"].includes(booking.error.data?.code)) || (booking.data && !booking.data.money);
  if (missing) return <EmptyState large icon="icon-document" headingLevel={2} title={copy.notFound.title} text={copy.notFound.text} action={{ href: "/account/purchases", label: copy.notFound.cta }} />;
  if (booking.error) return <ErrorState onRetry={() => booking.refetch()} />;

  const b = booking.data;
  const m = b.money;
  const back = <Link href={`/account/bookings/${b.ref}`} className="fb-textlink rt-acc__back"><i className="icon-arrow-left text-12" aria-hidden="true"></i>{copy.back}</Link>;
  if (!m.receipt) {
    return <div className="rt-acc__stack">{back}<EmptyState large icon="icon-document" headingLevel={2} title={copy.staff.title} text={copy.staff.text} /></div>;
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

  return (
    <div className="rt-acc__stack">
      {back}
      <article className="rt-acc__card rt-receipt" aria-labelledby="rt-receipt-h">
        <div className="rt-receipt__head">
          <div>
            <h2 className="rt-acc__h2" id="rt-receipt-h">{copy.title}</h2>
            <p className="rt-receipt__ref">{copy.reference} <b>{b.ref}</b></p>
            <p className="rt-receipt__ref">{copy.paidOn} <b>{formatDay(ukDay(m.paidAt))}</b></p>
          </div>
          <div className="rt-receipt__from">
            <b>{company.tradingName}</b>
            <span>{agent}</span>
            <span>{company.email}</span>
          </div>
        </div>

        <div className="rt-receipt__parties">
          <div>
            <h3 className="rt-receipt__label">{copy.paidBy}</h3>
            <p>{m.buyer.name}{m.buyer.company ? <><br />{m.buyer.company}</> : null}{m.buyer.address ? <><br />{m.buyer.address}</> : null}<br />{m.buyer.email}</p>
          </div>
          <div>
            <h3 className="rt-receipt__label">{copy.agentLabel}</h3>
            <p>{copy.agent}</p>
          </div>
        </div>

        {sellers.map((s) => {
          const vat = s.lines.reduce((n, l) => n + l.vatPence, 0);
          return (
            <section key={s.key} className="rt-receipt__seller" aria-label={`${copy.soldBy} ${s.seller.name}`}>
              <h3 className="rt-receipt__label">{copy.soldBy}</h3>
              <p className="rt-receipt__sellername"><b>{s.seller.name}</b>{s.seller.city ? `, ${s.seller.city}` : ""}{s.seller.vatNumber ? ` · ${copy.vatNumber} ${s.seller.vatNumber}` : ""}</p>
              <table className="rt-receipt__table">
                <colgroup><col /><col className="-places" /><col className="-money" /><col className="-money" /></colgroup>
                <thead><tr><th scope="col">{copy.cols.course}</th><th scope="col" className="-num">{copy.cols.places}</th><th scope="col" className="-num">{copy.cols.price}</th><th scope="col" className="-num">{copy.cols.paid}</th></tr></thead>
                <tbody>
                  {s.lines.map((l) => {
                    const p = placeOf.get(l.ref);
                    const off = [l.saverPence > 0 && `${copy.saver} −${pounds(l.saverPence)}`, l.couponPence > 0 && `${l.couponCode ? `${copy.coupon} ${l.couponCode}` : copy.discount} −${pounds(l.couponPence)}`].filter(Boolean).join(" · ");
                    return (
                      <tr key={l.ref}>
                        <td>
                          <b>{l.title}</b>{l.packageName ? ` (${l.packageName})` : ""}{l.packageIncludes?.length ? `, includes ${includedList(l.packageIncludes)}` : ""}
                          <small>{p ? whenText(p) : ""} · {copy.order} {l.ref}</small>
                          {off && <small>{off}</small>}
                          {l.givenPence > 0 && <small>{copy.refunded.replace("{amount}", pounds(l.givenPence))}</small>}
                        </td>
                        <td className="-num">{l.quantity} × {pounds(l.unitPence)}</td>
                        <td className="-num">{pounds(l.grossPence)}</td>
                        <td className="-num"><b>{pounds(l.paidPence)}</b></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="rt-receipt__note">
                {vat > 0 ? copy.vatIn.replace("{amount}", pounds(vat)).replace("{seller}", s.seller.name) : copy.noVat.replace("{seller}", s.seller.name)}{" "}
                {s.lines.some((l) => l.seller.recorded) && (s.lines[0].seller.ownTerms ? copy.terms.own.replace("{seller}", s.seller.name) : copy.terms.ours)}
              </p>
            </section>
          );
        })}

        <dl className="rt-receipt__totals">
          {discounts && <div><dt>{copy.totals.subtotal}</dt><dd>{pounds(m.grossPence)}</dd></div>}
          {m.saverPence > 0 && <div><dt>{copy.saver}</dt><dd>−{pounds(m.saverPence)}</dd></div>}
          {m.couponPence > 0 && <div><dt>{copy.discount}</dt><dd>−{pounds(m.couponPence)}</dd></div>}
          <div className="-total"><dt>{copy.totals.paid}</dt><dd>{pounds(m.paidPence)}</dd></div>
          {m.walletPence > 0 && <div><dt>{copy.totals.wallet}</dt><dd>{pounds(m.walletPence)}</dd></div>}
          {m.chargedPence > 0 && <div><dt>{m.method === "bnpl" ? copy.totals.klarna : copy.totals.card}</dt><dd>{pounds(m.chargedPence)}</dd></div>}
          {m.paidPence === 0 && <div><dt>{copy.totals.how}</dt><dd>{METHOD.free}</dd></div>}
          {m.givenPence > 0 && <div><dt>{copy.totals.given}</dt><dd>−{pounds(m.givenPence)}</dd></div>}
        </dl>

        <p className="rt-receipt__note">{copy.notInvoice}</p>
        {discounts && <p className="rt-receipt__note">{copy.discountNote}</p>}
      </article>
      <div className="rt-acc__actions">
        <button type="button" className="button -md -purple-1 text-white" onClick={() => window.print()}>{copy.print}</button>
      </div>
    </div>
  );
}
