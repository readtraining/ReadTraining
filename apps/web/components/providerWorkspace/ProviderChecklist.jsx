"use client";

import React from "react";
import Link from "next/link";
import { pw } from "@/data/providerWorkspace";
import { usePayoutState } from "./SettingsPayouts";
import { api } from "@/lib/trpc/react";
import { useProviderAccess } from "@/lib/providerAccess";
import { useWorkspace } from "@/lib/workspaceContext";
import { useFromLink } from "@/lib/backLink";

const copy = pw.checklist;
// who can do each step (the shared permission table), so a step's link shows only to someone who can follow it
const NEEDS = { approved: "provider.review.send", profile: "provider.profile.edit", policy: "provider.terms.edit", course: "provider.courses.edit", date: "provider.cohorts.edit", payouts: "provider.payoutAccount.manage" };

// Getting set up to sell (provider checklist, in our design): approval, the public profile, the cancellation policy, a
// first course, a first date and, last, payouts (a payout account Stripe says can be paid, M4-46), each worked out from the real records, with how many are done. Shown on the dashboard to the
// people who set the account up (and on the Account review page while waiting), until every step is done. `heading` picks the
// heading level for where it sits. `compact` (the dashboard): the progress and only the next step to do, with every step a click
// away (Show all steps), so a new provider still sees the rest of the dashboard on the first screen.
export default function ProviderChecklist({ heading = 2, compact = false }) {
  const [open, setOpen] = React.useState(false);
  const workspace = useWorkspace();
  const { organisationId, can } = useProviderAccess();
  const link = useFromLink();
  const shown = can("provider.profile.edit") || can("provider.courses.edit");
  const on = { enabled: Boolean(organisationId) && shown };
  const profile = api.provider.profile.get.useQuery({ organisationId }, on);
  const courses = api.provider.courses.list.useQuery({ organisationId }, { enabled: on.enabled && can("provider.courses.view") });
  const payoutState = usePayoutState();
  if (!shown) return null;
  if (!profile.data || courses.isLoading) {
    return profile.isError ? null : <span className="rt-pws-skel__block -check" aria-hidden="true"></span>;
  }

  const p = profile.data;
  const list = courses.data || [];
  const status = workspace?.status;
  const done = {
    approved: status === "active",
    profile: Boolean(p.headline && p.bio && p.logoUrl),
    policy: Boolean(p.cancellationPolicy),
    course: list.length > 0,
    // learners have been able to book a date: a course that has gone live with a date taking bookings (one that has run since
    // still counts) or a self-paced option (`onSale`, provider.courses.list). A draft's dates, or ones with bookings off, aren't yet.
    date: list.some((c) => c.onSale),
    // the payout account Stripe says can be paid (M4-46, Settings › Payouts)
    payouts: payoutState === "enabled",
  };
  const keys = Object.keys(copy.steps);
  const count = keys.filter((k) => done[k]).length;
  if (count === keys.length) return null;
  const H = `h${heading}`;
  const S = `h${heading + 1}`;
  const textOf = (k) => {
    const step = copy.steps[k];
    // a step's words can depend on the account's status; a step already done reads as it does once approved
    return typeof step.text === "string" ? step.text : step.text[done[k] && k !== "approved" ? "active" : status] || "";
  };
  // approval has an action only when our team is waiting on the provider; payouts has the connect address once it exists
  const actionOf = (k) => (k === "approved" ? (status === "changes_requested" ? { ...copy.steps[k].action, href: link(copy.steps[k].action.href) } : null) : k === "payouts" ? (pw.payouts.connect ? { label: pw.payouts.label, href: pw.payouts.connect } : "soon") : copy.steps[k].action);
  const next = keys.find((k) => !done[k]);
  const listShown = !compact || open;

  return (
    <section className="rt-acc__card rt-pws-check" aria-labelledby="rt-pws-check-h">
      <div className="rt-pws-check__head">
        <H className="rt-dash__title" id="rt-pws-check-h">{copy.title}</H>
        <span className="rt-pws-check__count">{copy.done(count, keys.length)}</span>
      </div>
      <div className="rt-pws-check__bar" role="progressbar" aria-label={copy.title} aria-valuemin={0} aria-valuemax={keys.length} aria-valuenow={count} aria-valuetext={copy.done(count, keys.length)}>
        <span style={{ width: `${(count / keys.length) * 100}%` }}></span>
      </div>
      {compact && (
        <div className="rt-pws-check__next">
          <p><span className="rt-pws-check__nextlabel">Next:</span> {copy.steps[next].title}<span className="rt-pws-check__nexttext"> · {textOf(next)}</span></p>
          <div className="rt-pws-check__nextactions">
            {can(NEEDS[next]) && <StepAction k={next} action={actionOf(next)} />}
            <button type="button" className="rt-pws-check__toggle" aria-expanded={open} aria-controls="rt-pws-check-list" onClick={() => setOpen((x) => !x)}>{open ? "Hide steps" : "Show all steps"}</button>
          </div>
        </div>
      )}
      {listShown && <ol className="rt-pws-check__list" id="rt-pws-check-list">
        {keys.map((k) => {
          const step = copy.steps[k];
          const text = textOf(k);
          const action = actionOf(k);
          return (
            <li key={k} className={`rt-pws-check__item${done[k] ? " is-done" : ""}`}>
              <span className="rt-pws-check__mark" aria-hidden="true">{done[k] && <i className="icon-check text-10"></i>}</span>
              <div className="rt-pws-check__text">
                <S className="rt-pws-check__title">{step.title}<span className="rt-sr">{done[k] ? ": done" : ": to do"}</span></S>
                <p>{text}</p>
              </div>
              {!done[k] && can(NEEDS[k]) && <StepAction k={k} action={action} />}
            </li>
          );
        })}
      </ol>}
    </section>
  );
}

// a step's button: its page, or "Coming soon" (payouts, until Milestone 4)
function StepAction({ k, action }) {
  if (!action) return null;
  if (action === "soon") return <button type="button" className="button -sm -outline-purple-1 text-purple-1" disabled>{pw.payouts.soon}<span className="rt-sr">: {copy.steps[k].title}</span></button>;
  return <Link href={action.href} className="rt-dash__go">{action.label}<span className="rt-sr">: {copy.steps[k].title}</span><i className="icon-arrow-right text-10" aria-hidden="true"></i></Link>;
}
