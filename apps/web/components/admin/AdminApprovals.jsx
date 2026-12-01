"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Sheet from "@/components/testPrep/runner/Sheet";
import { admin as A } from "@/data/admin";
import { api } from "@/lib/trpc/react";
import { refreshCourses } from "@/app/admin/actions";
import { useAdminAccess } from "@/lib/adminContext";
import { errorsFrom } from "@/lib/useMe";
import { focusFirstError } from "@/lib/focusFirstError";
import { waysLabel } from "@/lib/courseModes";
import { useFromLink } from "@/lib/backLink";
import { Tabs, getQuery, setQuery, Said, TableSkeleton, Empty, RowMenu, Req, formatWhen } from "./adminParts";
import { ErrorState } from "@/components/states/States";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { AdminDue, AdminStatus, AdminTag } from "./AdminStatus";
import TextArea from "@/components/forms/TextArea";
import { TOPIC_ERROR, TopicField } from "./AdminCourse";

const copy = A.approvals;
const TABS = ["waiting", "changes", "decided"];
const DAY = 86400000;

// One inbox for what providers send for review (API admin.courses): new courses and changes to live courses, oldest first so
// nothing waits silently, each with its deadline and the date it was sent; oldest first (or newest first, kept across the tabs). Each card's ⋮ menu: Review (the course), Preview, and its decisions: a new course
// can be approved or sent back here,
// a change approved or turned down. Sending back and turning down need a note, which the provider sees and is emailed (the site's
// pop-up, the first error focused). Approving one whose sub-category has topics asks for its topic in a pop-up (TopicField; the
// provider doesn't choose it), so those aren't ticked for approving together; the others can be. Tabs and the type filter are kept in
// the address. Deciding needs the "approve" switch; the API also stops anyone deciding on what they sent themselves.
const ORDERS = { oldest: "Oldest first", newest: "Newest first" };

export default function AdminApprovals() {
  const me = useAdminAccess();
  const link = useFromLink();
  const [tab, setTab] = useState("waiting");
  const [type, setType] = useState("all");
  // the order, kept across the tabs and in the address: oldest first by default (a queue, decided in the order it was sent)
  const [order, setOrder] = useState("oldest");
  const [picked, setPicked] = useState([]);
  const [asking, setAsking] = useState(null); // { item, decision }
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [topic, setTopic] = useState(""); // the topic chosen in the Approve pop-up
  const [said, setSaid] = useState("");
  const [unsent, setUnsent] = useState(""); // decisions saved whose email to the provider couldn't be sent: shown until the next run
  const [busy, setBusy] = useState(false);
  const formRef = useRef(null);
  const utils = api.useUtils();
  const query = api.admin.courses.queue.useQuery({ tab });
  const counts = api.admin.courses.counts.useQuery(undefined, { staleTime: 30000 }).data;
  const decide = api.admin.courses.decide.useMutation();
  const canDecide = Boolean(me?.permissions?.includes("approve"));

  useEffect(() => {
    const t = getQuery("tab");
    if (TABS.includes(t)) setTab(t);
    const ty = getQuery("type");
    if (ty && copy.types[ty]) setType(ty);
    if (getQuery("order") === "newest") setOrder("newest");
  }, []);
  if (query.isError) return <ErrorState title="We couldn't load the approvals" text="Check your connection, then try again." onRetry={() => query.refetch()} />;
  if (!query.data) return <TableSkeleton />;

  const now = Date.now();
  // when each was sent (waiting: an edit keeps its place) or decided
  const when = (a) => (a.sent || a.at ? new Date(a.sent || a.at).getTime() : now);
  const items = query.data.map((a) => ({ ...a, key: `${a.type}-${a.courseId}-${a.at}` }));
  const shown = items.filter((a) => type === "all" || a.type === type).sort((x, y) => (order === "newest" ? when(y) - when(x) : when(x) - when(y)));
  // a topic to choose (topicChoice.ask) is chosen one course at a time, in the Approve pop-up
  const asksTopic = (a) => Boolean(a.topicChoice?.ask);
  const pickable = tab === "waiting" ? shown.filter((a) => a.type === "new" && a.providerStatus === "active" && !a.own && !asksTopic(a)) : [];
  const allPicked = pickable.length > 0 && pickable.every((a) => picked.includes(a.key));
  // the queue on screen is waited for, so a decided card never stays with its buttons live; the rest catch up behind it
  const refresh = async () => {
    utils.admin.courses.counts.invalidate();
    utils.admin.courses.get.invalidate();
    utils.admin.courses.list.invalidate();
    await utils.admin.courses.queue.invalidate().catch(() => {});
  };

  const choose = (t) => {
    setTab(t);
    setPicked([]);
    setQuery("tab", t === "waiting" ? "" : t);
  };
  const chooseType = (t) => {
    setType(t);
    setPicked([]);
    setQuery("type", t === "all" ? "" : t);
  };
  const chooseOrder = (o) => {
    setOrder(o);
    setQuery("order", o === "oldest" ? "" : o);
  };
  const toggle = (key) => setPicked((p) => (p.includes(key) ? p.filter((x) => x !== key) : [...p, key]));
  const run = async (list, decision, message, chosenTopic) => {
    setBusy(true);
    setUnsent("");
    let done = 0;
    let outbox = false;
    const failed = [];
    const notEmailed = [];
    for (const it of list) {
      try {
        // decided on the version listed (sent at it.at); a course or change the provider changed since is refused
        const r = await decide.mutateAsync({ courseId: it.courseId, decision, message, seen: it.at, ...(chosenTopic ? { topic: chosenTopic } : {}) });
        done += 1;
        if (r.outbox) outbox = true;
        else if (!r.emailed) notEmailed.push(`“${it.title}”`);
      } catch (e) {
        // the refusal itself (a retired entry, something missing, another admin decided…), or a field's message
        const { fields, general } = errorsFrom(e);
        failed.push(`${it.title}: ${general || Object.values(fields)[0] || "That didn’t work. Reload the page and try again."}`);
      }
    }
    if (done) refreshCourses().catch(() => {});
    await refresh();
    setBusy(false);
    setPicked([]);
    const verb = { approve: "Approved", approveChange: "Change approved on", changes: "Asked for changes on", rejectChange: "Change turned down on" }[decision];
    setSaid([done ? (list.length === 1 ? `${verb}: ${list[0].title}` : `${verb} ${done} courses`) : "", done && outbox ? copy.emailOutbox.replace(/\.$/, "") : "", ...failed].filter(Boolean).join(". "));
    if (notEmailed.length) setUnsent(copy.notEmailedFor(notEmailed.join(", ")));
    return failed;
  };
  const open = (item, decision) => {
    setAsking({ item, decision });
    setReason("");
    setError("");
    setTopic(item.topicChoice?.current || "");
  };
  // Approve: straight through, or the pop-up when the topic is to be chosen
  const approve = (a, decision) => (asksTopic(a) ? open(a, decision) : !busy && run([a], decision));
  const approving = asking && (asking.decision === "approve" || asking.decision === "approveChange");
  const send = async (e) => {
    e.preventDefault();
    if (approving) {
      if (!topic) {
        setError(TOPIC_ERROR);
        return focusFirstError(formRef.current);
      }
      const failed = await run([asking.item], asking.decision, undefined, topic);
      if (!failed.length) setAsking(null);
      else setError(failed[0].split(": ").slice(1).join(": ") || "That didn’t work. Reload the page and try again.");
      return;
    }
    if (!reason.trim()) {
      setError(asking.decision === "rejectChange" ? "Enter why the change is not approved." : "Enter what the provider needs to change.");
      return focusFirstError(formRef.current);
    }
    const failed = await run([asking.item], asking.decision, reason.trim());
    if (!failed.length) setAsking(null);
    else setError(failed[0].split(": ").slice(1).join(": ") || "That didn’t work. Reload the page and try again.");
  };

  const tabs = TABS.map((t) => ({ key: t, label: copy.tabs[t], count: t === "decided" ? undefined : counts?.[t] }));
  const types = [{ key: "all", label: copy.filterAll }, ...Object.entries(copy.types).map(([key, label]) => ({ key, label }))];

  return (
    <div className="rt-acc__stack">
      {/* one row: the status pills on the left; the type (a dropdown, as a list's second filter is) and the order on the right. Select all and Approve selected get their
          own bar right above the cards, only where there are courses to approve together */}
      <div className="rt-adm-toolbar -oneline">
        <Tabs tabs={tabs} value={tab} onChange={choose} label="Show approvals" />
        <div className="rt-adm-toolbar__end">
          <div className="rt-field rt-adm-select -fit">
            <label htmlFor="rt-adm-atype" className="rt-sr">Type</label>
            <FieldSelect id="rt-adm-atype" label="Type" value={type} onChange={chooseType} options={types.map((t) => ({ value: t.key, label: t.label }))} compact />
          </div>
          {/* "Sort by" with the sort icon, opening the two orders (the current one ticked), as YouTube's and Google's lists do */}
          {shown.length > 1 && (
            <RowMenu label={`Sort by, ${ORDERS[order].toLowerCase()}`} triggerClass="rt-adm-sortbtn" trigger={<><i className="icon-list-sort text-16" aria-hidden="true"></i><span aria-hidden="true">Sort by</span></>}
              items={Object.entries(ORDERS).map(([value, text]) => ({ key: value, label: text, svg: <i className={`icon-check text-12 rt-adm-sortbtn__tick${order === value ? "" : " -off"}`} aria-hidden="true"></i>, onClick: () => chooseOrder(value) }))} />
          )}
        </div>
      </div>
      {shown.length > 0 && canDecide && pickable.length > 0 && (
        <div className="rt-adm-pickbar">
          <label className="rt-bk__check" htmlFor="rt-adm-all">
            <input id="rt-adm-all" type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? [] : pickable.map((a) => a.key))} />
            <span>Select all new courses</span>
          </label>
          <div className="rt-adm-pickbar__end">
            <button type="button" className="button -sm -purple-1 text-white" disabled={!picked.length || busy} onClick={() => run(pickable.filter((a) => picked.includes(a.key)), "approve")}>
              {picked.length ? `Approve selected (${picked.length})` : "Approve selected"}
            </button>
          </div>
        </div>
      )}
      <Said text={said} />
      {unsent && <p className="rt-acc__notice -warn" role="alert">{unsent}</p>}

      {shown.length ? (
        <ul className="rt-adm-items">
          {shown.map((a) => {
            const at = when(a);
            const providerReady = a.providerStatus === "active";
            return (
              <li key={a.key} className={`rt-acc__card rt-adm-item${picked.includes(a.key) ? " is-picked" : ""}`}>
                {canDecide && tab === "waiting" && a.type === "new" && providerReady && !a.own && !asksTopic(a) && (
                  <label className="rt-adm-item__pick" htmlFor={`rt-adm-p-${a.key}`}>
                    <input id={`rt-adm-p-${a.key}`} type="checkbox" checked={picked.includes(a.key)} onChange={() => toggle(a.key)} />
                    <span className="rt-sr">Select {a.title}</span>
                  </label>
                )}
                <div className="rt-adm-item__body">
                  <div className="rt-adm-item__top">
                    <AdminTag>{copy.types[a.type]}</AdminTag>
                    {tab === "decided" && a.outcome && <AdminStatus kind="decision" status={a.outcome}>{copy.outcomes[a.outcome]}</AdminStatus>}
                    {tab === "waiting" && a.own && <AdminTag>{copy.ownQueue}</AdminTag>}
                    <span className="rt-adm-item__when">{tab === "waiting" ? "Sent" : "Decided"} {formatWhen(at)}</span>
                    {tab === "waiting" && <AdminDue due={at + copy.dueDays * DAY} now={now} />}
                  </div>
                  <h3 className="rt-acc__h3"><Link href={link(`/admin/catalogue/${a.courseId}`)} className="rt-adm-strong">{a.title}</Link></h3>
                  <p className="rt-acc__note">{[a.provider, waysLabel(a), a.parent ? `on the shared page ${a.parent}` : ""].filter(Boolean).join(" · ")}</p>
                  {tab === "waiting" && a.type === "new" && !providerReady && <p className="rt-adm-item__reason">{copy.providerNotActive(a.providerStatus)}</p>}
                  {a.note && <p className="rt-adm-item__reason"><strong>Note to the provider:</strong> {a.note}</p>}
                  {canDecide && tab === "waiting" && asksTopic(a) && !a.own && <p className="rt-acc__note">Choose its topic when you approve it.</p>}
                </div>
                <div className="rt-adm-item__actions">
                  <RowMenu label={`Actions for ${a.title}`} items={[
                    { label: copy.review, href: `/admin/catalogue/${a.courseId}` },
                    { label: a.type === "change" ? "Preview the change" : "Preview", href: `/admin/catalogue/${a.courseId}/preview`, newTab: true },
                    ...(canDecide && tab === "waiting" && a.type === "new" && !a.own
                      ? [...(providerReady ? [{ label: copy.approve, onClick: () => approve(a, "approve") }] : []), { label: copy.requestChanges, onClick: () => open(a, "changes") }]
                      : []),
                    ...(canDecide && tab === "waiting" && a.type === "change" && !a.own
                      ? [{ label: copy.approveChange, onClick: () => approve(a, "approveChange") }, { label: copy.rejectChange, danger: true, onClick: () => open(a, "rejectChange") }]
                      : []),
                  ]} />
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        type === "all" ? <Empty title={copy.empty[tab][0]} text={copy.empty[tab][1]} /> : <Empty kind="none" title="Nothing of this type here" />
      )}

      <Sheet open={Boolean(asking)} onClose={() => setAsking(null)} title={asking ? `${{ rejectChange: copy.rejectChange, approve: copy.approve, approveChange: copy.approveChange }[asking.decision] || copy.requestChanges}: ${asking.item.title}` : ""} closeLabel="Close">
        {asking && approving && (
          <form className="rt-q__form rt-biz__sheetform" onSubmit={send} noValidate ref={formRef}>
            <p className="rt-acc__note">{asking.item.provider} · {copy.types[asking.item.type]}</p>
            <TopicField id="rt-adm-topic" choice={asking.item.topicChoice} value={topic} onChange={(v) => { setTopic(v); setError(""); }} error={error} />
            <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={busy} aria-busy={busy || undefined}>{asking.decision === "approveChange" ? copy.approveChange : copy.approve}</button>
          </form>
        )}
        {asking && !approving && (
          <form className="rt-q__form rt-biz__sheetform" onSubmit={send} noValidate ref={formRef}>
            <p className="rt-acc__note">{asking.item.provider} · {copy.types[asking.item.type]}</p>
            <div className="rt-field">
              <label htmlFor="rt-adm-reason">{copy.reasonLabel}<Req /></label>
              {error && <p className="rt-q__err" id="rt-adm-reason-e"><span className="rt-sr">Error: </span>{error}</p>}
              <TextArea id="rt-adm-reason" rows={5} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? "rt-adm-reason-e" : undefined} />
            </div>
            <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={busy} aria-busy={busy || undefined}>{asking.decision === "rejectChange" ? copy.rejectChange : copy.requestChanges}</button>
          </form>
        )}
      </Sheet>
    </div>
  );
}
