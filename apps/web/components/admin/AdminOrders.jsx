"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Sheet from "@/components/testPrep/runner/Sheet";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { Choice } from "@/components/providerWorkspace/providerParts";
import { ErrorState } from "@/components/states/States";
import { admin as A } from "@/data/admin";
import { useAdminAccess } from "@/lib/adminContext";
import { focusFirstError } from "@/lib/focusFirstError";
import { formatDate, formatPrice } from "@/lib/format";
import { api } from "@/lib/trpc/react";
import { errorsFrom } from "@/lib/useMe";
import { useFromLink } from "@/lib/backLink";
import { ColWidths, Pager, Search, SortTh, TableSkeleton, Tabs, formatWhen, getQuery, usePaging, Empty, HeaderAction, Req, RowMenu, Said } from "./adminParts";
import { describedBy, field } from "./contentParts";
import { DisputeForm, RefundRequestForm, toPence, useMoneyRefresh } from "./moneyParts";
import { CancelForm } from "./AdminOrder";
import { AdminStatus } from "./AdminStatus";
import Clamp from "./Clamp";
import TextArea from "@/components/forms/TextArea";

const copy = A.orders;
const d = copy.detail;
const TABS = Object.keys(copy.tabs);
// the order page's own forms, opened from a row's ⋯ menu
const SHEETS = { refund: [A.refunds.requestTitle, RefundRequestForm], dispute: [A.disputes.openTitle, DisputeForm], cancel: [d.cancelTitle, CancelForm] };

// Orders and bookings (Part B, B4): every real order (API admin.orders.list), newest first, by status with counts, searchable,
// a page at a time. With the "book for a customer" switch an admin books by invoice or payment link (or free, with that
// switch), as staff do for phone sales; the order opens straight away. Each row's ⋯ menu asks for a refund, records a dispute or
// cancels the booking with the order page's own forms, by the same rules as its buttons.
// the ways a date is taught, as the booking form's Date list names them
const WAY = { classroom: "Classroom", "live-online": "Live online" };

export default function AdminOrders() {
  const me = useAdminAccess();
  const link = useFromLink();
  const perms = me?.permissions ?? [];
  const canBook = perms.includes("orders.book");
  const [acting, setActing] = useState(null); // { order, kind }: a row's refund, dispute or cancel form
  const [said, setSaid] = useState("");
  const [tab, setTab] = useState("all");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [channel, setChannel] = useState(""); // "", online or staff
  const [booking, setBooking] = useState(false);
  const paging = usePaging({ key: "booked", dir: -1 });
  // opened from the admin search's "See all", already searching for its words
  useEffect(() => {
    const query = getQuery("q") || "";
    setQ(query);
    setSearch(query);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const pick = (t) => {
    setTab(t);
    paging.restart();
  };
  const list = api.admin.orders.list.useQuery({ q: search || undefined, status: tab === "all" ? undefined : tab, channel: channel || undefined, ...paging.input }, { enabled: paging.ready, placeholderData: (prev) => prev });
  const counts = list.data?.counts;
  const rows = list.data?.orders ?? [];
  const s = paging.sorter;
  const c = copy.columns;
  // the order page's buttons: only on an order that took money and is still open (paid or part refunded: never a pending or failed
  // checkout, QA AR-2), a refund or dispute only while money is left on it, a cancel only while no refund request or dispute is open
  const menu = (o) => {
    const open = ["paid", "part_refunded"].includes(o.status);
    const act = (kind) => () => setActing({ order: o, kind });
    return [
      { label: d.open, href: `/admin/orders/${o.ref}` },
      ...(open && o.left > 0 && o.method !== "free" ? [{ label: d.requestRefund, onClick: act("refund") }] : []),
      ...(open && o.left > 0 && perms.includes("disputes") && ["card", "payment_link", "bnpl"].includes(o.method) ? [{ label: d.openDispute, onClick: act("dispute") }] : []),
      ...(open && !o.openCase && perms.includes("refunds") ? [{ label: d.cancel, onClick: act("cancel"), danger: true }] : []),
    ];
  };
  const [sheetTitle, SheetForm] = acting ? SHEETS[acting.kind] : ["", null];

  // nothing at all yet: the empty state has the button, so the toolbar doesn't repeat it
  const blank = Boolean(list.data) && !rows.length && !search && tab === "all" && !channel;
  return (
    <div className="rt-acc__stack">
      <Said text={said} />
      <div className="rt-adm-toolbar">
        <Tabs tabs={TABS.map((key) => ({ key, label: copy.tabs[key], count: counts?.[key] }))} value={tab} onChange={pick} label="Show orders" />
        <div className="rt-adm-toolbar__end">
          <Search value={q} onChange={(v) => { setQ(v); paging.restart(); }} label={copy.search} />
          <FieldSelect id="rt-adm-ord-channel" label={copy.channel.label} value={channel} onChange={(v) => { setChannel(v); paging.restart(); }} options={[{ value: "", label: copy.channel.all }, { value: "online", label: copy.channel.online }, { value: "staff", label: copy.channel.staff }]} compact />
          {canBook && !blank && <HeaderAction><button type="button" className="button -md -purple-1 text-white" onClick={() => setBooking(true)}>{copy.book}</button></HeaderAction>}
        </div>
      </div>

      {list.error ? (
        <ErrorState onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <TableSkeleton />
      ) : rows.length ? (
        <>
          <div className="rt-acc__card rt-biz__tablecard" aria-busy={list.isFetching}>
            <table className="rt-biz__table rt-adm-table rt-adm-orders">
              <ColWidths widths={["14%", "17%", "19%", "20%", "8%", null, "64px"]} />
              <thead><tr><SortTh label={c.ref} col="booked" sorter={s} numeric /><SortTh label={c.buyer} col="buyer" sorter={s} /><th scope="col">{c.course}</th><th scope="col">{c.provider}</th><SortTh label={c.total} col="total" sorter={s} numeric right /><SortTh label={c.state} col="status" sorter={s} /><th scope="col"><span className="rt-sr">Actions</span></th></tr></thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id}>
                    <td data-label={c.ref}><Link href={link(`/admin/orders/${o.ref}`)} className="rt-adm-strong rt-adm-ref">{o.ref}</Link><small>{formatWhen(Date.parse(o.at))}</small></td>
                    <td data-label={c.buyer} className="rt-adm-wrap"><Clamp text={o.buyer.name} />{o.buyer.company ? <small><Clamp text={o.buyer.company} /></small> : <small className="rt-adm-clip" title={o.buyer.email}>{o.buyer.email}</small>}</td>
                    <td data-label={c.course} className="rt-adm-wrap"><Clamp text={o.course} /><small>{o.startsOn ? `${formatDate(o.startsOn)} · ` : ""}{o.quantity} {o.quantity === 1 ? "place" : "places"}</small></td>
                    <td data-label={c.provider} className="rt-adm-wrap"><Clamp text={o.provider} /><small>{o.paymentRef ? <>{copy.online.split("{ref}")[0]}<span className="rt-adm-ref">{o.paymentRef}</span>{copy.online.split("{ref}")[1]}</> : o.bookedBy ? copy.staff.replace("{name}", o.bookedBy) : copy.channel.staff}</small></td>
                    <td data-label={c.total} className="rt-adm-num-cell"><span className="rt-adm-num-cell">{formatPrice(o.paid)}</span><small>{copy.methods[o.method]}</small></td>
                    <td data-label={c.state}><AdminStatus kind="order" status={o.status}>{copy.statuses[o.status]}</AdminStatus></td>
                    <td className="rt-biz__act"><RowMenu label={`Actions for ${o.ref}`} items={menu(o)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager paging={paging} total={list.data.total} label="orders" />
          </div>
        </>
      ) : search || tab !== "all" || channel ? (
        <Empty kind="none" title={copy.none} action={search || channel ? { label: copy.clear, onClick: () => { setQ(""); setChannel(""); } } : undefined} />
      ) : (
        <Empty title={copy.empty} text={copy.emptyText} action={canBook ? { label: copy.book, onClick: () => setBooking(true) } : undefined} />
      )}

      <Sheet open={Boolean(acting)} onClose={() => setActing(null)} title={sheetTitle} closeLabel="Close">
        {acting && <SheetForm order={acting.order} onDone={(message) => { setActing(null); setSaid(message); }} />}
      </Sheet>
      <Sheet open={booking} onClose={() => setBooking(false)} title={copy.bookSheet.title} closeLabel="Close">
        {booking && <BookForm />}
      </Sheet>
    </div>
  );
}

function BookForm() {
  const me = useAdminAccess();
  const canFree = me?.permissions?.includes("orders.free");
  const options = api.admin.courses.options.useQuery();
  const router = useRouter();
  const refresh = useMoneyRefresh();
  const providers = api.admin.providers.list.useQuery({ tab: "active", limit: 100, sort: "name", dir: "asc" });
  const book = api.admin.orders.book.useMutation();
  const [v, setV] = useState({ buyerName: "", buyerEmail: "", buyerCompany: "", providerId: "", courseId: "", cohortId: "", quantity: "1", unit: "", method: "invoice", received: false, note: "", firstAid: "0" });
  const [errors, setErrors] = useState({});
  const [general, setGeneral] = useState("");
  const ref = useRef(null);
  const b = copy.bookSheet;
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  // the chosen provider's live courses; picking one fills in its lowest price
  const courses = (options.data ?? []).filter((x) => x.kind === "provider" && x.providerId === v.providerId);
  // the chosen course's dates that can take a booking (with the places left; a full one isn't offered); none chosen is a
  // self-paced place or a date to be arranged. The API checks the date again when booking.
  const dates = api.admin.orders.bookingDates.useQuery({ courseId: Number(v.courseId) }, { enabled: Boolean(v.courseId) });
  const openDates = (dates.data ?? []).filter((d) => d.placesLeft > 0);
  const dateLabel = (d) => [formatDate(d.startsOn) + (d.endsOn !== d.startsOn ? ` to ${formatDate(d.endsOn)}` : ""), WAY[d.method] || d.method, d.place, `${d.placesLeft} ${d.placesLeft === 1 ? "place" : "places"} left`].filter(Boolean).join(" · ");
  const dateHint = !v.courseId ? null : dates.isLoading ? b.datesLoading : openDates.length ? b.dateHint : b.noDates;
  const pickCourse = (id) => {
    const course = courses.find((x) => String(x.id) === id);
    setV((x) => ({ ...x, courseId: id, cohortId: x.courseId === id ? x.cohortId : "", unit: x.method === "free" ? "0" : course?.fromPence != null ? (course.fromPence / 100).toFixed(2) : x.unit }));
  };
  const free = v.method === "free";
  const qty = /^\d+$/.test(v.quantity) ? Number(v.quantity) : 0;
  // the chosen date's places left: said under Places, and more than that is refused here before Book, as soon as it is typed
  // (QA: an admin learnt it only from the server's refusal); none chosen (self-paced, a date to be arranged) has no limit here
  const chosen = openDates.find((d) => d.id === v.cohortId) ?? null;
  const placesHint = chosen ? b.placesLeft(chosen.placesLeft) : null;
  const overPlaces = chosen && qty > chosen.placesLeft ? b.tooMany(chosen.placesLeft) : "";
  const quantityError = errors.quantity || overPlaces;
  const unit = free ? 0 : toPence(v.unit);
  const input = (k, props = {}) => <input id={`rt-bk-${k}`} value={v[k]} onChange={set(k)} aria-invalid={errors[k] ? true : undefined} aria-describedby={describedBy(`rt-bk-${k}`, props.hint, errors[k])} {...props} hint={undefined} />;

  // first aid (decided 14 Dec 2026): an SIA course's classroom date whose course has a first aid price asks how many places need it,
  // each charged that price on top (not on a free booking)
  const aidPrice = chosen?.firstAidPence != null && !free ? chosen.firstAidPence : null;
  const aidNeed = /^\d+$/.test(v.firstAid) ? Number(v.firstAid) : 0;
  const aidTotal = aidPrice != null ? aidNeed * aidPrice : 0;
  const submit = async (e) => {
    e.preventDefault();
    setGeneral("");
    const found = {};
    if (v.buyerName.trim().length < 2) found.buyerName = "Enter the customer’s name.";
    if (!/^\S+@\S+\.\S+$/.test(v.buyerEmail.trim())) found.buyerEmail = "Enter a valid email address.";
    if (!v.providerId) found.providerId = "Choose a training provider.";
    if (!v.courseId) found.courseId = "Choose a course.";
    if (!qty || qty > 500) found.quantity = "Enter a whole number from 1 to 500.";
    else if (overPlaces) found.quantity = overPlaces;
    if (!free && !unit) found.unitPence = "Enter the price a place, like 96.50.";
    if (v.method === "invoice" && !v.received) found.received = "Book it once the customer has paid, and tick that they have.";
    if (aidPrice != null && (!/^\d+$/.test(v.firstAid) || aidNeed > qty)) found.firstAidNeed = `Enter how many of the ${qty || ""} places need first aid, from 0${qty ? ` to ${qty}` : ""}.`;
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(ref.current);
    const course = courses.find((x) => String(x.id) === v.courseId);
    try {
      const r = await book.mutateAsync({ buyerName: v.buyerName.trim(), buyerEmail: v.buyerEmail.trim(), buyerCompany: v.buyerCompany.trim() || undefined, providerId: v.providerId, courseId: course.id, cohortId: v.cohortId || null, quantity: qty, unitPence: unit, ...(aidPrice != null ? { firstAidNeed: aidNeed } : {}), method: v.method, received: v.method === "invoice" ? v.received : undefined, note: v.note.trim() || undefined });
      await refresh();
      router.push(`/admin/orders/${r.ref}`);
    } catch (err) {
      const { fields, general: g } = errorsFrom(err);
      setErrors(fields);
      setGeneral(g);
      if (Object.keys(fields).length) focusFirstError(ref.current);
    }
  };

  return (
    <form className="rt-q__form rt-biz__sheetform rt-adm-couponform" onSubmit={submit} noValidate ref={ref}>
      <p className="rt-acc__note">{b.intro}</p>
      {field("rt-bk-buyerName", <>{b.buyerName}<Req /></>, null, errors.buyerName, input("buyerName", { type: "text", autoComplete: "off" }))}
      {field("rt-bk-buyerEmail", <>{b.buyerEmail}<Req /></>, b.buyerEmailHint, errors.buyerEmail, input("buyerEmail", { type: "email", autoComplete: "off", hint: b.buyerEmailHint }))}
      {field("rt-bk-buyerCompany", b.buyerCompany, null, errors.buyerCompany, input("buyerCompany", { type: "text" }))}
      {field("rt-bk-providerId", <>{b.provider}<Req /></>, b.providerHint, errors.providerId, (
        <FieldSelect id="rt-bk-providerId" label={b.provider} value={v.providerId} onChange={(id) => setV((x) => ({ ...x, providerId: id, courseId: x.providerId === id ? x.courseId : "", cohortId: x.providerId === id ? x.cohortId : "" }))} options={(providers.data?.providers ?? []).map((p) => ({ value: p.id, label: p.name }))} invalid={Boolean(errors.providerId)} describedBy={describedBy("rt-bk-providerId", b.providerHint, errors.providerId)} />
      ))}
      {field("rt-bk-courseId", <>{b.course}<Req /></>, v.providerId ? (courses.length ? null : b.noCourses) : b.courseFirst, errors.courseId, (
        <FieldSelect id="rt-bk-courseId" label={b.course} value={v.courseId} onChange={pickCourse} options={courses.map((x) => ({ value: String(x.id), label: x.title }))} disabled={!courses.length} invalid={Boolean(errors.courseId)} describedBy={describedBy("rt-bk-courseId", v.providerId ? (courses.length ? null : b.noCourses) : b.courseFirst, errors.courseId)} />
      ))}
      {field("rt-bk-cohortId", b.startsOn, dateHint, errors.cohortId, (
        <FieldSelect id="rt-bk-cohortId" label={b.startsOn} value={v.cohortId} onChange={(id) => { setV((x) => ({ ...x, cohortId: id })); setErrors((x) => ({ ...x, quantity: undefined })); }} placeholder={b.noDate}
          options={[{ value: "", label: b.noDate }, ...openDates.map((d) => ({ value: d.id, label: dateLabel(d) }))]} disabled={!v.courseId || !openDates.length}
          invalid={Boolean(errors.cohortId)} describedBy={describedBy("rt-bk-cohortId", dateHint, errors.cohortId)} />
      ))}
      <Choice name="rt-bk-method" legend={b.method} value={v.method} onChange={(m) => setV((x) => ({ ...x, method: m, unit: m === "free" ? "0" : x.unit === "0" ? "" : x.unit }))} options={["invoice", ...(canFree ? ["free"] : [])].map((m) => ({ value: m, label: b.methods[m] }))} />
      {v.method === "invoice" && (
        <div className="rt-field">
          {errors.received && <p className="rt-q__err" id="rt-bk-received-e"><span className="rt-sr">Error: </span>{errors.received}</p>}
          <label className="rt-bk__check" htmlFor="rt-bk-received">
            <input id="rt-bk-received" type="checkbox" checked={v.received} onChange={(e) => { setV((x) => ({ ...x, received: e.target.checked })); setErrors((x) => ({ ...x, received: undefined })); }} aria-invalid={errors.received ? true : undefined} aria-describedby={`rt-bk-received-hint${errors.received ? " rt-bk-received-e" : ""}`} />
            <span>{b.received}<Req /></span>
          </label>
          <small className="rt-field__hint" id="rt-bk-received-hint">{b.receivedHint}</small>
        </div>
      )}
      <div className="rt-adm-couponform__two">
        {field("rt-bk-quantity", <>{b.quantity}<Req /></>, placesHint, quantityError, <input id="rt-bk-quantity" type="text" inputMode="numeric" className="rt-adm-num" value={v.quantity} onChange={(e) => { set("quantity")(e); setErrors((x) => ({ ...x, quantity: undefined })); }} aria-invalid={quantityError ? true : undefined} aria-describedby={describedBy("rt-bk-quantity", placesHint, quantityError)} />)}
        {field("rt-bk-unit", <>{b.unit}{!free && <Req />}</>, null, errors.unitPence, <input id="rt-bk-unit" type="text" inputMode="decimal" className="rt-adm-num" value={free ? "0.00" : v.unit} readOnly={free} onChange={set("unit")} aria-invalid={errors.unitPence ? true : undefined} aria-describedby={describedBy("rt-bk-unit", null, errors.unitPence)} />)}
      </div>
      {aidPrice != null && field("rt-bk-firstaid", "Places that need first aid", `Emergency First Aid at Work at the provider’s price, ${formatPrice(aidPrice / 100)} each. The provider arranges each date with the learner.`, errors.firstAidNeed,
        <input id="rt-bk-firstaid" type="text" inputMode="numeric" className="rt-adm-num" value={v.firstAid} onChange={set("firstAid")} aria-invalid={errors.firstAidNeed ? true : undefined} aria-describedby={describedBy("rt-bk-firstaid", "x", errors.firstAidNeed)} />)}
      <p className="rt-adm-book__total"><span>{b.total}</span> <strong>{qty && (unit || free) ? formatPrice(((unit || 0) * qty + aidTotal) / 100) : "–"}</strong></p>
      {field("rt-bk-note", b.note, null, errors.note, <TextArea id="rt-bk-note" rows={2} maxLength={500} value={v.note} onChange={set("note")} />)}
      {general && <p className="rt-q__err rt-acc__formerr" role="alert">{general}</p>}
      <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={book.isPending}>{b.submit}</button>
    </form>
  );
}
