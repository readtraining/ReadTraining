"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/trpc/react";
import CataloguePagination from "@/components/courses/CataloguePagination";
import { EmptyState, ErrorState } from "@/components/states/States";
import { formatWhen, getQuery, setQuery } from "@/components/admin/adminParts";
import { useFromLink } from "@/lib/backLink";

// The bell's number for one space ("learner": the site header; "provider": the workspace): checked every minute and when the tab
// is used again, only while signed in. A failure shows no number rather than an error (the bell is not the page's main job).
export function useNoticeCount(space, enabled = true) {
  const q = api.me.notifications.count.useQuery({ space }, { enabled, refetchInterval: 60_000, refetchOnWindowFocus: true, retry: false, staleTime: 20_000 });
  return q.data?.unread ?? 0;
}

const EMPTY = {
  learner: { title: "No notifications yet", text: "Updates on your bookings appear here." },
  provider: { title: "No notifications yet", text: "Updates on your courses, orders and bookings appear here." },
};

// One person's notifications (M4-45; API me.notifications): newest first, 10 a page, All or Unread (kept in the address);
// unread ones are marked. Opening one marks it read and goes to its page, whose back link returns here (lib/backLink.js); one
// with no page is marked read by its own button. "Mark all as read" clears the bell.
export default function NoticeList({ space }) {
  const fromHere = useFromLink();
  // its page's back link returns here: the provider workspace through ?from= (lib/backLink.js); a learner's booking page through
  // ?from=notifications (the account's own marker, as My learning's)
  const link = (href) => (space === "learner" ? (href.startsWith("/account/bookings/") ? `${href}${href.includes("?") ? "&" : "?"}from=notifications` : href) : fromHere(href));
  const utils = api.useUtils();
  const [show, setShow] = useState("all");
  const [page, setPage] = useState(1);
  useEffect(() => {
    if (getQuery("show") === "unread") setShow("unread");
    const n = Number(getQuery("page"));
    if (n > 1) setPage(Math.floor(n));
  }, []);
  const list = api.me.notifications.list.useQuery({ space, unread: show === "unread", page }, { placeholderData: (prev) => prev });
  const refresh = () => Promise.all([utils.me.notifications.list.invalidate(), utils.me.notifications.count.invalidate()]);
  const markRead = api.me.notifications.markRead.useMutation({ onSuccess: refresh });
  const markAll = api.me.notifications.markAllRead.useMutation({ onSuccess: refresh });
  const goTo = (n) => { setPage(n); setQuery("page", n > 1 ? String(n) : ""); };
  const pick = (v) => { setShow(v); setQuery("show", v === "all" ? "" : v); goTo(1); };
  // a page past the last (an old ?page=99, or the last one emptied by "Mark as read" under Unread) opens the last page that has
  // some, rather than saying "You're all caught up" while there are notifications (QA A7)
  const over = list.data && !list.isPlaceholderData && !list.data.notices.length && list.data.total > 0 && page > 1;
  useEffect(() => {
    if (over) goTo(Math.max(1, Math.ceil(list.data.total / list.data.perPage)));
  }, [over]); // eslint-disable-line react-hooks/exhaustive-deps -- runs when the page turns out to be past the last

  if (list.isLoading) return <p className="rt-acc__note" role="status">Loading your notifications…</p>;
  if (list.error) return <ErrorState onRetry={() => list.refetch()} />;
  const { notices, total, all, unread, perPage } = list.data;
  if (!all) return <EmptyState large icon="icon-notification" headingLevel={2} title={EMPTY[space].title} text={EMPTY[space].text} />;
  const pages = Math.max(1, Math.ceil(total / perPage));

  return (
    <div className="rt-acc__stack">
      <div className="rt-notes__bar">
        <div className="rt-acc__tabs" role="group" aria-label="Show notifications">
          {[["all", "All", all], ["unread", "Unread", unread]].map(([k, label, n]) => (
            <button key={k} type="button" className={`rt-tr__filter${show === k ? " is-on" : ""}`} aria-pressed={show === k} onClick={() => pick(k)}>{label}<span className="rt-tr__filter-n">{n}</span></button>
          ))}
        </div>
        <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => markAll.mutate({ space })} disabled={!unread || markAll.isPending}>Mark all as read</button>
      </div>
      <p className="rt-sr" aria-live="polite">{`${unread} unread`}</p>
      {notices.length ? (
        <div className="rt-acc__card">
          <ul className="rt-pws-note">
            {notices.map((n) => {
              const body = (
                <>
                  <span className="rt-pws-note__dot" aria-hidden="true"></span>
                  <span className="rt-pws-note__body">
                    <span className="rt-pws-note__text">{!n.read && <span className="rt-sr">Unread: </span>}{n.title}</span>
                    <small>{formatWhen(Date.parse(n.at))}</small>
                  </span>
                </>
              );
              return (
                <li key={n.id} className={n.read ? "" : "is-unread"}>
                  {n.link ? (
                    <Link href={link(n.link)} className="rt-pws-note__link" onClick={() => !n.read && markRead.mutate({ id: n.id })}>
                      {body}
                      <i className="icon-chevron-right text-12" aria-hidden="true"></i>
                    </Link>
                  ) : (
                    <div className="rt-pws-note__link">
                      {body}
                      {!n.read && <button type="button" className="rt-cd__link" onClick={() => markRead.mutate({ id: n.id })}>Mark as read</button>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {pages > 1 && <div className="rt-pws-coh__pages"><CataloguePagination page={Math.min(page, pages)} totalPages={pages} hrefFor={(p) => `?page=${p}`} onNavigate={goTo} /></div>}
        </div>
      ) : (
        <EmptyState inCard title="You’re all caught up" action={{ label: "Show all", onClick: () => pick("all") }} />
      )}
    </div>
  );
}
