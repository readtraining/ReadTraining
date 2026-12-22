"use client";

import React, { useEffect, useState } from "react";
import DateField from "@/components/admin/DateField";
import { ErrorState } from "@/components/states/States";
import { pw } from "@/data/providerWorkspace";
import { formatPrice } from "@/lib/format";
import { changeOf, quickOf, quickRanges, rangeFromAddress, rangeProblem, rangeWords, ukToday } from "@/lib/performance";
import { useProviderAccess } from "@/lib/providerAccess";
import { api } from "@/lib/trpc/react";
import NavIcon from "@/components/admin/navIcons";
import { Tabs, getQuery, setQuery } from "./providerParts";

// Performance (M5-35; API provider.performance, M5-34; the brief: "totals for revenue, enrolments and enquiries, with this-month figures
// and a date range"). It opens on this month (T6); the days are quick choices or two days chosen by hand, kept in the address (?from=&to=).
// Each total stands beside how it compares with the same number of days just before, whose dates are named. The earning is only in the
// answer for the roles that view finance, so the page shows it only when it is there; it can be below zero (a refund never gives the
// card fee back). Real figures only: reviews come back when booking reviews are real.
const copy = pw.performance;

// pounds, a minus as a proper minus sign before the £; whole pounds without ".00"
const money = (pence) => `${pence < 0 ? "−" : ""}${formatPrice(Math.abs(pence) / 100).replace(/\.00$/, "")}`;
const count = (n) => n.toLocaleString("en-GB");

function Change({ now, before, earning }) {
  const c = changeOf(now, before, { earning });
  const percent = c.percent === undefined ? "" : `${c.percent >= 10 ? Math.round(c.percent).toLocaleString("en-GB") : c.percent.toFixed(1)}%`;
  if (c.kind !== "up" && c.kind !== "down") return <span className="rt-perf-change">{copy.change[c.kind]}</span>;
  return <span className={`rt-perf-change -${c.kind}`}><span aria-hidden="true">{c.kind === "up" ? "↑" : "↓"} </span><span className="rt-sr">{copy.change[c.kind]} </span>{percent}</span>;
}

const Waiting = () => <div aria-busy="true" aria-label="Loading"><div className="rt-pws-skel__stats" aria-hidden="true">{[0, 1, 2].map((i) => <span key={i} className="rt-pws-skel__block -stat"></span>)}</div></div>;

export default function ProviderPerformance() {
  const { organisationId } = useProviderAccess();
  const [today, setToday] = useState("");
  const [range, setRange] = useState(null); // { from, to }, once the address has been read
  useEffect(() => {
    const t = ukToday();
    setToday(t);
    setRange(rangeFromAddress(getQuery("from"), getQuery("to"), t));
  }, []);
  const problem = range ? rangeProblem(range) : "";
  const query = api.provider.performance.useQuery({ organisationId, ...(range ?? {}) }, { enabled: Boolean(organisationId && range && !problem), placeholderData: (prev) => prev });

  const show = (next) => {
    setRange(next);
    const usual = quickOf(next, today) === "month"; // what the page opens on: a clean address
    setQuery("from", usual ? "" : next.from);
    setQuery("to", usual ? "" : next.to);
  };
  if (!range) return <Waiting />;
  const quick = quickRanges(today);
  const day = (k, extra) => (
    <div className="rt-field rt-adm-select -inline">
      <label htmlFor={`rt-perf-${k}`} className="rt-sr">{copy[k]}</label>
      <DateField id={`rt-perf-${k}`} compact prefix={copy[k]} value={range[k]} onChange={(v) => v && show({ ...range, [k]: v })} invalid={Boolean(problem)} describedBy={problem ? "rt-perf-days-e" : undefined} {...extra} />
    </div>
  );
  const d = query.data;
  const cards = d && [
    { key: "revenue", icon: "orders", now: d.totals.revenuePence, before: d.previous.revenuePence, say: money },
    ...("earningPence" in d.totals ? [{ key: "earning", icon: "payouts", now: d.totals.earningPence, before: d.previous.earningPence, say: money }] : []),
    { key: "enrolments", icon: "learners", now: d.totals.enrolments, before: d.previous.enrolments, say: count },
    { key: "enquiries", icon: "requests", now: d.totals.enquiries, before: d.previous.enquiries, say: count, note: d.totals.enquiries ? copy.won(d.totals.enquiriesWon) : null },
  ];
  const nothing = cards?.every((c) => c.now === 0);

  return (
    <div className="rt-acc__stack">
      <div>
        <div className="rt-perf-bar">
          <Tabs tabs={Object.entries(copy.quick).map(([key, label]) => ({ key, label }))} value={quickOf(range, today)} onChange={(k) => show(quick[k])} label={copy.days} />
          <div className="rt-perf-bar__days" role="group" aria-label={copy.pick}>
            {day("from", { max: range.to < today ? range.to : today })}
            {day("to", { min: range.from, max: today })}
          </div>
        </div>
        {problem && <p className="rt-q__err rt-perf-bar__err" id="rt-perf-days-e" role="alert">{copy.long}</p>}
      </div>

      {query.error ? (
        <ErrorState title={copy.failed} onRetry={() => query.refetch()} />
      ) : !d ? (
        !problem && <Waiting />
      ) : (
        <section aria-labelledby="rt-perf-h" aria-busy={query.isPlaceholderData || undefined} className={`rt-perf${query.isPlaceholderData || problem ? " is-old" : ""}`}>
          <h2 className="rt-perf__h" id="rt-perf-h">{rangeWords(d.range, today)}</h2>
          <ul className={`rt-perf__cards${cards.length === 4 ? " -four" : ""}`}>
            {cards.map((c) => (
              <li key={c.key} className="rt-perf__card">
                <span className="rt-perf__icon" aria-hidden="true"><NavIcon name={c.icon} /></span>
                <span className="rt-perf__label">{copy.totals[c.key]}</span>
                <strong className="rt-perf__value">{c.say(c.now)}</strong>
                <span className="rt-perf__foot"><Change now={c.now} before={c.before} earning={c.key === "earning"} /><span>{copy.was.replace("{v}", c.say(c.before))}</span></span>
                {c.note && <span className="rt-perf__note">{c.note}</span>}
              </li>
            ))}
          </ul>
          <p className="rt-sr" aria-live="polite">{query.isPlaceholderData ? "" : `${copy.shown} ${rangeWords(d.range, today)}`}</p>
          {nothing && <p className="rt-perf__none">{copy.none}</p>}
          <p className="rt-acc__note">{copy.compared.replace("{v}", rangeWords(d.before, today))} {copy.refunds}</p>
        </section>
      )}
    </div>
  );
}
