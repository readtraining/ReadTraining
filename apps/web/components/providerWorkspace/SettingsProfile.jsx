"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Sheet from "@/components/testPrep/runner/Sheet";
import { api } from "@/lib/trpc/react";
import Link from "next/link";
import { useWorkspace, useWorkspaceLinks } from "@/lib/workspaceContext";
import { useFromLink } from "@/lib/backLink";
import { useProviderAccess } from "@/lib/providerAccess";
import { getSupabase } from "@/lib/supabase/client";
import { errorsFrom, errorText } from "@/lib/useMe";
import { focusFirstError } from "@/lib/focusFirstError";
import { Empty, Pill, RowMenu, Search } from "./providerParts";
import { Confirm, Counter, Field, FormatBox, aria, isUrlOn } from "./settingsForm";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { acceptFor, hintFor, prepareImage, whenLoaded } from "@/lib/images";
import { ErrorState } from "@/components/states/States";
import { Loading } from "./providerParts";
import { HeaderAction } from "@/components/admin/adminParts";

// Settings tabs that use the API: provider information (the name while under review, headline, biography, town, social links), the logo, the terms learners
// see before they book, and the venues used by classroom dates. Every change shows on the public profile and course pages at once.

const useProfile = () => {
  const { organisationId } = useProviderAccess();
  return api.provider.profile.get.useQuery({ organisationId }, { enabled: Boolean(organisationId) });
};

// shows a loading or error state until the profile is in, then the tab with it
function WithProfile({ children }) {
  const q = useProfile();
  if (q.isError) return <ErrorState title="We couldn't load your settings" text="Check your connection, then try again." onRetry={() => q.refetch()} />;
  if (!q.data) return <Loading rows={2} />;
  return children(q.data);
}

// ---- provider information --------------------------------------------------------------------------------------------------


const SOCIAL = [
  { key: "facebook", label: "Facebook", hosts: ["facebook.com"], example: "https://www.facebook.com/yourpage" },
  { key: "linkedin", label: "LinkedIn", hosts: ["linkedin.com"], example: "https://www.linkedin.com/company/yourcompany" },
  { key: "youtube", label: "YouTube", hosts: ["youtube.com"], example: "https://www.youtube.com/@yourchannel" },
];

// Provider information: the logo (saved as soon as it is chosen) above the name, headline, biography, town and social links
export function InfoTab({ say }) {
  return (
    <WithProfile>
      {(p) => (
        <div className="rt-acc__stack">
          <LogoForm profile={p} say={say} />
          <InfoForm profile={p} say={say} />
        </div>
      )}
    </WithProfile>
  );
}

function InfoForm({ profile, say }) {
  const { organisationId, can, staff } = useProviderAccess();
  const router = useRouter();
  const workspace = useWorkspace();
  const utils = api.useUtils();
  const update = api.provider.profile.update.useMutation();
  const [f, setF] = useState({ name: profile.name, headline: profile.headline, bio: profile.bio, city: profile.city, facebook: profile.socials.facebook || "", linkedin: profile.socials.linkedin || "", youtube: profile.socials.youtube || "" });
  const [errors, setErrors] = useState({});
  // what is saved (updated on a save, without waiting for the profile to load again): leaving with changes asks first
  const [savedF, setSavedF] = useState(f);
  const formRef = useRef(null);
  // typing in a field clears its error
  const set = (k) => (e) => { setF((x) => ({ ...x, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: "" })); };
  const locked = !can("provider.profile.edit");
  useUnsavedChanges(!locked && JSON.stringify(f) !== JSON.stringify(savedF));
  // the owner or an admin (ReadTraining staff see the name, never change it)
  const canRename = can("provider.profile.rename");

  const submit = (e) => {
    e.preventDefault();
    const errs = {};
    if (canRename && f.name.trim().length < 2) errs.name = "Enter your company or instructor name.";
    if (!f.headline.trim()) errs.headline = "Enter a headline, like “First aid and fire training across West Yorkshire”.";
    if (!f.bio.trim()) errs.bio = "Write a short biography: who you are and where you train.";
    SOCIAL.forEach((x) => {
      if (f[x.key].trim() && !isUrlOn(f[x.key], x.hosts, { page: true })) errs[x.key] = `Enter the full address of your ${x.label} page, like ${x.example}`;
    });
    setErrors(errs);
    if (Object.keys(errs).length) return focusFirstError(formRef.current);
    update.mutate(
      { organisationId, ...(canRename ? { name: f.name.trim() } : {}), headline: f.headline.trim(), bio: f.bio.trim(), city: f.city.trim() || null, socials: Object.fromEntries(SOCIAL.map((x) => [x.key, f[x.key].trim()])) },
      {
        onSuccess: (r) => {
          setSavedF(f);
          utils.provider.profile.get.invalidate({ organisationId });
          utils.provider.profile.review.invalidate({ organisationId });
          // the name shows in the sidebar and the account menu: at once here, and from the server once it has caught up
          if (r.renamed) {
            workspace?.rename?.(f.name.trim());
            router.refresh();
          }
          say("Provider information saved");
        },
        // (a social link the server refuses comes back under "socials": said above Save, never silently)
        onError: (er) => { const { fields, general } = errorsFrom(er); setErrors({ ...fields, form: general || fields.socials || "" }); },
      },
    );
  };

  return (
    <form className="rt-acc__card rt-q__form rt-pws-set__form" onSubmit={submit} noValidate ref={formRef}>
      {/* name and headline side by side (one under the other on phones), lined up on their boxes; the name's note only for
          someone who can't rename it, saying who can */}
      <div className="rt-pws-set__grid -two">
        <Field required id="rt-set-name" label="Company or instructor name" hint={canRename || staff ? undefined : "The account owner or an admin can change it."} error={errors.name} count={<Counter value={f.name} max={100} />}>
          <input {...aria("rt-set-name", errors.name, !canRename && !staff)} type="text" maxLength={100} autoComplete="organization" value={f.name} onChange={set("name")} disabled={!canRename} />
        </Field>
        <Field required id="rt-set-headline" label="Headline" error={errors.headline} count={<Counter value={f.headline} max={120} />}>
          <input {...aria("rt-set-headline", errors.headline)} type="text" maxLength={120} autoComplete="off" value={f.headline} onChange={set("headline")} disabled={locked} />
        </Field>
      </div>
      <Field required id="rt-set-bio" label="Biography" hint="Who you are, where you train and what makes your courses good. Bold words and bullet points show formatted on your public profile." error={errors.bio} count={<Counter value={f.bio} max={5000} />}>
        <FormatBox {...aria("rt-set-bio", errors.bio, true)} label="the biography" rows={6} maxLength={5000} autoComplete="off" value={f.bio} onChange={(bio) => { setF((x) => ({ ...x, bio })); setErrors((x) => ({ ...x, bio: "" })); }} disabled={locked} />
      </Field>
      <Field id="rt-set-city" label="Town or city" hint="Where you are based, shown on your public profile." error={errors.city}>
        <input {...aria("rt-set-city", errors.city, true)} type="text" maxLength={60} autoComplete="address-level2" value={f.city} onChange={set("city")} disabled={locked} className="rt-pws-set__short" />
      </Field>
      <fieldset className="rt-pws-set__group">
        <legend>Social media</legend>
        {/* each network's name beside its box, so the group is short and every address still shows in full */}
        <div className="rt-pws-set__grid -rows">
          {SOCIAL.map((x) => (
            <Field key={x.key} id={`rt-set-${x.key}`} label={x.label} error={errors[x.key]} className="rt-pws-set__row">
              <input {...aria(`rt-set-${x.key}`, errors[x.key])} type="url" inputMode="url" autoComplete="url" placeholder={x.example} value={f[x.key]} onChange={set(x.key)} disabled={locked} />
            </Field>
          ))}
        </div>
      </fieldset>
      {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
      <div className="rt-pws-set__foot">
        {!locked && <p className="rt-acc__note">Changes show on your public profile and course pages as soon as you save.</p>}
        {!locked && <button type="submit" className="button -md -purple-1 text-white" disabled={update.isPending} aria-busy={update.isPending || undefined}>{update.isPending ? "Saving…" : "Save"}</button>}
      </div>
    </form>
  );
}

// ---- company logo ----------------------------------------------------------------------------------------------------------

// the rule every picture upload follows (lib/images.js): PNG, JPG or WebP up to 15 MB, made smaller for you, at least 200 × 200

function LogoForm({ profile, say }) {
  const { organisationId, can } = useProviderAccess();
  const utils = api.useUtils();
  const uploadUrl = api.provider.profile.logoUploadUrl.useMutation();
  const setLogo = api.provider.profile.setLogo.useMutation();
  const removeLogo = api.provider.profile.removeLogo.useMutation();
  const workspace = useWorkspace();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // What the box shows: the picture just chosen (from the file itself, at once) or none just removed (null), until the saved logo
  // has loaded in the browser; then the profile's own address. So it never goes blank while the saved copy loads.
  // `local`: { url (the chosen picture, or null once removed), was (the profile's logo when the change started) }
  const [local, setLocal] = useState(null);
  const logoUrl = local ? local.url : profile.logoUrl;
  useEffect(() => {
    if (!local || profile.logoUrl === local.was) return; // the profile hasn't caught up with the change yet
    if (!profile.logoUrl) return void setLocal(null); // removed, and the profile agrees
    let live = true;
    whenLoaded(profile.logoUrl).then(() => {
      if (!live) return;
      if (local.url?.startsWith("blob:")) URL.revokeObjectURL(local.url); // the chosen file's preview isn't needed any more
      setLocal(null); // the saved copy can show now
    });
    return () => {
      live = false;
    };
  }, [profile.logoUrl, local]);
  const fileRef = useRef(null);
  const locked = !can("provider.profile.edit");

  const pick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) upload(file);
  };
  const upload = async (file) => {
    setError("");
    let picture;
    try {
      picture = await prepareImage(file, "logo");
    } catch (err) {
      return setError(err.message);
    }
    const before = local;
    const preview = URL.createObjectURL(picture.blob);
    setLocal({ url: preview, was: profile.logoUrl }); // the chosen logo shows straight away
    setBusy(true);
    try {
      const { path, token } = await uploadUrl.mutateAsync({ organisationId, contentType: picture.type });
      const { error: upError } = await getSupabase().storage.from("course-media").uploadToSignedUrl(path, token, picture.blob, { contentType: picture.type });
      if (upError) throw new Error("The logo didn't upload. Please try again.");
      const saved = await setLogo.mutateAsync({ organisationId, path });
      workspace?.setLogo?.(saved?.logoUrl ?? null); // the sidebar's account card shows it at once
      utils.provider.profile.get.invalidate({ organisationId });
      say("Logo saved", { shown: true });
    } catch (err) {
      setLocal(before);
      URL.revokeObjectURL(preview);
      setError(err?.data ? errorText(err) : err.message || "The logo didn't upload. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const [asking, setAsking] = useState(false); // "Remove your logo?" is open
  const remove = () => {
    setAsking(false);
    setBusy(true);
    removeLogo.mutate({ organisationId }, {
      onSuccess: () => { setLocal({ url: null, was: profile.logoUrl }); workspace?.setLogo?.(null); utils.provider.profile.get.invalidate({ organisationId }); say("Logo removed", { shown: true }); },
      onError: (er) => setError(errorText(er)),
      onSettled: () => setBusy(false),
    });
  };

  // a picture dragged onto the section uploads like one chosen with the button (not while one is uploading, or for a role that
  // can't change it); `over` shows the drop target
  const [over, setOver] = useState(false);
  const canDrop = !locked && !busy;
  const dropProps = canDrop ? {
    onDragOver: (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); setOver(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: (e) => { e.preventDefault(); setOver(false); const file = e.dataTransfer.files?.[0]; if (file) upload(file); },
  } : {};
  const uploading = busy && !removeLogo.isPending;
  const initials = profile.name.split(" ").filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const choose = () => fileRef.current?.click();

  return (
    // "Logo" is the group's title, not a label for the hidden file picker (a label there opened the picker when its word was
    // clicked); the Upload / Replace button opens it, and so do a click on the preview and a picture dropped on the section
    <div className={`rt-acc__card rt-q__form rt-pws-set__form rt-pws-logo${over ? " is-over" : ""}`} role="group" aria-labelledby="rt-set-logo-t" aria-describedby="rt-set-logo-d" aria-busy={busy || undefined} {...dropProps}>
      <div className="rt-field">
        <span id="rt-set-logo-t">Logo</span>
        <p className="rt-field__hint" id="rt-set-logo-d">Shown on your public profile and beside your courses.</p>
      </div>
      {error && <p className="rt-q__err" id="rt-set-logo-e" role="alert"><span className="rt-sr">Error: </span>{error}</p>}
      <div className="rt-pws-logo__row">
        {/* the preview is a second way in for a mouse (the button is the keyboard's): a click opens the picker */}
        <div className={`rt-pws-logo__preview${logoUrl ? " has-logo" : ""}${!locked && !busy ? " is-clickable" : ""}`} onClick={!locked && !busy ? choose : undefined} aria-hidden="true">
          {logoUrl ? <img src={logoUrl} alt="" width={96} height={96} /> : <span className="rt-pws-logo__initials">{initials}</span>}
          {uploading && <span className="rt-pws-logo__busy"><span className="rt-pws-logo__spinner"></span></span>}
          {!locked && !busy && <span className="rt-pws-logo__overlay">{logoUrl ? "Replace" : "Upload"}</span>}
        </div>
        {logoUrl && <span className="rt-sr">Your current logo is shown.</span>}
        <div className="rt-pws-logo__side">
          <input ref={fileRef} id="rt-set-logo" type="file" accept={acceptFor("logo")} className="rt-sr" tabIndex={-1} aria-hidden="true" onChange={pick} />
          {!locked && (
            <>
              <div className="rt-pws-logo__actions">
                <button type="button" className="button -sm -outline-purple-1 text-purple-1" onClick={choose} disabled={busy} aria-describedby="rt-set-logo-h">
                  {uploading ? "Uploading…" : logoUrl ? "Replace logo" : "Upload logo"}
                </button>
                {/* not while a new logo is uploading */}
                {logoUrl && !uploading && (
                  <button type="button" className="rt-pws-logo__remove" onClick={() => setAsking(true)} aria-haspopup="dialog" disabled={busy} aria-busy={removeLogo.isPending || undefined}>
                    {removeLogo.isPending ? "Removing…" : "Remove"}
                  </button>
                )}
              </div>
              <p className="rt-pws-logo__hint" id="rt-set-logo-h">{hintFor("logo")} You can also drop an image here.</p>
            </>
          )}
        </div>
      </div>
      <Confirm danger open={asking} onClose={() => setAsking(false)} title="Remove your logo?" text="It comes off your public profile and course pages, and your initials show instead. You can upload a logo again at any time." confirmLabel="Remove logo" onConfirm={remove} />
    </div>
  );
}

// ---- terms -----------------------------------------------------------------------------------------------------------------

export function TermsTab({ say }) {
  return <WithProfile>{(p) => <TermsForms profile={p} say={say} />}</WithProfile>;
}

// Cancellation policy (required) and booking terms (optional) in one form with one Save, as every Settings tab: it sends only
// what changed, and leaving with either unsaved asks first.
function TermsForms({ profile, say }) {
  const { organisationId, can } = useProviderAccess();
  const utils = api.useUtils();
  const update = api.provider.profile.updateTerms.useMutation();
  const locked = !can("provider.terms.edit");
  const [policy, setPolicy] = useState(profile.cancellationPolicy || "");
  const [terms, setTerms] = useState(profile.bookingTerms || "");
  // what is saved (set on a save, before the profile loads again)
  const [saved, setSaved] = useState({ policy: profile.cancellationPolicy || "", terms: profile.bookingTerms || "" });
  const [errors, setErrors] = useState({});
  const formRef = useRef(null);
  const changed = { policy: policy.trim() !== saved.policy.trim(), terms: terms.trim() !== saved.terms.trim() };
  useUnsavedChanges(!locked && (changed.policy || changed.terms));
  const submit = (e) => {
    e.preventDefault();
    if (!policy.trim()) {
      setErrors({ policy: "Enter your cancellation and refund policy." });
      return focusFirstError(formRef.current);
    }
    setErrors({});
    const sent = { policy: policy.trim(), terms: terms.trim() };
    const patch = { ...(changed.policy ? { cancellationPolicy: sent.policy } : {}), ...(changed.terms ? { bookingTerms: sent.terms || null } : {}) };
    update.mutate(
      { organisationId, ...patch },
      {
        onSuccess: () => {
          setSaved(sent);
          utils.provider.profile.get.invalidate({ organisationId });
          say(changed.policy && changed.terms ? "Cancellation and refund policy and booking terms saved" : changed.policy ? "Cancellation and refund policy saved" : "Booking terms saved");
        },
        onError: (er) => {
          const msg = errorText(er);
          setErrors(changed.policy ? { policy: msg } : { terms: msg });
          focusFirstError(formRef.current);
        },
      },
    );
  };
  return (
    <form className="rt-acc__card rt-q__form rt-pws-set__form" onSubmit={submit} noValidate ref={formRef}>
      <Field required id="rt-set-policy" label="Cancellation and refund policy" hint="When learners can cancel or change dates, and what they get back. Learners see it on your course pages and profile: keep it short, and use Bold for headings and Bullet list for lists." error={errors.policy} count={<Counter value={policy} max={10000} />}>
        <FormatBox {...aria("rt-set-policy", errors.policy, true)} label="the cancellation and refund policy" rows={9} maxLength={10000} autoComplete="off" value={policy} onChange={(v) => { setPolicy(v); if (errors.policy) setErrors({}); }} disabled={locked} />
      </Field>
      <Field id="rt-set-terms" label="Booking terms" hint="Your own terms for learners, if you have them. They sit alongside ReadTraining's booking terms." error={errors.terms} count={<Counter value={terms} max={20000} />}>
        <FormatBox {...aria("rt-set-terms", errors.terms, true)} label="the booking terms" rows={9} maxLength={20000} autoComplete="off" value={terms} onChange={(v) => { setTerms(v); if (errors.terms) setErrors({}); }} disabled={locked} />
      </Field>
      {!locked && (
        <div className="rt-pws-set__foot">
          <span></span>
          <button type="submit" className="button -md -purple-1 text-white" disabled={update.isPending || !(changed.policy || changed.terms)} aria-busy={update.isPending || undefined}>{update.isPending ? "Saving…" : "Save"}</button>
        </div>
      )}
    </form>
  );
}

// ---- venues ----------------------------------------------------------------------------------------------------------------

const POSTCODE = /^[A-Za-z]{1,2}\d[A-Za-z\d]?\s*\d[A-Za-z]{2}$/;

// The places classroom dates are held. Each date picks one; archived venues stay on their past dates but can't be picked again.
// a venue matches a search on its title, address, town or postcode (a postcode with or without its space)
const venueMatches = (v, q) => {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const hay = [v.name, v.street, v.city].join(" ").toLowerCase();
  const pc = (v.postcode || "").toLowerCase();
  return hay.includes(t) || pc.includes(t) || pc.replace(/\s+/g, "").includes(t.replace(/\s+/g, ""));
};

// The Venues page (/provider/venues; also the admin's provider Profile and venues page): search, each venue with its
// linked courses (those with dates there), add, edit, archive or restore (a venue is never deleted).
export function VenuesTab({ say }) {
  const { organisationId, can } = useProviderAccess();
  const links = useWorkspaceLinks();
  const link = useFromLink();
  const [q, setQ] = useState("");
  const utils = api.useUtils();
  const query = api.provider.venues.list.useQuery({ organisationId }, { enabled: Boolean(organisationId) });
  const setActive = api.provider.venues.setActive.useMutation();
  const [editing, setEditing] = useState(undefined); // undefined = closed, null = new, a venue = edit it
  const [archiving, setArchiving] = useState(null);
  const toggleActive = (v) =>
    setActive.mutate({ organisationId, venueId: v.id, active: !v.active }, {
      onSuccess: () => { setArchiving(null); refresh(); say(v.active ? "Venue archived" : "Venue restored"); },
      onError: (e) => { setArchiving(null); say(errorText(e), { error: true }); },
    });
  const edit = can("provider.venues.edit");
  const refresh = () => utils.provider.venues.list.invalidate({ organisationId });

  if (query.isError) return <ErrorState title="We couldn't load your venues" text="Check your connection, then try again." onRetry={() => query.refetch()} />;
  if (!query.data) return <Loading rows={2} />;
  const venues = query.data;
  const shown = venues.filter((v) => venueMatches(v, q));

  return (
    <div className="rt-acc__stack">
      {edit && <HeaderAction><button type="button" className="button -md -purple-1 text-white" onClick={() => setEditing(null)}>Add venue</button></HeaderAction>}
      {venues.length > 0 && <div className="rt-adm-toolbar"><Search value={q} onChange={setQ} label="Search venues" /></div>}
      {venues.length && !shown.length ? (
        <Empty icon="search" title="No venues match your search" action={{ label: "Clear search", onClick: () => setQ("") }} />
      ) : venues.length ? (
        <div className="rt-acc__card">
          <ul className="rt-adm-list">
            {shown.map((v) => (
              <li key={v.id}>
                <div>
                  <b>{v.name}</b>{!v.active && <> <Pill tone="muted">Archived</Pill></>}
                  <small>{[v.street, v.city, v.postcode].filter(Boolean).join(", ")}</small>
                  <small>{v.upcoming ? `${v.upcoming} upcoming ${v.upcoming === 1 ? "date" : "dates"}` : "No upcoming dates"}{v.located ? "" : v.problem ? ` · ${v.problem}${edit ? " Edit the venue to put it right." : ""}` : " · We couldn't check this town yet; we'll try again."}</small>
                  {v.courses.length > 0 && <small>Courses: {v.courses.map((c, n) => <React.Fragment key={c.id}>{n > 0 && ", "}<Link href={link(links.course(c.id))} className="rt-cd__link">{c.title}</Link></React.Fragment>)}</small>}
                </div>
                {edit && (
                  <div className="rt-adm-list__side">
                    {/* archiving takes the venue out of new dates, so it asks first; restoring doesn't (a venue is never deleted) */}
                    <RowMenu label={`Actions for ${v.name}`} items={[
                      { label: "Edit", onClick: () => setEditing(v) },
                      { label: v.active ? "Archive" : "Restore", onClick: () => (setActive.isPending ? null : v.active ? setArchiving(v) : toggleActive(v)) },
                    ]} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : <Empty title="No venues yet" text="Add the places you run classroom courses. Each classroom date picks one." action={edit ? { label: "Add venue", onClick: () => setEditing(null) } : null} />}

      <VenueSheet open={editing !== undefined} venue={editing || null} onClose={() => setEditing(undefined)} onSaved={(r, isNew) => { setEditing(undefined); refresh(); say(r.located ? (isNew ? "Venue added" : "Venue saved") : r.unchecked ? "Venue saved. We couldn't check its town just now; we'll try again." : "Venue saved, but we couldn't find its postcode on the map"); }} />
      <Confirm open={Boolean(archiving)} onClose={() => setArchiving(null)} title="Archive this venue?" text={archiving ? `It won't be offered for new dates; dates already there keep it. You can restore it any time.${archiving.upcoming ? " Turn off bookings on its upcoming dates first." : ""}` : ""} confirmLabel={setActive.isPending ? "Archiving…" : "Archive venue"} busy={setActive.isPending} onConfirm={() => toggleActive(archiving)} />
    </div>
  );
}

function VenueSheet({ open, venue, onClose, onSaved }) {
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => setUnsaved(false), [open]);
  return (
    <Sheet open={open} onClose={onClose} unsaved={unsaved} title={venue ? "Edit venue" : "Add venue"} closeLabel="Close">
      {open && <VenueForm venue={venue} onSaved={onSaved} onDirty={setUnsaved} />}
    </Sheet>
  );
}

// A venue's fields and its Save, checked here as the API checks them. `venue` to edit one (null for a new one); onSaved(result,
// isNew) with the API's { id, located, unchecked }. `inline`: inside another form (Create cohort), so it isn't a <form> of its own: Save is a
// plain button and Enter in a field saves the venue, not the outer form; `idPrefix` keeps its ids apart; onCancel shows Cancel.
export function VenueForm({ venue = null, onSaved, onCancel, onDirty, inline = false, idPrefix = "rt-set-v" }) {
  const { organisationId } = useProviderAccess();
  const save = api.provider.venues.save.useMutation();
  const [f, setF] = useState(() => (venue ? { name: venue.name, street: venue.street, city: venue.city, postcode: venue.postcode || "" } : { name: "", street: "", city: "", postcode: "" }));
  const [errors, setErrors] = useState({});
  const [start] = useState(f);
  const dirty = JSON.stringify(f) !== JSON.stringify(start);
  const moved = Boolean(venue?.upcoming) && ["street", "city", "postcode"].some((k) => f[k].trim() !== start[k].trim());
  useUnsavedChanges(dirty); // typed into but not saved (the form closes once saved)
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]); // tells its pop-up, so closing it asks first
  const ref = useRef(null);
  // typing in a field clears its error
  const set = (k) => (e) => { setF((x) => ({ ...x, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: "" })); };
  const submit = (e) => {
    e?.preventDefault();
    const err = {};
    if (f.name.trim().length < 2) err.name = "Enter the venue name.";
    if (f.street.trim().length < 3) err.street = "Enter the street address.";
    if (f.city.trim().length < 2) err.city = "Enter the town or city.";
    else if (f.city.includes(",")) err.city = "Enter one town or city, without a comma (like Stoke-on-Trent).";
    if (!POSTCODE.test(f.postcode.trim())) err.postcode = "Enter a full UK postcode, like LS1 4DL.";
    setErrors(err);
    if (Object.keys(err).length) return focusFirstError(ref.current);
    save.mutate(
      { organisationId, ...(venue ? { venueId: venue.id, seen: venue.version } : {}), name: f.name.trim(), street: f.street.trim(), city: f.city.trim(), postcode: f.postcode.trim() },
      { onSuccess: (r) => onSaved(r, !venue), onError: (er) => { const { fields, general } = errorsFrom(er); setErrors({ ...fields, form: general }); } },
    );
  };
  // inside another form, Enter in a field saves the venue instead of sending the outer form
  const onKeyDown = inline ? (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); submit(); } } : undefined;
  const id = (k) => `${idPrefix}${k}`;
  const body = (
    <>
      <Field required id={id("n")} label="Venue name" error={errors.name}>
        <input {...aria(id("n"), errors.name)} maxLength={100} autoComplete="organization" placeholder="For example: Northfield Training Centre" value={f.name} onChange={set("name")} />
      </Field>
      <Field required id={id("s")} label="Street address" error={errors.street}>
        <input {...aria(id("s"), errors.street)} maxLength={160} autoComplete="street-address" value={f.street} onChange={set("street")} />
      </Field>
      <div className="rt-pws-course-grid2">
        <Field required id={id("c")} label="Town or city" error={errors.city}>
          <input {...aria(id("c"), errors.city)} maxLength={60} autoComplete="address-level2" value={f.city} onChange={set("city")} />
        </Field>
        <Field required id={id("p")} label="Postcode" error={errors.postcode}>
          <input {...aria(id("p"), errors.postcode, true)} maxLength={8} autoComplete="postal-code" value={f.postcode} onChange={set("postcode")} />
        </Field>
      </div>
      {/* under the row, so the town and postcode labels and boxes line up side by side */}
      <p className="rt-field__hint rt-pws-venueform__hint" id={`${id("p")}-h`}>The postcode puts the venue on the map, so learners can search by distance.</p>
      {/* a venue's address is its dates' address: a change shows on the dates still to run there */}
      {moved && <p className="rt-acc__note">The new address shows on its {venue.upcoming === 1 ? "upcoming date" : `${venue.upcoming} upcoming dates`} too.</p>}
      {errors.form && <p className="rt-q__err" role="alert"><span className="rt-sr">Error: </span>{errors.form}</p>}
      <div className={onCancel ? "rt-pws-venueform__actions" : undefined}>
        <button type={inline ? "button" : "submit"} onClick={inline ? submit : undefined} className={`button -md -purple-1 text-white${onCancel ? "" : " rt-btn-block"}`} disabled={save.isPending} aria-busy={save.isPending || undefined}>{save.isPending ? "Saving…" : "Save venue"}</button>
        {onCancel && <button type="button" className="button -md -outline-purple-1 text-purple-1" onClick={onCancel} disabled={save.isPending}>Cancel</button>}
      </div>
    </>
  );
  return inline ? (
    <div className="rt-q__form rt-pws-venueform" role="group" aria-label="New venue" ref={ref} onKeyDown={onKeyDown}>{body}</div>
  ) : (
    <form className="rt-q__form" noValidate onSubmit={submit} ref={ref}>{body}</form>
  );
}
