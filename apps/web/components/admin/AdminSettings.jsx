"use client";

import React, { useEffect, useRef, useState } from "react";
import { costsMoney, skillSaverProblems } from "@readtraining/permissions";
import { refreshSkillSaver } from "@/app/admin/actions";
import { useSavedSnapshot } from "@/lib/unsavedChanges";
import { admin as A } from "@/data/admin";
import { useAdminAccess } from "@/lib/adminContext";
import { focusFirstError } from "@/lib/focusFirstError";
import { api } from "@/lib/trpc/react";
import { errorsFrom } from "@/lib/useMe";
import { formatWhen, Said, Req } from "./adminParts";
import { RateForm, formatRate } from "./commissionParts";
import { FieldSelect } from "@/components/courses/CatalogueDropdown";

const copy = A.settings;
const F = A.fees;
// what each fee field accepts: [min, max, whole numbers only]
const LIMITS = { card: [0, 10, false], bnpl: [0, 15, false], payoutDay: [1, 28, true], bnplMin: [1, 8000, true] };

// Financial settings: the platform's default commission (API admin.commission), the payment fees and payout day (API
// admin.fees) and Skill Saver (API admin.skillSaver), all real and changed with the "fees and commission" switch. New orders take
// today's rates; existing orders keep theirs. The admin team (with each admin's refund limit) and the activity log have their
// own pages.
export default function AdminSettings() {
  const [said, setSaid] = useState("");
  return (
    <div className="rt-acc__stack">
      <Said text={said} />
      <CommissionCard onSaved={setSaid} />
      <FeesCard onSaved={setSaid} />
      <SkillSaverCard onSaved={setSaid} />
    </div>
  );
}

function FeesCard({ onSaved }) {
  const me = useAdminAccess();
  const canEdit = me?.permissions?.includes("finance.settings");
  const current = api.admin.fees.get.useQuery();
  const save = api.admin.fees.set.useMutation();
  const utils = api.useUtils();
  const [v, setV] = useState(null);
  const markSaved = useSavedSnapshot(v); // leaving with unsaved changes asks first (from when the fees have loaded)
  const [errors, setErrors] = useState({});
  const ref = useRef(null);
  useEffect(() => {
    if (current.data && !v) setV({ card: String(current.data.cardPercent), bnpl: String(current.data.bnplPercent), payoutDay: String(current.data.payoutDay), bnplMin: String(current.data.bnplMinPounds), bnplOn: current.data.bnplOn, disputeFee: current.data.disputeFee ?? "off", cancelledDateFee: current.data.cancelledDateFee ?? "provider" });
  }, [current.data, v]);
  if (!v) return null;
  const err = (k) => errors[k] && <p className="rt-q__err" id={`rt-adm-${k}-e`}><span className="rt-sr">Error: </span>{errors[k]}</p>;
  const field = (k) => (
    <div key={k} className="rt-field">
      <label htmlFor={`rt-adm-${k}`}>{F[k].label}{F[k].unit && <span className="rt-sr"> (per cent)</span>}<Req /></label>
      <small className="rt-field__hint" id={`rt-adm-${k}-hint`}>{F[k].hint}</small>
      {err(k)}
      <NumberBox unit={F[k].unit} id={`rt-adm-${k}`} inputMode="decimal" value={v[k]} readOnly={!canEdit} onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))} aria-invalid={errors[k] ? true : undefined} aria-describedby={`rt-adm-${k}-hint${errors[k] ? ` rt-adm-${k}-e` : ""}`} />
    </div>
  );
  const submit = async (e) => {
    e.preventDefault();
    const found = {};
    Object.entries(LIMITS).forEach(([k, [min, max, whole]]) => {
      const n = v[k].trim();
      const ok = whole ? /^\d+$/.test(n) : /^\d+(\.\d{1,2})?$/.test(n);
      if (!ok || Number(n) < min || Number(n) > max) found[k] = `Enter ${whole ? "a whole number" : "a number"} from ${min} to ${max}.`;
    });
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(ref.current);
    try {
      await save.mutateAsync({ cardBps: Math.round(Number(v.card) * 100), bnplBps: Math.round(Number(v.bnpl) * 100), payoutDay: Number(v.payoutDay), bnplOn: v.bnplOn, bnplMinPence: Number(v.bnplMin) * 100, disputeFee: v.disputeFee, cancelledDateFee: v.cancelledDateFee });
      markSaved();
      await utils.admin.fees.invalidate();
      utils.admin.activity.list.invalidate();
      onSaved(F.saved);
    } catch (err) {
      const { fields: { cardBps: card, bnplBps: bnpl, bnplMinPence: bnplMin, ...fields }, general } = errorsFrom(err);
      setErrors({ ...fields, ...(card && { card }), ...(bnpl && { bnpl }), ...(bnplMin && { bnplMin }), form: general });
    }
  };
  return (
    <form className="rt-acc__card rt-adm-fees" onSubmit={submit} noValidate ref={ref}>
      <div>
        <h2 className="rt-acc__h2">{F.title}</h2>
        <p className="rt-acc__note">{F.note}</p>
      </div>
      <div className="rt-adm-fees__grid">
        {["card", "bnpl", "payoutDay"].map(field)}
      </div>
      {/* Klarna ("Pay in 3") at checkout, from the amount under it (M4-52); Stripe's own limit is £8,000 */}
      <label className="rt-bk__check" htmlFor="rt-adm-bnplOn">
        <input id="rt-adm-bnplOn" type="checkbox" checked={v.bnplOn} disabled={!canEdit} onChange={(e) => setV((x) => ({ ...x, bnplOn: e.target.checked }))} />
        <span>{F.bnplOn}</span>
      </label>
      <div className="rt-adm-fees__grid">{field("bnplMin")}</div>
      {/* who pays Stripe's dispute fee (M5-19, C6): off until the client decides */}
      <div className="rt-field">
        <label htmlFor="rt-adm-disputeFee">{F.disputeFee.label}</label>
        <small className="rt-field__hint" id="rt-adm-disputeFee-h">{F.disputeFee.hint}</small>
        <FieldSelect id="rt-adm-disputeFee" label={F.disputeFee.label} value={v.disputeFee} disabled={!canEdit} onChange={(x) => setV((y) => ({ ...y, disputeFee: x }))}
          options={Object.entries(F.disputeFee.options).map(([value, label]) => ({ value, label }))} describedBy="rt-adm-disputeFee-h" />
      </div>
      {/* who pays the card fee on refunds for a date the provider cancelled (M5-41, C4): the provider until the client decides; each
          cancellation keeps the setting it was made under */}
      <div className="rt-field">
        <label htmlFor="rt-adm-cancelledDateFee">{F.cancelledDateFee.label}</label>
        <small className="rt-field__hint" id="rt-adm-cancelledDateFee-h">{F.cancelledDateFee.hint}</small>
        <FieldSelect id="rt-adm-cancelledDateFee" label={F.cancelledDateFee.label} value={v.cancelledDateFee} disabled={!canEdit} onChange={(x) => setV((y) => ({ ...y, cancelledDateFee: x }))}
          options={Object.entries(F.cancelledDateFee.options).map(([value, label]) => ({ value, label }))} describedBy="rt-adm-cancelledDateFee-h" />
      </div>
      {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
      {canEdit && <button type="submit" className="button -md -purple-1 text-white" disabled={save.isPending}>{A.content.save}</button>}
    </form>
  );
}

// The default commission: the rate, how many providers have their own, and (with the switch) the field to change it.
function CommissionCard({ onSaved }) {
  const c = copy.commission;
  const me = useAdminAccess();
  const utils = api.useUtils();
  const rate = api.admin.commission.get.useQuery();
  const save = api.admin.commission.setDefault.useMutation();
  if (!rate.data) return null;
  const { defaultBps, changedAt, ownRates } = rate.data;
  return (
    <section className="rt-acc__card" aria-labelledby="rt-adm-com-h">
      <div className="rt-acc__cardhead">
        <h2 className="rt-acc__h2" id="rt-adm-com-h">{c.title}</h2>
        <strong className="rt-adm-price">{formatRate(defaultBps)}</strong>
      </div>
      <p className="rt-acc__note">{ownRates ? c.own.replace("{n}", ownRates === 1 ? "1 provider" : `${ownRates} providers`) : c.none}{changedAt ? ` · ${c.changed.replace("{when}", formatWhen(Date.parse(changedAt)))}` : ""}</p>
      {me?.permissions?.includes("finance.settings") ? (
        <RateForm id="rt-adm-comdef" label={<>{c.label}<Req /></>} hint={c.hint} bps={defaultBps} saving={save.isPending} save={(bps) => save.mutateAsync({ bps })} onSaved={() => { onSaved(c.saved); utils.admin.commission.invalidate(); utils.admin.providers.invalidate(); }} />
      ) : null}
    </section>
  );
}

// Skill Saver (the Part B brief): the programme on or off, whether a provider's new course starts in it, and each level's
// discount and what unlocks it. The checks are the API's own (skillSaverProblems, shared); a level above what Read Training
// keeps from a booking is allowed, with a warning beside it. Read-only without the switch.
const S = A.skillSaver;
const asText = (s) => ({ on: s.on, newCourses: s.newCourses, minPounds: String(s.minPence / 100), ...Object.fromEntries(s.levels.flatMap((l, i) => [[`level${i + 1}`, String(l.percent)], ...(i ? [[`level${i + 1}Courses`, String(l.courses)], [`level${i + 1}Years`, String(l.years)]] : [])])) });
const asNumber = (x) => (/^\d+$/.test(x.trim()) ? Number(x.trim()) : NaN);
const asSettings = (v) => ({
  on: v.on,
  newCourses: v.newCourses,
  minPence: asNumber(v.minPounds) * 100,
  levels: [{ percent: asNumber(v.level1) }, ...[2, 3].map((n) => ({ percent: asNumber(v[`level${n}`]), courses: asNumber(v[`level${n}Courses`]), years: asNumber(v[`level${n}Years`]) }))],
});

function SkillSaverCard({ onSaved }) {
  const me = useAdminAccess();
  const canEdit = me?.permissions?.includes("finance.settings");
  const current = api.admin.skillSaver.get.useQuery();
  const save = api.admin.skillSaver.set.useMutation();
  const utils = api.useUtils();
  const [v, setV] = useState(null);
  const markSaved = useSavedSnapshot(v);
  const [errors, setErrors] = useState({});
  const ref = useRef(null);
  useEffect(() => {
    if (current.data && !v) setV(asText(current.data));
  }, [current.data, v]);
  if (!v) return null;
  const kept = current.data.keptPercent;
  const set = (patch) => setV((x) => ({ ...x, ...patch }));
  const err = (k) => errors[k] && <p className="rt-q__err" id={`rt-adm-sv-${k}-e`}><span className="rt-sr">Error: </span>{errors[k]}</p>;
  const described = (k, hint) => [hint, errors[k] && `rt-adm-sv-${k}-e`].filter(Boolean).join(" ") || undefined;
  const number = (k, label, hint, unit) => (
    <div className="rt-field">
      <label htmlFor={`rt-adm-sv-${k}`}>{label}{unit && <span className="rt-sr"> (per cent)</span>}<Req /></label>
      {hint && <small className="rt-field__hint" id={`rt-adm-sv-${k}-hint`}>{hint}</small>}
      {err(k)}
      <NumberBox unit={unit} id={`rt-adm-sv-${k}`} inputMode="numeric" value={v[k]} readOnly={!canEdit} onChange={(e) => set({ [k]: e.target.value })} aria-invalid={errors[k] ? true : undefined} aria-describedby={described(k, hint && `rt-adm-sv-${k}-hint`)} />
    </div>
  );
  const submit = async (e) => {
    e.preventDefault();
    const settings = asSettings(v);
    const found = skillSaverProblems(settings);
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(ref.current);
    try {
      await save.mutateAsync(settings);
      markSaved();
      await Promise.all([utils.admin.skillSaver.invalidate(), utils.content.skillSaver.invalidate(), refreshSkillSaver()]);
      utils.admin.activity.list.invalidate();
      onSaved(S.saved);
    } catch (error) {
      const { fields, general } = errorsFrom(error);
      setErrors({ ...fields, form: general });
    }
  };
  return (
    <form className="rt-acc__card rt-adm-fees rt-adm-saver" onSubmit={submit} noValidate ref={ref}>
      <div>
        <h2 className="rt-acc__h2">{S.title}</h2>
        <p className="rt-acc__note">{S.note}</p>
      </div>
      {[["on", S.on], ["newCourses", S.newCourses]].map(([k, c]) => (
        <div key={k}>
          <label className="rt-bk__check" htmlFor={`rt-adm-sv-${k}`}>
            <input id={`rt-adm-sv-${k}`} type="checkbox" checked={v[k]} disabled={!canEdit} onChange={(e) => set({ [k]: e.target.checked })} aria-describedby={`rt-adm-sv-${k}-hint`} />
            <span>{c.label}</span>
          </label>
          <p className="rt-acc__note" id={`rt-adm-sv-${k}-hint`}>{c.hint}</p>
        </div>
      ))}
      {[1, 2, 3].map((n) => {
        const pct = asNumber(v[`level${n}`]);
        return (
          <fieldset key={n} className="rt-adm-saver__level">
            <legend className="rt-adm-saver__legend">{S.level.replace("{n}", n)}</legend>
            <div className="rt-adm-fees__grid">
              {number(`level${n}`, S.percent.label, n === 1 ? S.percent.hint : null, S.percent.unit)}
              {n === 1 ? (
                <p className="rt-acc__note rt-adm-saver__who">{S.signIn}</p>
              ) : (
                <>
                  {number(`level${n}Courses`, S.courses.label)}
                  {number(`level${n}Years`, S.years.label)}
                </>
              )}
            </div>
            {costsMoney(pct, kept) && <p className="rt-acc__notice -warn" role="status">{S.costsMoney.replace("{kept}", kept)}</p>}
          </fieldset>
        );
      })}
      <div className="rt-adm-fees__grid">
        <div className="rt-field">
          <label htmlFor="rt-adm-sv-minPence">{S.minPrice.label}<Req /></label>
          <small className="rt-field__hint" id="rt-adm-sv-minPence-hint">{S.minPrice.hint}</small>
          {err("minPence")}
          <input id="rt-adm-sv-minPence" type="text" inputMode="numeric" value={v.minPounds} readOnly={!canEdit} onChange={(e) => set({ minPounds: e.target.value })} aria-invalid={errors.minPence ? true : undefined} aria-describedby={described("minPence", "rt-adm-sv-minPence-hint")} />
        </div>
      </div>
      <p className="rt-acc__note">{S.rulesNote}</p>
      {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
      {canEdit && <button type="submit" className="button -md -purple-1 text-white" disabled={save.isPending}>{A.content.save}</button>}
    </form>
  );
}

// every number box on this page is one width, and a percentage shows its % inside the box, as the commission's does (RateForm)
function NumberBox({ unit, ...input }) {
  const box = <input type="text" className="rt-adm-num" {...input} />;
  return unit ? <span className="rt-adm-rate">{box}<span aria-hidden="true">{unit}</span></span> : box;
}
