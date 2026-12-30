"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { account } from "@/data/account";
import { api } from "@/lib/trpc/react";
import { formatDay, ukDay } from "@/lib/format";
import { METHOD, bookingQuery, pounds, purchaseStatus } from "@/lib/myBookings";
import { EmptyState, ErrorState } from "@/components/states/States";
import CataloguePagination from "@/components/courses/CataloguePagination";
import { RowMenu, getQuery, setQuery } from "@/components/admin/adminParts";
import { RefundDialog } from "./RefundRequest";

const copy = account.purchases;

// Purchase history (the client's "Purchase history", M4-42): every booking the person paid for (API me.bookings.purchases; never one
// they are only a learner on), newest first, as a table (cards on phones): the reference, when it was paid, its courses, what was paid
// and how (with what was given back), and its status. Its reference opens its page (as in the admin's tables). Each row ends with the
// site's ⋯ row menu alone (RowMenu, as on the admin's and the provider's lists): View booking, its Receipt when it has one (an online
// booking; a staff booking, made by our team, has none: ask us for its paperwork), Request a refund while any of its courses can be asked for (M5-12;
// the brief: the student asks from Purchase History with a reason), and the choice of a refund or another date when a provider
// cancelled its date (M5-41). The words of where each course's refund stands are on the booking's page and in the pop-up's choice.
// 10 bookings a page (the server pages them, a booking never split), the page in the address (?page=2) as on Notifications, so a
// refresh or the booking page's back link returns to it (a row's View booking and Receipt carry it, ?page=2); a refund asked on page 2
// refreshes page 2 (the pop-ups invalidate the list).
export default function AccountPurchases() {
  const [page, setPage] = useState(null); // null until the address is read, so page 1 isn't fetched first on ?page=2
  useEffect(() => {
    const n = Math.floor(Number(getQuery("page")));
    setPage(n > 1 ? n : 1);
  }, []);
  const list = api.me.bookings.purchases.useQuery({ page: page ?? 1 }, { enabled: page !== null, staleTime: 30_000, placeholderData: (prev) => prev });
  const [asking, setAsking] = useState(null); // { booking, course }: the refund pop-up (course null: its choice of course)
  const [said, setSaid] = useState("");
  const goTo = (n) => { setPage(n); setQuery("page", n > 1 ? String(n) : ""); };
  // a page past the last (an old ?page=99) is answered with the last page: the address follows it
  const sent = list.data?.page;
  useEffect(() => {
    if (sent && page && sent !== page && !list.isPlaceholderData) goTo(sent);
  }, [sent, page, list.isPlaceholderData]); // eslint-disable-line react-hooks/exhaustive-deps -- follows the page the server sent
  if (page === null || list.isPending) return <p className="rt-acc__note" role="status">{copy.loading}</p>;
  if (list.error) return <ErrorState title={copy.failed} onRetry={() => list.refetch()} />;
  const { purchases, total, perPage } = list.data;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const shown = Math.min(list.data.page, pages);
  const q = bookingQuery({ page: shown > 1 ? shown : null }); // the page the rows' links return to
  if (!purchases.length) {
    return <EmptyState large icon="icon-document" headingLevel={2} title={copy.empty.title} text={copy.empty.text} action={{ href: account.dashboard.next.cta.href, label: account.dashboard.next.cta.label }} />;
  }
  const paidWith = (o) => (o.method === "free" ? METHOD.free : [METHOD[o.method], o.walletPence > 0 && o.method !== "wallet" ? METHOD.wallet.toLowerCase() : null].filter(Boolean).join(" and "));

  return (
    <div className="rt-acc__stack">
    {said && <p className="rt-acc__notice -ok" role="status">{said}</p>}
    <RefundDialog open={Boolean(asking)} onClose={() => setAsking(null)} bookingRef={asking?.booking ?? ""} courseRef={asking?.course ?? null} onDone={setSaid} />
    <div className="rt-acc__card rt-biz__tablecard">
      <table className="rt-biz__table rt-acc__purch">
        <thead><tr>{copy.columns.map((c) => <th key={c} scope="col">{c}</th>)}<th scope="col"><span className="rt-sr">Actions</span></th></tr></thead>
        <tbody>
          {purchases.map((o) => {
            const [tone, words] = purchaseStatus(o);
            return (
              <tr key={o.ref}>
                <td data-label={copy.columns[0]}><Link href={`/account/bookings/${o.ref}${q}`} className="rt-biz__name">{o.ref}</Link>{o.staff && <small>{copy.staff}</small>}{o.bookedWith && <small className="rt-acc__pclamp" title={copy.bookedWith.replace("{name}", o.bookedWith)}>{copy.bookedWith.replace("{name}", o.bookedWith)}</small>}</td>
                <td data-label={copy.columns[1]} className="rt-acc__pday">{formatDay(ukDay(o.at))}</td>
                <td data-label={copy.columns[2]} className="rt-acc__pc"><span className="rt-acc__pclamp" title={o.titles[0]}>{o.titles[0]}</span>{o.titles.length > 1 && <small>+ {o.titles.length - 1} more</small>}</td>
                <td data-label={copy.columns[3]}><b>{pounds(o.paidPence)}</b><small>{paidWith(o)}{o.givenPence > 0 ? ` · ${(o.failedRefund ? copy.givenPending : copy.given).replace("{amount}", pounds(o.givenPence))}` : ""}</small></td>
                <td data-label={copy.columns[4]}><span className={`rt-pill rt-acc__status -${tone}`}>{words}</span></td>
                <td className="rt-biz__act"><RowMenu label={copy.menu.replace("{ref}", o.ref)} items={menuOf(o, setAsking, q)} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    {pages > 1 && <div className="rt-acc__pages"><CataloguePagination page={shown} totalPages={pages} hrefFor={(p) => `?page=${p}`} onNavigate={goTo} /></div>}
    </div>
  );
}

// A booking's ⋯ menu: View booking always; its receipt when it has one (an online booking); Request a refund while any course can be asked for (one: the pop-up opens on it; several:
// its choice of course); the choice of a refund or another date when a provider cancelled its date (its own page, as the booking
// page links it)
function menuOf(o, onAsk, q) {
  const askable = o.refunds.filter((r) => r.canAsk);
  const choosing = o.refunds.find((r) => r.why === "choosing" && r.choicePath);
  return [
    { label: copy.view, href: `/account/bookings/${o.ref}${q}` },
    o.receipt && { label: copy.receipt, href: `/account/bookings/${o.ref}/receipt${q}` },
    askable.length > 0 && { label: account.refund.button, onClick: () => onAsk({ booking: o.ref, course: askable.length === 1 ? askable[0].ref : null }) },
    choosing && { label: copy.choose, href: choosing.choicePath },
  ].filter(Boolean);
}
