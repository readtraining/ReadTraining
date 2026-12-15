"use client";

import React from "react";
import Link from "next/link";
import { account } from "@/data/account";
import { api } from "@/lib/trpc/react";
import { formatDay, formatPrice, ukDay } from "@/lib/format";
import { EmptyState } from "@/components/states/States";

const copy = account.wallet;

// Wallet (M4-44, plan W1–W6; API me.wallet): the learner's credit balance, every movement with the balance after it, and how wallet
// credit works. Credit is only ever added by our team (with its reason), spent at checkout ("Use my wallet balance") and comes back
// when a booking paid from it isn't completed or is refunded. All from the server; nothing is kept in the browser.
export default function AccountWallet() {
  const wallet = api.me.wallet.get.useQuery();
  if (wallet.isError) return <p className="rt-acc__notice -critical" role="alert">{copy.loadFailed}</p>;
  if (!wallet.data) return <p className="rt-acc__note" aria-busy="true">{copy.loading}</p>;
  const { balancePence, entries } = wallet.data;
  // the balance after each movement, newest first: today's balance, less everything newer
  let after = balancePence;
  const rows = entries.map((e) => {
    const row = { ...e, after };
    after -= e.amountPence;
    return row;
  });

  return (
    <div className="rt-acc__stack">
      <section className="rt-acc__card rt-acc__wallet" aria-labelledby="rt-wl-h">
        <div>
          <h2 className="rt-acc__eyebrow" id="rt-wl-h">{copy.balance}</h2>
          <p className="rt-acc__walletamt">{formatPrice(balancePence / 100)}</p>
          {balancePence > 0 && <p className="rt-acc__note">{copy.use}</p>}
        </div>
        <Link href={account.dashboard.next.cta.href} className="button -md -purple-1 text-white">{account.dashboard.next.cta.label}</Link>
      </section>

      <section className="rt-acc__card rt-biz__tablecard" aria-labelledby="rt-wl-tx-h">
        <h2 className="rt-acc__h2" id="rt-wl-tx-h">{copy.history}</h2>
        {rows.length ? (
          <table className="rt-biz__table rt-acc__wallet">
            <thead><tr>{copy.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
            <tbody>
              {rows.map((t, i) => (
                <tr key={`${t.at}-${i}`}>
                  <td data-label={copy.columns[0]}>{formatDay(ukDay(t.at))}</td>
                  <td data-label={copy.columns[1]}>{labelOf(t)}</td>
                  <td data-label={copy.columns[2]}><b className={t.amountPence > 0 ? "rt-acc__credit" : undefined}>{t.amountPence > 0 ? "+" : "−"}{formatPrice(Math.abs(t.amountPence) / 100)}</b></td>
                  <td data-label={copy.columns[3]}>{formatPrice(t.after / 100)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <EmptyState inCard title={copy.none.title} text={copy.none.text} />
        )}
      </section>

      <section className="rt-acc__card" aria-labelledby="rt-wl-how-h">
        <h2 className="rt-acc__h2" id="rt-wl-how-h">{copy.how.title}</h2>
        <ul className="rt-bk__trust rt-acc__howlist">
          {copy.how.items.map((t) => <li key={t}><span className="fb-ticks__icon" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2.5 6.2 5 8.6l4.5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></span>{t}</li>)}
        </ul>
      </section>
    </div>
  );
}

// what a movement was, in the learner's words: credit from our team with its reason, spent on a booking, or credit back
function labelOf(t) {
  if (t.kind === "credit") return t.note ? copy.kinds.creditWhy.replace("{note}", t.note) : copy.kinds.credit;
  if (t.kind === "spend") return copy.kinds.spend.replace("{ref}", t.booking || "");
  return t.note ? copy.kinds.returnWhy.replace("{note}", t.note) : copy.kinds.return;
}
