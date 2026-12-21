"use client";

import React, { useRef, useState } from "react";
import CatalogueDropdown from "@/components/courses/CatalogueDropdown";
import EnquiryDetail from "@/components/providerWorkspace/EnquiryDetail";
import EnquiryList from "@/components/providerWorkspace/EnquiryList";
import { ErrorState } from "@/components/states/States";
import Sheet from "@/components/testPrep/runner/Sheet";
import { admin as A } from "@/data/admin";
import { enquiryWords as w } from "@/data/enquiries";
import { focusFirstError } from "@/lib/focusFirstError";
import { api } from "@/lib/trpc/react";
import { errorsFrom } from "@/lib/useMe";
import { DetailSkeleton, Empty, Said } from "./adminParts";

// Read Training's team training enquiries (M5-32; API admin.enquiries, the orders.book switch): from shared course pages, the home page
// and /quote. Our team answers one, or passes it to a provider, whose it then is: read only here, without the provider's note.
const copy = A.enquiries;
const BASE = "/admin/enquiries";
const VIEWS = [{ value: "", label: copy.views.ours, none: copy.oursNone }, { value: "passed", label: copy.views.passed, none: copy.passedNone }];

export function AdminEnquiries() {
  const useList = (input, opts) => api.admin.enquiries.list.useQuery(input, opts);
  return <EnquiryList useList={useList} base={BASE} none={copy.none} views={VIEWS} showProvider />;
}

export function AdminEnquiry({ reference }) {
  const utils = api.useUtils();
  const [said, setSaid] = useState("");
  const query = api.admin.enquiries.get.useQuery({ ref: reference }, { retry: (n, e) => !["NOT_FOUND", "BAD_REQUEST", "FORBIDDEN"].includes(e?.data?.code) && n < 1 });
  const update = api.admin.enquiries.update.useMutation();
  if (query.isLoading) return <DetailSkeleton />;
  if (query.error) {
    if (["NOT_FOUND", "BAD_REQUEST"].includes(query.error.data?.code)) return <Empty kind="missing" title={w.detail.missing.replace("{ref}", reference.slice(0, 40))} action={{ href: BASE, label: copy.back }} />;
    return <ErrorState onRetry={() => query.refetch()} />;
  }
  const e = query.data;
  // not the provider list: once passed on there is none to ask for
  const refresh = () => ["get", "list", "counts"].forEach((k) => utils.admin.enquiries[k].invalidate());
  const save = async (change) => {
    const now = await update.mutateAsync(change);
    utils.admin.enquiries.get.setData({ ref: reference }, now);
    utils.admin.enquiries.list.invalidate();
    utils.admin.enquiries.counts.invalidate();
    return now;
  };
  return (
    <>
      <EnquiryDetail enquiry={e} save={save} reload={async () => (await query.refetch()).data} canChange named locked={Boolean(e.provider)}>
        {e.provider ? (
          <div className="rt-acc__notice" role="status">
            <p><b>{copy.passed.title.replace("{v}", e.provider.name)}</b><br />{copy.passed.text}</p>
          </div>
        ) : (
          <PassOn enquiry={e} onDone={(provider) => { setSaid(copy.pass.done.replace("{v}", provider)); refresh(); }} />
        )}
      </EnquiryDetail>
      <Said text={said} />
    </>
  );
}

function PassOn({ enquiry: e, onDone }) {
  const c = copy.pass;
  const [open, setOpen] = useState(false);
  const [providerId, setProviderId] = useState("");
  const [error, setError] = useState({}); // { field, general }
  const formRef = useRef(null);
  const list = api.admin.enquiries.providers.useQuery({ ref: e.ref }, { enabled: open, retry: false });
  const pass = api.admin.enquiries.pass.useMutation();
  const close = () => { setOpen(false); setProviderId(""); setError({}); };
  const onSubmit = async (ev) => {
    ev.preventDefault();
    if (pass.isPending) return;
    if (!providerId) { setError({ field: c.missing }); return focusFirstError(formRef.current); }
    setError({});
    try {
      const { provider } = await pass.mutateAsync({ ref: e.ref, providerId, seen: e.version });
      close();
      onDone(provider);
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setError({ field: fields.providerId, general });
    }
  };
  return (
    <section className="rt-acc__card" aria-labelledby="rt-eqp-h">
      <h2 className="rt-acc__h2" id="rt-eqp-h">{c.title}</h2>
      <p className="rt-acc__note">{c.text}</p>
      <div className="rt-acc__actions rt-adm-mt"><button type="button" className="button -sm -outline-purple-1 text-purple-1" aria-haspopup="dialog" onClick={() => setOpen(true)}>{c.button}</button></div>
      <Sheet open={open} onClose={close} title={c.title} description={`${e.ref} · ${e.about}`} closeLabel="Close" busy={pass.isPending}>
        <form className="rt-q__form" onSubmit={onSubmit} noValidate ref={formRef}>
          {error.general && <p className="rt-acc__notice -critical" role="alert">{error.general}</p>}
          <div className="rt-field">
            <label htmlFor="rt-eqp-provider">{c.provider}</label>
            {list.data && <small className="rt-field__hint" id="rt-eqp-provider-h">{list.data.onPage ? c.onPage : c.any}</small>}
            {error.field && <p className="rt-q__err" id="rt-eqp-provider-e"><span className="rt-sr">Error: </span>{error.field}</p>}
            {list.error ? <ErrorState inCard onRetry={() => list.refetch()} /> : (
              <CatalogueDropdown className="rt-field-dd" id="rt-eqp-provider" label={c.provider} placeholder={c.choose} searchable={(list.data?.providers.length ?? 0) > 8} searchPlaceholder={c.search} clearable={false} openOnHover={false}
                options={(list.data?.providers ?? []).map((p) => ({ value: p.id, label: p.city ? `${p.name}, ${p.city}` : p.name }))} value={providerId} onChange={setProviderId} disabled={list.isLoading} invalid={Boolean(error.field)}
                describedBy={[list.data && "rt-eqp-provider-h", error.field && "rt-eqp-provider-e"].filter(Boolean).join(" ") || undefined} />
            )}
          </div>
          {e.note && <p className="rt-acc__notice -warn">{c.note}</p>}
          <div className="rt-acc__actions">
            <button type="submit" className="button -md -purple-1 text-white" disabled={pass.isPending || list.isLoading} aria-busy={pass.isPending || undefined}>{pass.isPending ? "Passing…" : c.confirm}</button>
            <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={close} disabled={pass.isPending}>Cancel</button>
          </div>
        </form>
      </Sheet>
    </section>
  );
}
