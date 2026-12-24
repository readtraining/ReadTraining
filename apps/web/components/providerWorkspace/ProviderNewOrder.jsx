"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { pw } from "@/data/providerWorkspace";
import { api } from "@/lib/trpc/react";
import { useProviderAccess } from "@/lib/providerAccess";
import { formatPrice } from "@/lib/format";
import { formReady } from "@/lib/forms";
import { focusFirstError } from "@/lib/focusFirstError";
import { leaveWithoutAsking, useUnsavedChanges } from "@/lib/unsavedChanges";
import { methodName } from "@/lib/taxonomy";
import { blankLine, emptyCustomer, fillPeople, isBlank, lineInput, orderInput, orderProblems, parseLearners, placesOf, sizedPeople, unnamed } from "@/lib/newOrder";
import { Choice, Loading, Toggle, getQuery, shortDay } from "./providerParts";
import { ErrorState } from "@/components/states/States";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";
import { Req } from "./settingsForm";

const copy = pw.newOrder;
const money = (pence) => formatPrice((pence ?? 0) / 100);
const when = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(" at ", ", ");
const CUSTOMER_FIELDS = [
  { key: "first", label: "First name", auto: "off", required: true },
  { key: "last", label: "Last name", auto: "off", required: true },
  { key: "email", label: "Email", type: "email", auto: "off", required: true, hint: "Their receipt, and the payment link, go here." },
  { key: "phone", label: "Phone", type: "tel", auto: "off", required: true, hint: "For example 07700 900 982" },
  { key: "company", label: "Company", auto: "off" },
  { key: "street", label: "Address line", auto: "off", wide: true },
  { key: "city", label: "Town or city", auto: "off" },
  { key: "postcode", label: "Postcode", auto: "off" },
];

// one text field in the design system's shape: label (with a red * when `required`), hint, the error above the input. `labelClass`:
// a learner row's label, read by screen readers only where the rows' column names show it once (rt-pws-ord__plabel)
function Field({ id, label, hint, error, wide = false, required = false, labelClass, ...input }) {
  return (
    <div className={`rt-field${wide ? " rt-pws-ord__wide" : ""}`}>
      <label htmlFor={id} className={labelClass}>{label}{required && <Req />}</label>
      {hint && <p className="rt-acc__note" id={`${id}-h`}>{hint}</p>}
      {error && <p className="rt-q__err" id={`${id}-e`}><span className="rt-sr">Error: </span>{error}</p>}
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={[hint && `${id}-h`, error && `${id}-e`].filter(Boolean).join(" ") || undefined} {...input} />
    </div>
  );
}
function Select({ id, label, error, hint, value, onChange, options, placeholder, required = false, disabled = false }) {
  return (
    <div className="rt-field">
      <label htmlFor={id}>{label}{required && <Req />}</label>
      {hint && <p className="rt-acc__note" id={`${id}-h`}>{hint}</p>}
      {error && <p className="rt-q__err" id={`${id}-e`}><span className="rt-sr">Error: </span>{error}</p>}
      <FieldSelect id={id} label={label} placeholder={placeholder} value={value} onChange={onChange} options={options} invalid={Boolean(error)} disabled={disabled} describedBy={[hint && `${id}-h`, error && `${id}-e`].filter(Boolean).join(" ") || undefined} />
    </div>
  );
}

// Review: one learner as one line; more as a table (a phone column only when someone has one, first aid only where it is asked), the first 5
// and "Show all N learners" for the rest; on phones each learner is two lines
const SHOWN = 5;
function ReviewLearners({ id, people, firstAid, all, onToggle }) {
  const list = all ? people : people.slice(0, SHOWN);
  const phones = people.some((p) => p.phone.trim());
  if (people.length === 1) {
    const [p] = people;
    return (
      <dl className="rt-adm-dl rt-pws-ord__review-people">
        <div><dt>{copy.reviewLearners(1)}</dt><dd>{[`${p.first} ${p.last}`.trim(), p.email.trim(), p.phone.trim(), firstAid && p.firstAid ? copy.firstAidShort[p.firstAid] : ""].filter(Boolean).join(" · ")}</dd></div>
      </dl>
    );
  }
  return (
    <div className="rt-pws-ord__review-people">
      <h3 className="rt-pws-ord__ph">{copy.reviewLearners(people.length)}</h3>
      <table className="rt-pws-ord__ptable">
        <thead>
          <tr>
            <th scope="col"><span className="rt-sr">Number</span></th>
            <th scope="col">Name</th>
            <th scope="col">Email</th>
            {phones && <th scope="col">Phone</th>}
            {firstAid && <th scope="col">First aid</th>}
          </tr>
        </thead>
        <tbody id={id}>
          {list.map((p, j) => (
            <tr key={p.key}>
              <td className="-n">{j + 1}</td>
              <td className="-name">{`${p.first} ${p.last}`.trim()}</td>
              <td>{p.email.trim()}</td>
              {phones && <td>{p.phone.trim() || <span aria-label="No phone">–</span>}</td>}
              {firstAid && <td>{p.firstAid ? copy.firstAidShort[p.firstAid] : ""}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {people.length > SHOWN && (
        <button type="button" className="button -sm -outline-purple-1 text-purple-1" aria-expanded={all} aria-controls={id} onClick={onToggle}>{all ? copy.showFewer : copy.showAll(people.length)}</button>
      )}
    </div>
  );
}

// the message over the page's buttons, in the shared alert (ONE ALERT): what stops the order (can't be booked, no price, not placed)
function GeneralNotice({ text }) {
  return <p className="rt-acc__notice -critical" role="alert">{text}</p>;
}

const dateLabel = (d) => [`${shortDay(d.startsOn)}${d.endsOn !== d.startsOn ? ` to ${shortDay(d.endsOn)}` : ""}${d.started ? " (started)" : ""}`, methodName(d.method), d.place, `${d.placesLeft} ${d.placesLeft === 1 ? "place" : "places"} left`].filter(Boolean).join(" · ");

// The provider's New order (M5-39): an order taken by phone, through the shared server step (API provider.orders.*, M5-36 to M5-38).
// One page: 1 the customer; 2 each course with its dates (or self-paced), package, places and learners ("Copy from customer", the SIA
// first aid answer where asked, or on a payment link "the customer fills these in"); 3 how it is paid (a payment link for the card,
// or a free place for the owner and admins) and the two emails. Beside it the server's price (brief check B2: what the customer pays,
// and for the roles that see money what comes off the provider's share and what it receives). Review shows it all once more, then
// Place. Card details are never typed here: the customer types them into Stripe's fields on our pay page.
export default function ProviderNewOrder() {
  const access = useProviderAccess();
  const router = useRouter();
  const formRef = useRef(null);
  const reviewRef = useRef(null);
  const options = api.provider.orders.options.useQuery({ organisationId: access.organisationId }, { enabled: Boolean(access.organisationId) });
  const create = api.provider.orders.create.useMutation();
  const linksOn = formReady("payLink");
  const [key] = useState(() => globalThis.crypto.randomUUID()); // one per opening of the form: Place twice is one order
  const [step, setStep] = useState("edit");
  const [customer, setCustomer] = useState(emptyCustomer);
  const [lines, setLines] = useState(() => [blankLine()]);
  const [method, setMethod] = useState(linksOn ? "payment_link" : "free");
  const [sendReceipt, setReceipt] = useState(true);
  const [sendJoining, setJoining] = useState(true);
  const [errors, setErrors] = useState({});
  const [general, setGeneral] = useState(null); // the message by the buttons: { text }
  const [touched, setTouched] = useState(false);
  const [paste, setPaste] = useState(null); // the open "Paste a list" box: { line, text, error }
  const [pasted, setPasted] = useState(null); // what the last paste did, under its line's head until that line changes: { line, text }
  const [allShown, setAllShown] = useState(() => new Set()); // Review: the lines whose learners all show
  useUnsavedChanges(touched);
  const courses = options.data?.courses ?? [];
  const mayFree = Boolean(options.data?.mayFree);
  const courseOf = (l) => courses.find((c) => String(c.id) === l.courseId) ?? null;
  const dateOf = (l) => courseOf(l)?.dates.find((d) => d.id === l.when) ?? null;
  const packagesOf = (l) => (l.when === "self-paced" ? courseOf(l)?.selfPaced?.packages : dateOf(l)?.packages) ?? null;
  const packOf = (l) => packagesOf(l)?.find((p) => p.name === l.package) ?? null;
  // whether a line's learners answer the SIA first aid question: an SIA classroom date whose package doesn't include first aid, never on
  // a free order (T2); the server's quote decides in the end
  const asksOf = (l) => method !== "free" && Boolean(dateOf(l)?.firstAid) && !packOf(l)?.firstAid;

  // a learner copied from the customer follows the customer's details while nobody has edited that learner since (`copied`: what
  // was copied), so changing the customer's email never leaves an old copy behind for the customer to be added again
  useEffect(() => {
    const now = { first: customer.first, last: customer.last, email: customer.email, phone: customer.phone };
    const same = (a, b) => ["first", "last", "email", "phone"].every((k) => a[k] === b[k]);
    setLines((ls) => {
      let moved = false;
      const next = ls.map((l) => ({ ...l, people: l.people.map((x) => {
        if (!x.copied || !same(x, x.copied) || same(x, now)) return x;
        moved = true;
        return { ...x, ...now, copied: now };
      }) }));
      return moved ? next : ls;
    });
  }, [customer]);

  // "Enrol a learner" from a cohort (?cohort=ID): the first line is that course and those dates
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !courses.length) return;
    prefilled.current = true;
    const id = getQuery("cohort");
    const course = courses.find((c) => c.dates.some((d) => d.id === id));
    if (course) setLines((ls) => [{ ...ls[0], courseId: String(course.id), when: id }, ...ls.slice(1)]);
  }, [courses]);
  // free can't be chosen by a role that may not give free places, nor a link while links are off
  useEffect(() => {
    if (options.data && method === "free" && !mayFree && linksOn) setMethod("payment_link");
  }, [options.data, method, mayFree, linksOn]);

  // the server's price for what is chosen so far (only once every line names its dates and places)
  const firstAidNeed = (l) => (asksOf(l) ? l.people.filter((x) => x.firstAid === "need").length : 0);
  const quoteLines = lines.map((l) => lineInput(l, firstAidNeed(l)));
  const ready = quoteLines.every(Boolean);
  const quoteInput = { organisationId: access.organisationId, method, lines: ready ? quoteLines : [] };
  const quote = api.provider.orders.quote.useQuery(quoteInput, { enabled: ready && Boolean(access.organisationId), placeholderData: (prev) => prev, retry: false });
  const q = ready ? quote.data : null;
  // the price for what is chosen now is on its way (the first one, or a change's: the summary still shows the last one meanwhile;
  // a quiet refresh of the same order isn't one): Review order waits for it, so it never reads the last order's answer. Its
  // "Updating price…" and the faded summary show only after 0.3 s, so a quick answer doesn't make them flicker.
  const pricing = ready && quote.isFetching && (quote.isPlaceholderData || !quote.data);
  const [slow, setSlow] = useState(false);
  // the "couldn't work out the price" message goes once this order's own price comes (not the last order's, shown meanwhile)
  const fresh = Boolean(q) && !quote.isPlaceholderData;
  useEffect(() => {
    if (fresh) setGeneral((g) => (g?.text === copy.summary.failed ? null : g));
  }, [fresh, q]);
  useEffect(() => {
    if (!pricing) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 300);
    return () => clearTimeout(t);
  }, [pricing]);

  const change = (fn, ...ids) => {
    setTouched(true);
    if (ids.length) setErrors((e) => (ids.some((id) => e[id]) ? Object.fromEntries(Object.entries(e).filter(([k]) => !ids.includes(k))) : e));
    fn();
  };
  const lineIds = (k) => {
    const i = lines.findIndex((l) => l.key === k);
    return ["course", "when", "package", "places"].map((f) => `l${i}-${f}`);
  };
  const personIds = (lk, pk, patch) => {
    const i = lines.findIndex((l) => l.key === lk);
    const j = lines[i]?.people.findIndex((p) => p.key === pk) ?? -1;
    return Object.keys(patch).map((f) => `l${i}-p${j}-${f}`);
  };
  const forget = (k) => setPasted((x) => (x?.line === k ? null : x));
  const setLine = (k, patch) => { forget(k); change(() => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l))), ...lineIds(k)); };
  const setPerson = (lk, pk, patch) => { forget(lk); change(() => setLines((ls) => ls.map((l) => (l.key !== lk ? l : { ...l, people: l.people.map((p) => (p.key === pk ? { ...p, ...patch } : p)) }))), ...personIds(lk, pk, patch)); };
  const setPlaces = (l, raw) => setLine(l.key, { places: raw, ...(/^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 500 ? { people: sizedPeople(l.people, Number(raw)) } : {}) });
  // "Copy from customer": the customer's details into one learner (the only one, or the first empty row: see copyRow), then the
  // focus on that learner's first box, as the button there goes
  const copyCustomer = (l, x) => {
    const from = { first: customer.first, last: customer.last, email: customer.email, phone: customer.phone };
    setPerson(l.key, x.key, { ...from, copied: from });
    focusId(`l${lines.indexOf(l)}-p${l.people.indexOf(x)}-first`);
  };
  // on a list, "Add the customer as a learner" fills the first empty row, while the customer isn't on the line yet (-1: no button)
  const copyRow = (l) => {
    const mail = customer.email.trim().toLowerCase();
    if (mail && l.people.some((x) => x.email.trim().toLowerCase() === mail)) return -1;
    return l.people.findIndex(isBlank);
  };

  // "Paste a list": the learners read from the box fill the line's empty rows from the top, then new rows (its places follow);
  // lines that couldn't be read, or didn't fit, stay in the box with why
  const focusId = (id) => requestAnimationFrame(() => document.getElementById(id)?.focus());
  const openPaste = (l) => {
    setPasted(null);
    setPaste({ line: l.key, text: "", error: "" });
    focusId(`${l.key}-paste`);
  };
  const closePaste = (l) => {
    setPaste(null);
    focusId(`${l.key}-paste-open`);
  };
  const addPasted = (l) => {
    const { people: found, bad, twice } = parseLearners(paste.text);
    if (!found.length && !bad.length) return setPaste((x) => ({ ...x, error: copy.paste.empty }));
    const { people, left } = fillPeople(l.people, found);
    const added = found.length - left.length;
    if (added) {
      const i = lines.findIndex((x) => x.key === l.key);
      const filled = people.map((p, j) => (p !== l.people[j] ? `l${i}-p${j}-` : null)).filter(Boolean);
      setTouched(true);
      setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== `l${i}-places` && !filled.some((f) => k.startsWith(f)))));
      setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, places: String(people.length), people } : x)));
      setPasted({ line: l.key, text: copy.paste.done(added, people.length !== placesOf(l) ? people.length : null, unnamed(found.slice(0, added))) });
    }
    const rest = [...bad, ...twice, ...left.map((p) => [`${p.first} ${p.last}`, p.email, p.phone].filter(Boolean).join(", "))];
    if (!rest.length) return closePaste(l);
    setPaste({ line: l.key, text: rest.join("\n"), error: [bad.length && copy.paste.bad(bad.length), twice.length && copy.paste.twice(twice.length), left.length && copy.paste.full].filter(Boolean).join(" ") });
    focusId(`${l.key}-paste`);
  };

  const problems = () => orderProblems({ customer, lines, method }, {
    asks: (i) => asksOf(lines[i]),
    packagesOf: (i) => packagesOf(lines[i]),
    left: (i) => {
      const d = dateOf(lines[i]);
      if (!d) return null;
      // other lines on the same dates count too
      const others = lines.reduce((n, x, j) => n + (j !== i && x.when === d.id ? placesOf(x) : 0), 0);
      return Math.max(0, d.placesLeft - others);
    },
  });
  const review = (ev) => {
    ev.preventDefault();
    setGeneral(null);
    const e = problems();
    setErrors(e);
    if (Object.keys(e).length) return focusFirstError(formRef.current);
    if (pricing) return;
    if (!q) {
      quote.refetch();
      return setGeneral({ text: copy.summary.failed });
    }
    if (!q.ready) {
      const why = q.lines.map((x, i) => (x.problem ? copy.cantBook(i + 1, x.title ?? lineTitle(lines[i]).title, x.problem) : null)).filter(Boolean);
      return setGeneral({ text: why.join(" ") || copy.failed });
    }
    setStep("review");
    requestAnimationFrame(() => reviewRef.current?.focus());
  };
  const backTo = (id) => {
    setStep("edit");
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };
  // Place: one press at a time, taken at once (a double click never sends twice), and once placed the buttons stay off with
  // "Placing order…" while the order's page opens (the server's key makes a second Place the same order anyway)
  const placingRef = useRef(false);
  const [placed, setPlaced] = useState(false);
  const busy = create.isPending || placed;
  const place = async () => {
    if (placingRef.current) return;
    placingRef.current = true;
    setGeneral(null);
    try {
      const r = await create.mutateAsync(orderInput({ customer, lines, method, sendReceipt, sendJoining }, { asks: (i) => asksOf(lines[i]), key, seenTotalPence: q.totalPence, organisationId: access.organisationId }));
      // the guard's own leaving (it clears what is unsaved without a Back of its own, which would race this page change)
      setPlaced(true);
      leaveWithoutAsking(() => router.push(`/provider/orders/${r.orders[0]}?placed=1`));
    } catch (err) {
      placingRef.current = false;
      setGeneral({ text: err?.message || copy.failed });
      if (err?.data?.code === "CONFLICT") quote.refetch();
    }
  };

  if (!access.organisationId || options.isLoading) return <Loading rows={3} />;
  if (options.error) return <ErrorState onRetry={() => options.refetch()} />;

  const lineTitle = (l) => {
    const c = courseOf(l);
    const d = dateOf(l);
    return { title: c?.title || copy.chooseCourse, when: l.when === "self-paced" ? methodName("self-paced") : d ? dateLabel(d).split(" · ").slice(0, 3).join(" · ") : "", pack: l.package };
  };
  const payLabel = (m) => copy.methods[m].label;

  // ---- the price, beside the form (and under Review) ----
  const summary = (
    <aside className={`rt-acc__card rt-pws-ord__summary${slow && q ? " -updating" : ""}`} aria-labelledby="rt-pws-ord-sum-h" aria-live="polite" aria-busy={(slow && q) || undefined}>
      <h2 className="rt-acc__h2" id="rt-pws-ord-sum-h">{copy.summary.title}</h2>
      {!ready ? (
        <p className="rt-acc__note">{copy.summary.choose}</p>
      ) : !q ? (
        <p className="rt-acc__note">{quote.error ? copy.summary.failed : copy.summary.working}</p>
      ) : (
        <>
          <ul className="rt-adm-list">
            {q.lines.map((l, i) => (
              <li key={lines[i]?.key ?? i}>
                <div><span className="rt-adm-strong">{l.title ?? lineTitle(lines[i]).title}</span><small>{l.problem ? <span className="rt-adm-danger">{l.problem}</span> : [l.packageName, `${l.quantity} × ${money(l.unitPence)}`, l.extrasPence ? `first aid ${money(l.extrasPence)}` : null].filter(Boolean).join(" · ")}</small></div>
                <span className="rt-pws-money__num">{l.problem ? "–" : money(l.totalPence)}</span>
              </li>
            ))}
          </ul>
          <dl className="rt-pws-ord__totals">
            <div className="-total"><dt>{copy.summary.pays}</dt><dd className="rt-pws-money__num">{method === "free" ? copy.summary.free : money(q.totalPence)}</dd></div>
            {q.seesMoney && method !== "free" && (
              <>
                <div><dt>{copy.summary.cardFee}</dt><dd className="rt-pws-money__num">−{money(q.feePence)}</dd></div>
                <div><dt>{copy.summary.platformFee}</dt><dd className="rt-pws-money__num">−{money(q.commissionPence)}</dd></div>
                <div className="-total"><dt>{copy.summary.receive}</dt><dd className="rt-pws-money__num">{money(q.earningPence)}</dd></div>
              </>
            )}
          </dl>
          <p className="rt-acc__note">{method === "free" ? copy.summary.freeNote : q.seesMoney ? copy.summary.feesNote : copy.summary.vatNote}</p>
          {method === "payment_link" && q.deadline && <p className="rt-acc__notice" role="status">{(q.quick ? copy.summary.quick : copy.summary.lasts).replace("{date}", when(q.deadline))}</p>}
        </>
      )}
    </aside>
  );

  if (step === "review") {
    return (
      <div className="rt-pws-ord__layout">
        <div className="rt-acc__stack">
          <h2 className="rt-sr" tabIndex={-1} ref={reviewRef}>{copy.reviewTitle}</h2>
          <section className="rt-acc__card" aria-labelledby="rt-pws-ord-r1">
            <div className="rt-acc__cardhead rt-pws-ord__rhead"><h2 className="rt-acc__h2" id="rt-pws-ord-r1">{copy.steps.customer}</h2><button type="button" className="rt-pws-ord__change" onClick={() => backTo("rt-pws-ord-s1")}>Change<span className="rt-sr"> the customer</span></button></div>
            <dl className="rt-adm-dl">
              <div><dt>Name</dt><dd>{`${customer.first} ${customer.last}`.trim()}{customer.company.trim() && `, ${customer.company.trim()}`}</dd></div>
              <div><dt>Contact</dt><dd>{customer.email.trim()}<br />{customer.phone.trim()}</dd></div>
              {[customer.street, customer.city, customer.postcode].some((x) => x.trim()) && <div><dt>Address</dt><dd>{[customer.street, customer.city, customer.postcode.toUpperCase()].map((x) => x.trim()).filter(Boolean).join(", ")}</dd></div>}
            </dl>
          </section>
          <section className="rt-acc__card" aria-labelledby="rt-pws-ord-r2">
            <div className="rt-acc__cardhead rt-pws-ord__rhead"><h2 className="rt-acc__h2" id="rt-pws-ord-r2">{copy.steps.courses}</h2><button type="button" className="rt-pws-ord__change" onClick={() => backTo("rt-pws-ord-s2")}>Change<span className="rt-sr"> the courses and learners</span></button></div>
            {lines.map((l, i) => {
              const x = lineTitle(l);
              const ql = q.lines[i];
              const later = method === "payment_link" && l.later && !asksOf(l);
              return (
                <div key={l.key} className="rt-adm-line">
                  <div className="rt-adm-line__top">
                    <div><strong>{x.title}</strong><small>{[x.when, x.pack].filter(Boolean).join(" · ")}</small></div>
                    <div className="rt-adm-line__price"><strong>{method === "free" ? copy.summary.free : money(ql?.totalPence)}</strong><small>{placesOf(l)} × {money(ql?.unitPence)}</small></div>
                  </div>
                  {later ? <p className="rt-acc__note">{copy.later}</p> : <ReviewLearners id={`rt-pws-ord-rl${i}`} people={l.people} firstAid={asksOf(l)} all={allShown.has(l.key)}
                    onToggle={() => setAllShown((s) => { const n = new Set(s); if (n.has(l.key)) n.delete(l.key); else n.add(l.key); return n; })} />}
                </div>
              );
            })}
          </section>
          <section className="rt-acc__card" aria-labelledby="rt-pws-ord-r3">
            <div className="rt-acc__cardhead rt-pws-ord__rhead"><h2 className="rt-acc__h2" id="rt-pws-ord-r3">{copy.steps.payment}</h2><button type="button" className="rt-pws-ord__change" onClick={() => backTo("rt-pws-ord-s3")}>Change<span className="rt-sr"> the payment</span></button></div>
            <dl className="rt-adm-dl">
              <div><dt>How</dt><dd>{payLabel(method)}<small className="rt-pws-ord__dd-note">{copy.methods[method].hint}</small></dd></div>
              <div><dt>Emails</dt><dd>{[sendReceipt && copy.receipt, sendJoining && copy.joining].filter(Boolean).join(". ") || copy.noEmails}</dd></div>
            </dl>
          </section>
          {general && <GeneralNotice {...general} />}
          <div className="rt-pws-ord__actions -end">
            <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={() => setStep("edit")} disabled={busy}>{copy.backToEdit}</button>
            <button type="button" className="button -md -purple-1 text-white" onClick={place} disabled={busy || !q?.ready} aria-busy={busy || undefined}>{busy ? copy.placing : method === "payment_link" ? copy.placeLink : copy.placeFree}</button>
          </div>
        </div>
        {summary}
      </div>
    );
  }

  const err = (id) => errors[id];
  // a learner's four boxes (`quiet`: the label for screen readers only, under the rows' column names) and their first aid answer
  const learnerFields = (l, x, j, quiet) => {
    const qk = `l${lines.indexOf(l)}-p${j}`;
    return (
      <>
        <Field required labelClass={quiet} id={`${qk}-first`} label="First name" autoComplete="off" value={x.first} onChange={(e) => setPerson(l.key, x.key, { first: e.target.value })} error={err(`${qk}-first`)} maxLength={80} />
        <Field required labelClass={quiet} id={`${qk}-last`} label="Last name" autoComplete="off" value={x.last} onChange={(e) => setPerson(l.key, x.key, { last: e.target.value })} error={err(`${qk}-last`)} maxLength={80} />
        <Field required labelClass={quiet} id={`${qk}-email`} label="Email" type="email" autoComplete="off" value={x.email} onChange={(e) => setPerson(l.key, x.key, { email: e.target.value })} error={err(`${qk}-email`)} maxLength={254} />
        <Field labelClass={quiet} id={`${qk}-phone`} label="Phone" type="tel" autoComplete="off" value={x.phone} onChange={(e) => setPerson(l.key, x.key, { phone: e.target.value })} error={err(`${qk}-phone`)} maxLength={30} />
      </>
    );
  };
  const firstAidChoice = (l, x, j) => {
    const qk = `l${lines.indexOf(l)}-p${j}`;
    return (
      <Choice name={`${qk}-firstAid`} legend={copy.firstAidQuestion} value={x.firstAid} onChange={(v) => setPerson(l.key, x.key, { firstAid: v })} error={err(`${qk}-firstAid`)}
        options={[{ value: "have", label: copy.firstAid.have }, { value: "need", label: copy.firstAid.need }]} />
    );
  };
  return (
    <form className="rt-pws-ord__layout" onSubmit={review} noValidate ref={formRef}>
      <div className="rt-acc__stack">
        {/* 1. the customer */}
        <section className="rt-acc__card" id="rt-pws-ord-s1" aria-labelledby="rt-pws-ord-h1">
          <h2 className="rt-acc__h2 rt-pws-ord__step" id="rt-pws-ord-h1"><span aria-hidden="true">1</span>{copy.steps.customer}</h2>
          <p className="rt-acc__note">{copy.customerLead}</p>
          <div className="rt-pws-ord__grid">
            {CUSTOMER_FIELDS.map((f) => (
              <Field key={f.key} required={Boolean(f.required)} id={`c-${f.key}`} label={f.label} hint={f.hint} type={f.type || "text"} autoComplete={f.auto} value={customer[f.key]}
                onChange={(e) => change(() => setCustomer((c) => ({ ...c, [f.key]: e.target.value })), `c-${f.key}`)} error={err(`c-${f.key}`)} wide={f.wide} maxLength={f.key === "email" ? 254 : f.key === "street" ? 200 : 100} />
            ))}
          </div>
        </section>

        {/* 2. courses and learners */}
        <section className="rt-acc__card" id="rt-pws-ord-s2" aria-labelledby="rt-pws-ord-h2">
          <h2 className="rt-acc__h2 rt-pws-ord__step" id="rt-pws-ord-h2"><span aria-hidden="true">2</span>{copy.steps.courses}</h2>
          <p className="rt-acc__note">{copy.coursesLead}</p>
          {!courses.length && <p className="rt-acc__notice" role="status">{copy.noCourses}</p>}
          <ol className="rt-pws-ord__lines">
            {lines.map((l, i) => {
              const p = `l${i}`;
              const c = courseOf(l);
              const packs = packagesOf(l);
              const asks = asksOf(l);
              const ql = q?.lines[i];
              const later = method === "payment_link" && l.later && !asks;
              const many = l.people.length > 1; // a list (rows, column names, Paste a list) only from 2 places up
              const copyAt = many ? copyRow(l) : -1;
              const whenOptions = c ? [...c.dates.filter((d) => d.placesLeft > 0).map((d) => ({ value: d.id, label: dateLabel(d) })), ...(c.selfPaced ? [{ value: "self-paced", label: methodName("self-paced") }] : [])] : [];
              return (
                <li key={l.key} className="rt-pws-ord__line">
                  <div className="rt-pws-ord__linehead">
                    <h3 className="rt-adm-h3">{copy.courseN(i + 1)}</h3>
                    {lines.length > 1 && <button type="button" className="rt-pws-ord__change rt-adm-danger" onClick={() => change(() => setLines((ls) => ls.filter((x) => x.key !== l.key)))}>Remove<span className="rt-sr"> course {i + 1}</span></button>}
                  </div>
                  <div className="rt-pws-ord__grid">
                    <Select required id={`${p}-course`} label="Course" error={err(`${p}-course`)} value={l.courseId} onChange={(value) => setLine(l.key, { courseId: value, when: "", package: "" })} placeholder={copy.chooseCourse} options={courses.map((x) => ({ value: String(x.id), label: x.title }))} disabled={!courses.length} />
                    {c && <Select required id={`${p}-when`} label="Dates" error={err(`${p}-when`) || (ql?.problem && !ql.problem.includes("package") ? ql.problem : null)} value={l.when} onChange={(value) => setLine(l.key, { when: value, package: "" })} placeholder={whenOptions.length ? copy.chooseDates : copy.noDates} options={whenOptions} disabled={!whenOptions.length} hint={dateOf(l)?.started ? copy.started : null} />}
                    {packs?.length > 0 && <Select required id={`${p}-package`} label="Package" error={err(`${p}-package`)} value={l.package} onChange={(value) => setLine(l.key, { package: value })} placeholder={copy.choosePackage} options={packs.map((x) => ({ value: x.name, label: `${x.name}: ${money(x.pricePence)}${x.includes.length ? ` (includes ${x.includes.join(", ")})` : ""}` }))} />}
                    {c && <Field required id={`${p}-places`} label="Places" type="text" inputMode="numeric" autoComplete="off" value={l.places} onChange={(e) => setPlaces(l, e.target.value)} error={err(`${p}-places`)} hint={dateOf(l) ? copy.placesLeft(dateOf(l).placesLeft) : null} />}
                  </div>

                  {c && (
                    <fieldset className="rt-pws-ord__learners" aria-labelledby={`${p}-lh`}>
                      {/* the heading with the line's learner actions on its right, as "Course 1" has Remove */}
                      <div className="rt-pws-ord__lhead">
                        <h4 className="rt-adm-h3" id={`${p}-lh`}>{copy.learners}</h4>
                        {!later && (
                          <div className="rt-pws-ord__ptools">
                            {(!many || copyAt >= 0) && <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => copyCustomer(l, l.people[many ? copyAt : 0])}>{copy.copyCustomer(many)}</button>}
                            {many && paste?.line !== l.key && <button type="button" className="button -sm -outline-purple-1 text-purple-1" id={`${l.key}-paste-open`} onClick={() => openPaste(l)}>{copy.paste.open}</button>}
                          </div>
                        )}
                      </div>
                      {asks && <p className="rt-acc__note">{copy.firstAidAsk(dateOf(l)?.firstAid && c.firstAidPence != null ? money(c.firstAidPence) : null)}</p>}
                      {method === "free" && dateOf(l)?.firstAid && <p className="rt-acc__note">{copy.firstAidFree}</p>}
                      {method === "payment_link" && !asks && (
                        <label className="rt-fp__opt rt-pws-ord__same">
                          <input type="checkbox" className="rt-fp__check" checked={l.later} onChange={(e) => setLine(l.key, { later: e.target.checked })} />
                          <span>{copy.laterTick}</span>
                        </label>
                      )}
                      {method === "payment_link" && !asks && !l.later && placesOf(l) > 10 && <p className="rt-acc__note">{copy.bigGroup}</p>}
                      {later ? <p className="rt-acc__note">{copy.later}</p> : (
                        <>
                          {pasted?.line === l.key && <p className="rt-acc__note rt-pws-ord__pasted" role="status">{pasted.text}</p>}
                          {many && paste?.line === l.key && (
                            <div className="rt-field rt-pws-ord__paste">
                              <label htmlFor={`${l.key}-paste`}>{copy.paste.label}</label>
                              <p className="rt-acc__note" id={`${l.key}-paste-h`}>{copy.paste.hint}</p>
                              {paste.error && <p className="rt-q__err" id={`${l.key}-paste-e`}><span className="rt-sr">Error: </span>{paste.error}</p>}
                              <textarea id={`${l.key}-paste`} rows={6} value={paste.text} spellCheck={false} aria-invalid={paste.error ? true : undefined} aria-describedby={[`${l.key}-paste-h`, paste.error && `${l.key}-paste-e`].filter(Boolean).join(" ")}
                                onChange={(e) => setPaste((x) => ({ ...x, text: e.target.value, error: "" }))} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); closePaste(l); } }} />
                              <div className="rt-pws-ord__paste-foot">
                                <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => closePaste(l)}>{copy.paste.cancel}</button>
                                <button type="button" className="button -sm -purple-1 text-white" onClick={() => addPasted(l)}>{copy.paste.add}</button>
                              </div>
                            </div>
                          )}
                          {!many ? (
                            // one learner: the usual labelled boxes, two a row
                            <div className="rt-pws-ord__one">
                              <div className="rt-pws-ord__grid">{learnerFields(l, l.people[0], 0)}</div>
                              {asks && firstAidChoice(l, l.people[0], 0)}
                            </div>
                          ) : (
                            <>
                              <div className="rt-pws-ord__prow rt-pws-ord__phead" aria-hidden="true">
                                <span />
                                <span>First name<Req /></span>
                                <span>Last name<Req /></span>
                                <span>Email<Req /></span>
                                <span>Phone</span>
                              </div>
                              <ol className="rt-pws-ord__plist">
                                {l.people.map((x, j) => (
                                  <li key={x.key} className="rt-pws-ord__person">
                                    <div className="rt-pws-ord__prow">
                                      <span className="rt-pws-ord__pnum"><span className="rt-pws-ord__pword">{copy.learnerWord}</span>{j + 1}</span>
                                      {learnerFields(l, x, j, "rt-pws-ord__plabel")}
                                    </div>
                                    {asks && firstAidChoice(l, x, j)}
                                  </li>
                                ))}
                              </ol>
                            </>
                          )}
                        </>
                      )}
                    </fieldset>
                  )}
                </li>
              );
            })}
          </ol>
          <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={() => change(() => setLines((ls) => [...ls, blankLine()]))} disabled={lines.length >= 20}>{copy.addCourse}</button>
        </section>

        {/* 3. payment and emails */}
        <section className="rt-acc__card" id="rt-pws-ord-s3" aria-labelledby="rt-pws-ord-h3">
          <h2 className="rt-acc__h2 rt-pws-ord__step" id="rt-pws-ord-h3"><span aria-hidden="true">3</span>{copy.steps.payment}</h2>
          <Choice name="rt-pws-ord-pay" legend={copy.howPaid} value={method} onChange={(m) => change(() => setMethod(m))}
            options={[...(linksOn ? ["payment_link"] : []), ...(mayFree ? ["free"] : [])].map((value) => ({ value, label: copy.methods[value].label }))} />
          {!linksOn && <p className="rt-acc__notice" role="status">{copy.linksOff}</p>}
          {!linksOn && !mayFree && <p className="rt-acc__notice -warn" role="status">{copy.nothingToChoose}</p>}
          {(linksOn || mayFree) && <p className="rt-acc__note rt-pws-ord__payhint">{copy.methods[method].hint}</p>}
          <div className="rt-adm-checks rt-adm-mt">
            <Toggle id="rt-pws-ord-receipt" checked={sendReceipt} onChange={(v) => change(() => setReceipt(v))} label={copy.receiptTick} hint={method === "payment_link" ? copy.whenPaid : null} />
            <Toggle id="rt-pws-ord-joining" checked={sendJoining} onChange={(v) => change(() => setJoining(v))} label={copy.joiningTick} hint={copy.joiningHint} />
          </div>
        </section>
      </div>
      {summary}
      <div className="rt-pws-ord__actions -end">
        {general && <GeneralNotice {...general} />}
        <button type="submit" className="button -md -purple-1 text-white" disabled={(!linksOn && !mayFree) || pricing} aria-busy={slow || undefined}>{slow ? copy.updatingPrice : copy.review}</button>
      </div>
    </form>
  );
}
