import React from "react";
import { notFound, permanentRedirect } from "next/navigation";
import Preloader from "@/components/common/Preloader";
import HomeHeader from "@/components/home/HomeHeader";
import HomeHelp from "@/components/home/HomeHelp";
import HomeFooter from "@/components/home/HomeFooter";
import MarketingHero from "@/components/marketing/MarketingHero";
import FaqSection from "@/components/marketing/FaqSection";
import NotesSection from "@/components/marketing/NotesSection";
import SubjectFacts from "@/components/testPrep/subject/SubjectFacts";
import ProviderAbout from "@/components/providers/ProviderAbout";
import ProviderCourses from "@/components/providers/ProviderCourses";

import { providerPages } from "@/data/providers";
import { PROVIDERS_HREF, fillName, joinList, providerHref, toProviderPage } from "@/lib/providers";
import { getPublicProvider } from "@/lib/publicProvider";
import { abs, breadcrumbLd, jsonLd, pageMetadata } from "@/lib/seo";
import { loadTaxonomy } from "@/lib/taxonomyServer";
import { EmptyState } from "@/components/states/States";
import { plainText } from "@/lib/richText";

// A provider (/providers/<slug>), in the marketing-page language of /about-us: centred dark hero with the provider's key facts on
// its edge > about (with the details card) > its courses as cards (lavender) > its booking terms and the shared policies > need
// help > footer. From the API (organisations.providerProfile, lib/publicProvider.js): the provider's own words, logo and terms,
// and the facts worked out from its live courses (lib/providers.js); copy: data/providers.js. A provider has its profile from the
// moment it's created: until it is approved, or while it has neither an about text nor a live course, the page says plainly what
// it hasn't added yet, and stays out of search engines until it's approved.

// a provider with something to show: approved, with an about text or a live course
const ready = (r) => r.approved && (r.bio || r.headline || r.courses.length > 0);

export async function generateMetadata(props) {
  await loadTaxonomy(); // catalogue names (categories, methods) on the server
  const { slug } = await props.params;
  const r = await getPublicProvider(slug);
  if (!r) return { title: "Provider not found | ReadTraining" };
  if (!ready(r)) return pageMetadata({ title: `${r.name} | Training courses on ReadTraining`, description: fillName(providerPages.newProvider.lead, r.name), path: `${PROVIDERS_HREF}/${r.slug}`, noindex: !r.approved });
  const p = toProviderPage(r);
  return pageMetadata({
    title: `${p.name} | Training courses on ReadTraining`,
    description: p.headline || `Book ${joinList(p.subjects.slice(0, 3))} courses from ${p.name}, an approved training provider${p.city ? ` based in ${p.city}` : ""}.`,
    path: p.href,
  });
}

export default async function ProviderPage(props) {
  await loadTaxonomy(); // catalogue names (categories, methods) on the server
  const { slug } = await props.params;
  // a provider's address is in lower case: /providers/APEX-… goes to /providers/apex-…
  if (slug !== slug.toLowerCase()) permanentRedirect(providerHref(slug.toLowerCase()));
  const r = await getPublicProvider(slug);
  if (!r) notFound();
  if (!ready(r)) return <NewProviderPage provider={r} />;
  const p = toProviderPage(r);
  const d = providerPages.detail;

  const lead = p.headline || (p.subjects.length ? `Book ${joinList(p.subjects.slice(0, 3))} courses from ${p.name}${p.city ? `, based in ${p.city}` : ""}.` : `Training courses from ${p.name}.`);
  const hero = {
    eyebrow: d.eyebrow,
    title: [p.name],
    lead,
    primary: { label: "View courses", href: "#rt-prov-courses" },
    secondary: { label: "All providers", href: PROVIDERS_HREF },
  };
  const facts = [
    { icon: "icon-book", value: p.courses.length, label: p.courses.length === 1 ? "Course" : "Courses" },
    { icon: "icon-graduate-cap", value: p.subjects.length, label: p.subjects.length === 1 ? "Subject" : "Subjects" },
    { icon: "icon-online-learning-4", value: p.modes.length, label: p.modes.length === 1 ? "Way to learn" : "Ways to learn" },
    { icon: "icon-global-search", value: p.cities.length, label: p.cities.length === 1 ? "Venue city" : "Venue cities" },
  ];
  const crumbs = [{ label: "Home", href: "/" }, { label: "Listed training providers", href: PROVIDERS_HREF }, { label: p.name }];
  const orgLd = { "@context": "https://schema.org", "@type": "EducationalOrganization", name: p.name, url: abs(p.href), description: plainText(p.about) || lead, areaServed: "GB", ...(p.socials.length ? { sameAs: p.socials.map((s) => s.url) } : {}), ...(p.city ? { address: { "@type": "PostalAddress", addressLocality: p.city, addressCountry: "GB" } } : {}), ...(p.logoUrl ? { logo: p.logoUrl } : {}) };

  return (
    <div className="main-content rt-home fb-page rt-tpage rt-prov-page">
      <a href="#rt-prov-main" className="rt-skip">Skip to main content</a>
      <Preloader />
      <HomeHeader />
      <div className="content-wrapper js-content-wrapper">
        <main id="rt-prov-main" tabIndex={-1}>
          <MarketingHero hero={hero} />
          <div className="container">
            <SubjectFacts facts={facts} />
          </div>
          <ProviderAbout provider={p} copy={{ ...d.about, title: fillName(d.about.title, p.name), badge: d.badge }} />
          {p.courses.length > 0 ? (
            <ProviderCourses courses={p.courses} copy={d.courses} text={fillName(d.courses.text, p.name)} />
          ) : (
            <div className="container rt-prov-new">
              <EmptyState title={providerPages.newProvider.courses.title} text={fillName(providerPages.newProvider.courses.text, p.name)} action={providerPages.newProvider.courses.action} />
            </div>
          )}
          {p.faqs?.length > 0 && (
            <FaqSection
              compact
              eyebrow={d.faqs.eyebrow}
              title={fillName(d.faqs.title, p.name)}
              text={fillName(d.faqs.text, p.name)}
              items={p.faqs.map((f) => ({ q: f.question, a: f.answer, plain: true }))}
              idPrefix="prov-faq"
            />
          )}
          <NotesSection
            compact
            eyebrow={d.policies.eyebrow}
            title={d.policies.title}
            text={fillName(d.policies.text, p.name)}
            groups={termsGroups(d, p)}
            id="terms"
          />
        </main>
        <HomeHelp />
        <HomeFooter />
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbLd(crumbs, p.href)) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(orgLd) }} />
    </div>
  );
}

// The profile of a provider that has just joined: its name, and plainly what it hasn't added yet (about, courses); the shared
// terms and policies apply to it as to every provider.
function NewProviderPage({ provider }) {
  const n = providerPages.newProvider;
  const d = providerPages.detail;
  const href = `${PROVIDERS_HREF}/${provider.slug}`;
  const hero = {
    eyebrow: provider.approved ? d.eyebrow : n.eyebrow,
    title: [provider.name],
    lead: fillName(n.lead, provider.name),
    primary: n.primary,
    secondary: { label: "All providers", href: PROVIDERS_HREF },
  };
  const crumbs = [{ label: "Home", href: "/" }, { label: "Listed training providers", href: PROVIDERS_HREF }, { label: provider.name }];
  return (
    <div className="main-content rt-home fb-page rt-tpage rt-prov-page">
      <a href="#rt-prov-main" className="rt-skip">Skip to main content</a>
      <Preloader />
      <HomeHeader />
      <div className="content-wrapper js-content-wrapper">
        <main id="rt-prov-main" tabIndex={-1}>
          <MarketingHero hero={hero} />
          <div className="container rt-prov-new">
            <EmptyState title={fillName(n.about.title, provider.name)} text={fillName(n.about.text, provider.name)} />
            <EmptyState title={n.courses.title} text={fillName(n.courses.text, provider.name)} action={n.courses.action} />
          </div>
          <NotesSection compact eyebrow={d.policies.eyebrow} title={d.policies.title} text={fillName(d.policies.text, provider.name)} groups={termsGroups(d, provider)} id="terms" />
        </main>
        <HomeHelp />
        <HomeFooter />
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbLd(crumbs, href)) }} />
    </div>
  );
}

// "Terms and policies" (#terms, where the checkout's terms sentence links, M4-25): the provider's own terms first (as it typed them,
// with its bold words and bullet lists, never links), then ReadTraining's policies for every booking. A provider with no terms of
// its own says plainly that ReadTraining's terms apply to bookings with it; once it saves its own, those show here instead.
function termsGroups(d, p) {
  const own = [
    p.cancellationPolicy?.trim() && { q: "Cancellation and refund policy", a: p.cancellationPolicy, formatted: true },
    p.bookingTerms?.trim() && { q: "Booking terms", a: p.bookingTerms, formatted: true },
  ].filter(Boolean);
  const theirs = own.length ? own : [{ q: d.policies.noOwn.q, a: fillName(d.policies.noOwn.a, p.name) }];
  return [{ title: fillName(d.policies.own, p.name), items: theirs, long: own.length > 0 }, { title: d.policies.shared, items: d.policies.items }];
}
