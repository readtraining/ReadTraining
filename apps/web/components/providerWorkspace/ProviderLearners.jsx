"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import CataloguePagination from "@/components/courses/CataloguePagination";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { Empty, Loading, Search, getQuery, setQuery } from "./providerParts";
import { formatOrderDay } from "./moneyParts";
import { useSettled } from "./ProviderOrders";
import { useProviderAccess } from "@/lib/providerAccess";
import { ColWidths, SortTh } from "@/components/admin/adminParts";
import { ErrorState } from "@/components/states/States";
import { useFromLink } from "@/lib/backLink";

const copy = pw.orders;
const FIRST = { key: "name", dir: 1 };
export const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

// Learners (M4-35; API provider.learners.list): the people booked on the provider's courses, one per email (a tutor: those on the
// dates they teach), 10 a page, A to Z by default; one search box (name, email or phone) and the sort kept in the address.
// Columns: name, email, contact number, bookings and the last one. `courseId` (the course overview's Learners tab): that course's.
export default function ProviderLearners({ courseId = null }) {
  const { organisationId } = useProviderAccess();
  const link = useFromLink();
  const inPage = !courseId;
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState(FIRST);
  useEffect(() => {
    if (!inPage) return;
    setQ(getQuery("q") || "");
    const key = getQuery("sort");
    if (["name", "email", "bookings", "last"].includes(key)) setSort({ key, dir: getQuery("dir") === "desc" ? -1 : 1 });
    const n = Number(getQuery("page"));
    if (n > 1) setPage(Math.floor(n));
  }, [inPage]);
  const term = useSettled(q.trim());
  const query = api.provider.learners.list.useQuery(
    { organisationId, q: term || undefined, courseId: courseId || undefined, page, sort: sort.key, dir: sort.dir === 1 ? "asc" : "desc" },
    { enabled: Boolean(organisationId), placeholderData: (prev) => prev },
  );
  const keep = (k, v) => inPage && setQuery(k, v);
  const goTo = (n) => { setPage(n); keep("page", n > 1 ? String(n) : ""); };
  const search = (v) => { setQ(v); keep("q", v.trim()); goTo(1); };
  // a number or date column starts biggest first, a text column A to Z
  const sorter = {
    sort,
    by: (key, numeric = false) => {
      const next = sort.key === key ? { key, dir: -sort.dir } : { key, dir: numeric ? -1 : 1 };
      setSort(next);
      const plain = next.key === FIRST.key && next.dir === FIRST.dir;
      keep("sort", plain ? "" : next.key);
      keep("dir", plain ? "" : next.dir === 1 ? "asc" : "desc");
      goTo(1);
    },
  };

  if (query.isLoading) return <Loading rows={2} />;
  if (query.error) return <ErrorState onRetry={() => query.refetch()} />;
  const { learners, total, perPage } = query.data;
  if (!total && !term) return <Empty title={copy.noLearners.title} text={courseId ? "Learners appear here once they book this course." : copy.noLearners.text} />;
  const pages = Math.max(1, Math.ceil(total / perPage));

  return (
    <div className="rt-acc__stack">
      <div className="rt-cx" role="search" aria-label="Find learners">
        <div className="rt-cx__bar">
          <Search value={q} onChange={search} label="Name, email or phone" />
          <div className="rt-lr-count">
            <p aria-live="polite"><b>{total}</b> {total === 1 ? "learner" : "learners"}{term ? " match" : ""}</p>
            {term && <button type="button" className="rt-cd__link" onClick={() => search("")}>Clear filters</button>}
          </div>
        </div>
      </div>
      {learners.length ? (
        <div className="rt-acc__card rt-biz__tablecard rt-lr-table">
          <table className="rt-biz__table rt-adm-table">
            <ColWidths widths={["25%", "29%", "17%", "10%", null]} />
            <thead>
              <tr>
                <SortTh label="Name" col="name" sorter={sorter} />
                <SortTh label="Email address" col="email" sorter={sorter} />
                <th scope="col">Contact number</th>
                <SortTh label="Bookings" col="bookings" sorter={sorter} numeric right />
                <SortTh label="Last booking" col="last" sorter={sorter} numeric />
              </tr>
            </thead>
            <tbody>
              {learners.map((l) => (
                <tr key={l.key}>
                  <td data-label="Name">
                    <span className="rt-lr-who">
                      <span className="rt-lr-avatar" aria-hidden="true">{initials(l.name)}</span>
                      <span><Link href={link(`/provider/learners/${l.key}`)} className="rt-adm-strong">{l.name}</Link></span>
                    </span>
                  </td>
                  <td data-label="Email address">{l.email}</td>
                  <td data-label="Contact number">{l.phone || "—"}</td>
                  <td data-label="Bookings" className="rt-adm-num-cell rt-pws-money__num">{l.bookings}</td>
                  <td data-label="Last booking">{formatOrderDay(l.lastAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && <div className="rt-pws-coh__pages"><CataloguePagination page={Math.min(page, pages)} totalPages={pages} hrefFor={(p) => `?page=${p}`} onNavigate={goTo} /></div>}
        </div>
      ) : (
        <Empty icon="search" title="No learners match these details" action={{ label: "Clear filters", onClick: () => search("") }} />
      )}
    </div>
  );
}
