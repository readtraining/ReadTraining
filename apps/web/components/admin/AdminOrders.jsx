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
import { DisputeForm, RefundRequestForm, orderWords, toPence, useMoneyRefresh } from "./moneyParts";
import { CancelForm } from "./AdminOrder";
import { AdminStatus } from "./AdminStatus";
import TextArea from "@/components/forms/TextArea";
import { formReady } from "@/lib/forms";
import BookLearners, { BLANK_LEARNER, learnerErrors, sizedLearners } from "./BookLearners";

const copy = A.orders;
const d = copy.detail;
// the checkout's own postcode rule (lib/checkout.js validPostcode), for the optional billing postcode
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;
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
  const [channel, setChannel] = useState(""); // "", online, staff or provider (only those with orders are offered)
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
    // took money and is still open: the API's own rule (lib/money.mts PAID), never a copy here
    const open = o.tookMoney;
    const act = (kind) => () => setActing({ order: o, kind });
    return [
      { label: d.open, href: `/admin/orders/${o.ref}` },
      ...(open && o.left > 0 && o.method !== "free" && !o.choosing ? [{ label: d.requestRefund, onClick: act("refund") }] : []),
      ...(open && o.disputable > 0 && perms.includes("disputes") && ["card", "payment_link", "bnpl"].includes(o.method) ? [{ label: d.openDispute, onClick: act("dispute") }] : []),
      ...(open && !o.openCase && !o.choosing && perms.includes("refunds") ? [{ label: d.cancel, onClick: act("cancel"), danger: true }] : []),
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
          <FieldSelect id="rt-adm-ord-channel" label={copy.channel.label} value={channel} onChange={(v) => { setChannel(v); paging.restart(); }} options={[{ value: "", label: copy.channel.all }, ...["online", "staff", "provider"].filter((c) => c === channel || list.data?.channels?.includes(c)).map((c) => ({ value: c, label: copy.channel[c] }))]} compact />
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
                    <td data-label={c.buyer} className="rt-adm-wrap"><span className="rt-adm-clamp">{o.buyer.name}</span>{o.buyer.company ? <small><span className="rt-adm-clamp">{o.buyer.company}</span></small> : <small className="rt-adm-clip">{o.buyer.email}</small>}</td>
                    <td data-label={c.course} className="rt-adm-wrap"><span className="rt-adm-clamp">{o.course}</span><small>{o.startsOn ? `${formatDate(o.startsOn)} · ` : ""}{o.quantity} {o.quantity === 1 ? "place" : "places"}</small></td>
                    <td data-label={c.provider} className="rt-adm-wrap"><span className="rt-adm-clamp">{o.provider}</span><small>{o.channel === "online" ? <>{copy.online.split("{ref}")[0]}<span className="rt-adm-ref">{o.paymentRef}</span>{copy.online.split("{ref}")[1]}</> : o.channel === "staff" ? (o.bookedBy ? copy.staff.replace("{name}", o.bookedBy) : copy.channel.staff) : o.bookedBy ? copy.providerBooked.replace("{name}", o.bookedBy) : copy.providerFormer}</small></td>
                    <td data-label={c.total} className="rt-adm-num-cell"><span className="rt-adm-num-cell">{formatPrice(o.paid)}</span><small>{copy.methods[o.method]}</small></td>
                    <td data-label={c.state}><AdminStatus kind="order" status={o.status}>{orderWords(o)}</AdminStatus></td>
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
  // a payment link (M5-38, M5-39): the same server step as a provider's New order, at the course's own price (Q2); with online booking
  const sendLink = api.admin.orders.sendLink.useMutation();
  const linksOn = formReady("payLink");
  const [v, setV] = useState({ buyerName: "", buyerEmail: "", buyerCompany: "", buyerPhone: "", billingLine1: "", billingCity: "", billingPostcode: "", providerId: "", courseId: "", cohortId: "", package: "", quantity: "1", unit: "", method: "invoice", received: false, note: "" });
  // one key per opening of the form (architecture review G5): Book pressed twice, or again after a timeout, makes one booking
  const [key] = useState(() => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`));
  const [learners, setLearners] = useState([{ ...BLANK_LEARNER }]);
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
  // with no date: the course's self-paced option (its price and packages), or else a date to be arranged
  const selfPaced = api.admin.orders.bookingSelfPaced.useQuery({ courseId: Number(v.courseId) }, { enabled: Boolean(v.courseId) });
  // the price a place starts from (15 Dec 2026): the chosen date's own price (on a plan, its cheapest package, the course page's "From"),
  // or the course's lowest price with no date chosen; staff may change it to a price agreed with the customer
  const priceOf = (pence, fallback) => (pence != null ? (pence / 100).toFixed(2) : fallback);
  const pickCourse = (id) => {
    const course = courses.find((x) => String(x.id) === id);
    setV((x) => (x.courseId === id ? x : { ...x, courseId: id, cohortId: "", package: "", unit: priceOf(course?.fromPence, x.unit) }));
  };
  const pickDate = (id) => {
    const date = openDates.find((d) => d.id === id);
    const course = courses.find((x) => String(x.id) === v.courseId);
    setV((x) => ({ ...x, cohortId: id, package: "", unit: priceOf(date ? date.pricePence : selfPaced.data?.pricePence ?? course?.fromPence, x.unit) }));
    setErrors((x) => ({ ...x, quantity: undefined, unitPence: undefined, package: undefined }));
  };
  const free = v.method === "free";
  const isLink = v.method === "payment_link";
  // a link's learners may be left for the customer to fill in on the pay page (decision H), unless they answer the first aid question
  const [later, setLater] = useState(false);
  const qty = /^\d+$/.test(v.quantity) ? Number(v.quantity) : 0;
  // the chosen date's places left: said under Places, and more than that is refused here before Book, as soon as it is typed
  // (QA: an admin learnt it only from the server's refusal); none chosen (self-paced, a date to be arranged) has no limit here
  const chosen = openDates.find((d) => d.id === v.cohortId) ?? null;
  // a date or self-paced course sold in packages (decided 15 Dec 2026): the package is chosen, its price fills in (staff may change
  // it), and one that includes first aid isn't asked about it, as at the checkout
  const packages = chosen ? chosen.packages : !v.cohortId && selfPaced.data?.selfPaced ? selfPaced.data.packages : null;
  const pack = packages?.find((p) => p.name === v.package) ?? null;
  const pickPackage = (name) => {
    const p = packages?.find((x) => x.name === name);
    setV((x) => ({ ...x, package: name, unit: p ? (p.pricePence / 100).toFixed(2) : x.unit }));
    setErrors((x) => ({ ...x, package: undefined, unitPence: undefined }));
  };
  const placesHint = chosen ? b.placesLeft(chosen.placesLeft) : null;
  const overPlaces = chosen && qty > chosen.placesLeft ? b.tooMany(chosen.placesLeft) : "";
  const quantityError = errors.quantity || overPlaces;
  const unit = free ? 0 : toPence(v.unit);
  // a link's price is the server's (the course's own, and first aid for those who need it): never typed. Asked once the date (or the
  // self-paced option), package and places are chosen
  const linkLine = isLink && v.courseId && qty >= 1 && (v.cohortId || selfPaced.data?.selfPaced) && (!packages?.length || pack)
    ? { ...(v.cohortId ? { cohortId: v.cohortId } : { courseId: Number(v.courseId) }), ...(pack ? { package: pack.name } : {}), quantity: qty }
    : null;
  const input = (k, props = {}) => <input id={`rt-bk-${k}`} value={v[k]} onChange={set(k)} aria-invalid={errors[k] ? true : undefined} aria-describedby={describedBy(`rt-bk-${k}`, props.hint, errors[k])} {...props} hint={undefined} />;

  // first aid (decided 14–15 Dec 2026): an SIA course's classroom date asks each learner's answer; those who need it are charged the
  // provider's first aid price on top, unless the provider doesn't sell it or the booking is free (then they take it themselves)
  // no date picked and no self-paced option: a date to be arranged, which on an SIA classroom course asks too (decided 15 Dec 2026)
  const arranged = !v.cohortId && selfPaced.data && !selfPaced.data.selfPaced ? selfPaced.data.arranged : null;
  const aidSource = chosen ?? arranged;
  const asksAid = Boolean(aidSource?.firstAid) && !pack?.firstAid;
  const aidPrice = asksAid && aidSource.firstAidPence != null && !free ? aidSource.firstAidPence : null;
  const aidNeed = aidPrice != null ? learners.filter((l) => l.firstAid === "need").length : 0;
  const aidTotal = aidNeed * (aidPrice ?? 0);
  const linkQuote = api.admin.orders.linkQuote.useQuery({ lines: linkLine ? [{ ...linkLine, ...(asksAid ? { firstAidNeed: learners.filter((l) => l.firstAid === "need").length } : {}) }] : [] }, { enabled: Boolean(linkLine), placeholderData: (prev) => prev, retry: false });
  const lq = linkLine ? linkQuote.data : null;
  const leaveLearners = isLink && later && !asksAid;
  const aidNote = aidSource?.firstAid && pack?.firstAid ? b.firstAidInPackage : !asksAid ? null : free ? b.firstAidFree : aidSource.firstAidPence == null ? b.firstAidNotSold : b.firstAidBought(formatPrice(aidSource.firstAidPence / 100));
  // the learner blocks follow the places typed (1 to 500): new ones empty, the last ones dropped
  const setQuantity = (e) => {
    const raw = e.target.value;
    setV((x) => ({ ...x, quantity: raw }));
    setErrors((x) => ({ ...x, quantity: undefined }));
    if (/^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 500) setLearners((list) => sizedLearners(list, Number(raw)));
  };
  const clearError = (k) => setErrors((x) => (x[k] || x.learners ? { ...x, [k]: undefined, learners: undefined } : x));
  const submit = async (e) => {
    e.preventDefault();
    setGeneral("");
    const found = {};
    if (v.buyerName.trim().length < 2) found.buyerName = "Enter the customer’s name.";
    if (!/^\S+@\S+\.\S+$/.test(v.buyerEmail.trim())) found.buyerEmail = "Enter a valid email address.";
    if (!v.providerId) found.providerId = "Choose a training provider.";
    if (!v.courseId) found.courseId = "Choose a course.";
    if (v.buyerPhone.trim() && v.buyerPhone.replace(/\D/g, "").length < 10) found.buyerPhone = b.errPhone;
    if (v.billingPostcode.trim() && !POSTCODE.test(v.billingPostcode.trim())) found.billingPostcode = b.errPostcode;
    if (packages?.length && !pack) found.package = b.choosePackage;
    if (!qty || qty > 500) found.quantity = "Enter a whole number from 1 to 500.";
    else if (overPlaces) found.quantity = overPlaces;
    if (!free && !isLink && !unit) found.unitPence = "Enter the price a place, like 96.50.";
    if (v.method === "invoice" && !v.received) found.received = "Book it once the customer has paid, and tick that they have.";
    if (isLink) {
      if (v.courseId && !v.cohortId && !selfPaced.data?.selfPaced) found.cohortId = b.linkNeedsDate;
      if (v.buyerName.trim().split(/\s+/).length < 2) found.buyerName = b.linkFullName;
      if (v.buyerPhone.replace(/\D/g, "").length < 10) found.buyerPhone = b.linkPhone;
    }
    if (!leaveLearners) Object.assign(found, learnerErrors(learners, asksAid));
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(ref.current);
    const course = courses.find((x) => String(x.id) === v.courseId);
    if (isLink) {
      if (!lq?.ready) return setGeneral(lq ? lq.lines[0]?.problem ?? b.linkCant : b.linkPricing);
      const [first, ...rest] = v.buyerName.trim().split(/\s+/);
      try {
        const r = await sendLink.mutateAsync({
          key,
          buyer: { firstName: first, lastName: rest.join(" "), email: v.buyerEmail.trim().toLowerCase(), phone: v.buyerPhone.trim(), ...Object.fromEntries([["company", v.buyerCompany], ["street", v.billingLine1], ["city", v.billingCity], ["postcode", v.billingPostcode]].flatMap(([k, x]) => (x.trim() ? [[k, x.trim()]] : []))) },
          lines: [{ ...linkLine, ...(asksAid ? { firstAidNeed: learners.filter((l) => l.firstAid === "need").length } : {}) }],
          learners: leaveLearners ? [] : learners.map((l) => ({ line: 0, firstName: l.firstName.trim(), lastName: l.lastName.trim(), email: l.email.trim().toLowerCase(), ...(l.phone.trim() ? { phone: l.phone.trim() } : {}), ...(asksAid ? { firstAid: l.firstAid } : {}) })),
          sendReceipt: true,
          sendJoining: true,
          seenTotalPence: lq.totalPence,
          ...(v.note.trim() ? { note: v.note.trim() } : {}),
        });
        await refresh();
        router.push(`/admin/orders/${r.orders[0]}`);
      } catch (err) {
        const { fields, general: g } = errorsFrom(err);
        setErrors(fields);
        setGeneral(g);
        if (err?.data?.code === "CONFLICT") linkQuote.refetch();
      }
      return;
    }
    try {
      const r = await book.mutateAsync({ buyerName: v.buyerName.trim(), buyerEmail: v.buyerEmail.trim(), buyerCompany: v.buyerCompany.trim() || undefined, providerId: v.providerId, courseId: course.id, cohortId: v.cohortId || null, quantity: qty, unitPence: unit, method: v.method, key,
        ...(pack ? { package: pack.name } : {}),
        ...Object.fromEntries(["buyerPhone", "billingLine1", "billingCity", "billingPostcode"].flatMap((k) => (v[k].trim() ? [[k, v[k].trim()]] : []))),
        learners: learners.map((l) => ({ firstName: l.firstName.trim(), lastName: l.lastName.trim(), email: l.email.trim(), ...(l.phone.trim() ? { phone: l.phone.trim() } : {}), ...(asksAid ? { firstAid: l.firstAid } : {}) })), received: v.method === "invoice" ? v.received : undefined, note: v.note.trim() || undefined });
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
      {/* optional (decided 15 Dec 2026): saved where the online checkout keeps them, and printed on the receipt when given */}
      {field("rt-bk-buyerPhone", b.buyerPhone, null, errors.buyerPhone, input("buyerPhone", { type: "tel", autoComplete: "off" }))}
      {field("rt-bk-billingLine1", b.billingLine1, null, errors.billingLine1, input("billingLine1", { type: "text", autoComplete: "off" }))}
      <div className="rt-adm-couponform__two">
        {field("rt-bk-billingCity", b.billingCity, null, errors.billingCity, input("billingCity", { type: "text", autoComplete: "off" }))}
        {field("rt-bk-billingPostcode", b.billingPostcode, null, errors.billingPostcode, input("billingPostcode", { type: "text", autoComplete: "off" }))}
      </div>
      {field("rt-bk-providerId", <>{b.provider}<Req /></>, b.providerHint, errors.providerId, (
        <FieldSelect id="rt-bk-providerId" label={b.provider} value={v.providerId} onChange={(id) => setV((x) => ({ ...x, providerId: id, courseId: x.providerId === id ? x.courseId : "", cohortId: x.providerId === id ? x.cohortId : "" }))} options={(providers.data?.providers ?? []).map((p) => ({ value: p.id, label: p.name }))} invalid={Boolean(errors.providerId)} describedBy={describedBy("rt-bk-providerId", b.providerHint, errors.providerId)} />
      ))}
      {field("rt-bk-courseId", <>{b.course}<Req /></>, v.providerId ? (courses.length ? null : b.noCourses) : b.courseFirst, errors.courseId, (
        <FieldSelect id="rt-bk-courseId" label={b.course} value={v.courseId} onChange={pickCourse} options={courses.map((x) => ({ value: String(x.id), label: x.title }))} disabled={!courses.length} invalid={Boolean(errors.courseId)} describedBy={describedBy("rt-bk-courseId", v.providerId ? (courses.length ? null : b.noCourses) : b.courseFirst, errors.courseId)} />
      ))}
      {field("rt-bk-cohortId", b.startsOn, dateHint, errors.cohortId, (
        <FieldSelect id="rt-bk-cohortId" label={b.startsOn} value={v.cohortId} onChange={pickDate} placeholder={b.noDate}
          options={[{ value: "", label: b.noDate }, ...openDates.map((d) => ({ value: d.id, label: dateLabel(d) }))]} disabled={!v.courseId || !openDates.length}
          invalid={Boolean(errors.cohortId)} describedBy={describedBy("rt-bk-cohortId", dateHint, errors.cohortId)} />
      ))}
      {packages?.length > 0 && (
        <Choice name="rt-bk-package" legend={<>{b.package}<Req /></>} hint={b.packageHint} value={v.package} onChange={pickPackage} error={errors.package}
          options={packages.map((p) => ({ value: p.name, label: <>{p.name} · {formatPrice(p.pricePence / 100)}{p.includes.length > 0 && <small className="rt-adm-book__inc">{b.packageIncludes(p.includes.join(", "))}</small>}</> }))} />
      )}
      <Choice name="rt-bk-method" legend={b.method} value={v.method} onChange={(m) => setV((x) => ({ ...x, method: m }))} options={["invoice", ...(linksOn ? ["payment_link"] : []), ...(canFree ? ["free"] : [])].map((m) => ({ value: m, label: b.methods[m] }))} />
      {isLink && <p className="rt-acc__note">{b.linkHint}</p>}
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
      {/* a free booking has no price to show: the box goes, and the total says Free */}
      <div className="rt-adm-couponform__two">
        {/* the places left go under the box (15 Dec 2026), so Places and Price start on one line whatever the hint says */}
        {field("rt-bk-quantity", <>{b.quantity}<Req /></>, null, quantityError, <>
          <input id="rt-bk-quantity" type="text" inputMode="numeric" className="rt-adm-num" value={v.quantity} onChange={setQuantity} aria-invalid={quantityError ? true : undefined} aria-describedby={describedBy("rt-bk-quantity", placesHint, quantityError)} />
          {placesHint && <small className="rt-field__hint" id="rt-bk-quantity-hint">{placesHint}</small>}
        </>)}
        {!free && !isLink && field("rt-bk-unit", <>{b.unit}<Req /></>, null, errors.unitPence, <input id="rt-bk-unit" type="text" inputMode="decimal" className="rt-adm-num" value={v.unit} onChange={set("unit")} aria-invalid={errors.unitPence ? true : undefined} aria-describedby={describedBy("rt-bk-unit", null, errors.unitPence)} />)}
      </div>
      {isLink && !asksAid && (
        <label className="rt-bk__check" htmlFor="rt-bk-later">
          <input id="rt-bk-later" type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} />
          <span>{b.linkLater}</span>
        </label>
      )}
      {leaveLearners ? <p className="rt-acc__note">{b.linkLaterNote}</p> : <BookLearners learners={learners} onChange={setLearners} errors={errors} clearError={clearError} buyer={{ name: v.buyerName, email: v.buyerEmail }} firstAid={aidNote} />}
      {aidNeed > 0 && <p className="rt-adm-book__aid">{b.firstAidLine(aidNeed, formatPrice(aidPrice / 100))} <span>{formatPrice(aidTotal / 100)}</span></p>}
      <p className="rt-adm-book__total"><span>{b.total}</span> <strong>{free ? b.free : isLink ? (lq?.ready ? formatPrice(lq.totalPence / 100) : "–") : qty && unit ? formatPrice((unit * qty + aidTotal) / 100) : "–"}</strong></p>
      {isLink && lq && !lq.ready && lq.lines[0]?.problem && <p className="rt-q__err" role="status">{lq.lines[0].problem}</p>}
      {isLink && lq?.ready && lq.deadline && <p className="rt-acc__note">{(lq.quick ? b.linkQuick : b.linkLasts).replace("{date}", new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(lq.deadline)).replace(" at ", ", "))}</p>}
      {field("rt-bk-note", b.note, null, errors.note, <TextArea id="rt-bk-note" rows={2} maxLength={500} value={v.note} onChange={set("note")} />)}
      {general && <p className="rt-q__err rt-acc__formerr" role="alert">{general}</p>}
      <button type="submit" className="button -md -purple-1 text-white rt-btn-block" disabled={book.isPending || sendLink.isPending}>{isLink ? b.submitLink : b.submit}</button>
    </form>
  );
}
