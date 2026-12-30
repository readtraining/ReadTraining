"use client";

import React, { useEffect, useRef, useState } from "react";
import { ErrorState } from "@/components/states/States";
import { admin as A } from "@/data/admin";
import { formatPrice } from "@/lib/format";
import { api } from "@/lib/trpc/react";

const t = A.dataReport;

// A learner's data for a subject access request (decided 15 Dec 2026, docs/architecture-review-m4.md Task 3): opened from their
// record's Export data (or the Learners list's ⋯ menu). The API gathers only data about them, in plain words, with no staff IP
// addresses (admin.students.export, apps/api/src/modules/admin/subjectData.mts), and logs each opening. The report is written to the
// learner, so the admin checks it, prints it or saves it as PDF and sends it; the same data downloads as a machine-readable copy
// (Article 20). Printing shows the report only.
const dayOf = (iso) => (iso ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: iso.length === 10 ? "UTC" : "Europe/London" }).format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso)) : "");
const whenOf = (iso) => (iso ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(iso)) : "");
// a short day for the tables ("15 Dec 2026"), so their columns stay narrow
const shortDay = (iso) => (iso ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: iso.length === 10 ? "UTC" : "Europe/London" }).format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso)) : "");
const pounds = (n) => (n == null ? "" : n < 0 ? `−${formatPrice(-n)}` : formatPrice(n));

function Section({ title, empty, children }) {
  return (
    <section className="rt-datarep__part">
      <h2>{title}</h2>
      {empty ? <p className="rt-datarep__none">{t.none}</p> : children}
    </section>
  );
}

const Rows = ({ rows }) => (
  <dl className="rt-datarep__dl">
    {rows.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
  </dl>
);

// a cell's second line: its parts that are there, joined; nothing when none is
const Sub = ({ parts }) => {
  const text = parts.filter(Boolean).join(" · ");
  return text ? <small>{text}</small> : null;
};

// `keep`: the columns kept on one line (references, dates, amounts); the others wrap
function Table({ head, rows, keep = [] }) {
  return (
    <div className="rt-datarep__scroll">
      <table className="rt-datarep__table">
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={keep.includes(j) ? "-keep" : undefined}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export default function AdminLearnerData({ id }) {
  const exporter = api.admin.students.export.useMutation();
  const asked = useRef(false);
  const [data, setData] = useState(null);
  const open = () => exporter.mutateAsync({ userId: id }).then(setData).catch(() => {});
  // one opening, one entry in the activity log (a second mount in development doesn't ask again)
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    open();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (exporter.error) {
    const code = exporter.error.data?.code;
    if (code === "FORBIDDEN") return <p className="rt-acc__notice -warn" role="status">{t.noAccess}</p>;
    return <ErrorState onRetry={open} />;
  }
  if (!data) return <p className="rt-acc__note" role="status">{t.loading}</p>;

  const p = data.person;
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(p.name || p.email || "personal").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-data.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rt-datarep__wrap">
      <div className="rt-datarep__tools">
        <p className="rt-acc__note">{t.adminNote}</p>
        <div className="rt-datarep__buttons">
          <button type="button" className="button -md -purple-1 text-white" onClick={() => window.print()}>{t.print}</button>
          <button type="button" className="button -md -outline-purple-1" onClick={download}>{t.json}</button>
        </div>
      </div>

      <article className="rt-datarep" aria-labelledby="rt-datarep-h">
        <header className="rt-datarep__head">
          <h1 id="rt-datarep-h">{t.heading}</h1>
          <p>{t.preparedFor(p.name, p.email, dayOf(data.preparedAt))}</p>
        </header>

        <section className="rt-datarep__part rt-datarep__about">
          <h2>{t.about.title}</h2>
          {t.about.paragraphs.map((x) => <p key={x}>{x}</p>)}
          <p>{t.about.more}</p>
        </section>

        <Section title={t.details.title}>
          <Rows rows={[
            [t.details.name, p.name],
            [t.details.email, p.email],
            [t.details.phone, p.phone],
            [t.details.dob, p.dateOfBirth && dayOf(p.dateOfBirth)],
            [t.details.address, p.address.join(", ")],
            [t.details.news, p.newsAndOffers.agreed ? t.details.newsYes(dayOf(p.newsAndOffers.since)) : t.details.newsNo],
            [t.details.photo, p.profilePhoto ? t.details.photoYes : t.no],
          ]} />
        </Section>

        <Section title={t.signIn.title}>
          <Rows rows={[
            [t.signIn.created, dayOf(data.signIn.accountCreated)],
            [t.signIn.confirmed, data.signIn.emailConfirmed ? dayOf(data.signIn.emailConfirmed) : t.no],
            [t.signIn.last, whenOf(data.signIn.lastSignIn)],
            [t.signIn.methods, data.signIn.methods.join(", ")],
            [t.signIn.cards, data.signIn.savedCardsWithStripe ? t.signIn.cardsYes : t.none],
          ]} />
        </Section>

        <Section title={t.accounts.title} empty={!data.accounts.length}>
          <Table head={[t.accounts.kind, t.accounts.name, t.accounts.role, t.accounts.since]}
            keep={[3]} rows={data.accounts.map((a) => [a.kind, a.name, [a.role, a.jobTitle].filter(Boolean).join(", "), shortDay(a.since)])} />
        </Section>

        <Section title={t.bookings.title} empty={!data.bookings.length}>
          <Table head={[t.bookings.ref, t.bookings.booked, t.bookings.course, t.bookings.starts, t.bookings.places, t.bookings.paid, t.bookings.by, t.bookings.status]}
            keep={[0, 1, 3, 4, 5, 6]} rows={data.bookings.map((b) => [
              b.reference,
              shortDay(b.booked),
              <>{b.course}{b.package ? ` (${b.package})` : ""}<small>{t.bookings.billed}: {[b.billedTo.name, b.billedTo.company, b.billedTo.email, b.billedTo.phone, b.billedTo.address.join(", ")].filter(Boolean).join(" · ")}</small></>,
              b.starts ? shortDay(b.starts) : "",
              b.places,
              pounds(b.paid),
              b.paidBy,
              b.status,
            ])} />
        </Section>

        <Section title={t.learner.title} empty={!data.coursesAsLearner.length}>
          <Table head={[t.learner.ref, t.learner.course, t.learner.starts, t.learner.as, t.learner.firstAid]}
            keep={[0, 2]} rows={data.coursesAsLearner.map((c) => [c.reference, c.course, c.starts ? shortDay(c.starts) : "", [c.name, c.email, c.phone].filter(Boolean).join(" · "), c.firstAid || ""])} />
        </Section>

        <Section title={t.payments.title} empty={!data.payments.length}>
          <Table head={[t.payments.ref, t.payments.date, t.payments.card, t.payments.wallet, t.payments.status]}
            keep={[0, 1, 2, 3]} rows={data.payments.map((x) => [x.reference, shortDay(x.date), pounds(x.byCard), x.fromWallet ? pounds(x.fromWallet) : "", x.status])} />
        </Section>

        <Section title={t.refunds.title} empty={!data.refunds.length}>
          <Table head={[t.refunds.ref, t.refunds.asked, t.refunds.course, t.refunds.amount, t.refunds.status]}
            keep={[0, 1, 3]} rows={data.refunds.map((r) => [
              r.reference,
              shortDay(r.requested),
              <>{r.course}<Sub parts={[
                r.kind,
                r.yourReason && `${t.refunds.yourReason}: “${r.yourReason}”`,
                r.providerReply && `${t.refunds.reply}: “${r.providerReply}”`,
                r.ourReason && `${t.refunds.ourReason}: “${r.ourReason}”`,
              ]} /></>,
              <>{pounds(r.amount)}{r.asked !== r.amount ? <small>{t.refunds.askedFor(pounds(r.asked))}</small> : null}</>,
              <>{r.status}<Sub parts={[
                r.providerDecided && `${t.refunds.providerDecided} ${shortDay(r.providerDecided)}`,
                r.decided && `${t.refunds.decided} ${shortDay(r.decided)}`,
                r.refunded && `${t.refunds.refunded} ${shortDay(r.refunded)}`,
                r.paidBack,
              ]} /></>,
            ])} />
        </Section>

        <Section title={t.wallet.title} empty={!data.wallet.entries.length}>
          <Rows rows={[[t.wallet.balance, pounds(data.wallet.balance)]]} />
          <Table head={[t.wallet.date, t.wallet.amount, t.wallet.note]} keep={[0, 1]} rows={data.wallet.entries.map((w) => [shortDay(w.date), pounds(w.amount), w.note || ""])} />
        </Section>

        <Section title={t.basket.title} empty={!data.savedBasket.length}>
          <Table head={[t.basket.course, t.basket.date, t.basket.places]} keep={[1]} rows={data.savedBasket.map((b) => [b.course, b.date ? shortDay(b.date) : "", b.places])} />
        </Section>

        <Section title={t.enquiries.title} empty={!data.enquiries.length}>
          <Table head={[t.enquiries.ref, t.enquiries.sent, t.enquiries.about, t.enquiries.sentTo, t.enquiries.status]}
            keep={[0, 1]} rows={data.enquiries.map((e) => [
              e.reference,
              shortDay(e.sent),
              <>{e.about}<Sub parts={[
                e.kind,
                [e.name, e.company, e.email, e.phone].filter(Boolean).join(", "),
                e.people && t.enquiries.people(e.people),
                e.location && `${t.enquiries.location}: ${e.location}`,
                e.preferredDates && `${t.enquiries.dates}: ${e.preferredDates}`,
                e.message && `${t.enquiries.message}: “${e.message}”`,
              ]} /></>,
              e.sentTo,
              e.status,
            ])} />
        </Section>

        <Section title={t.notifications.title} empty={!data.notifications.length}>
          <Table head={[t.notifications.date, t.notifications.what, t.notifications.read]} keep={[0]} rows={data.notifications.map((n) => [shortDay(n.date), n.title, n.read ? t.yes : t.no])} />
        </Section>

        <Section title={t.skillSaver.title} empty={!data.skillSaver}>
          {data.skillSaver && <p>{t.skillSaver.level(data.skillSaver.level, dayOf(data.skillSaver.reached))}</p>}
        </Section>

        <Section title={t.activity.title} empty={!data.activity.length}>
          <p className="rt-datarep__lead">{t.activity.note}</p>
          <Table head={[t.activity.date, t.activity.what, t.activity.ip]} keep={[0]} rows={data.activity.map((a) => [whenOf(a.date), a.what, a.ipAddress || ""])} />
        </Section>
      </article>
    </div>
  );
}
