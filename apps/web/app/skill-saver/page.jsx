import React from "react";
import Preloader from "@/components/common/Preloader";
import HomeHeader from "@/components/home/HomeHeader";
import HomeHelp from "@/components/home/HomeHelp";
import HomeFooter from "@/components/home/HomeFooter";
import StepsSection from "@/components/marketing/StepsSection";
import FaqSection from "@/components/marketing/FaqSection";
import CtaBand from "@/components/marketing/CtaBand";
import SkillSaverHero from "@/components/skillSaver/SkillSaverHero";
import SaverStatus from "@/components/skillSaver/SaverStatus";
import SaverLevels from "@/components/skillSaver/SaverLevels";
import SaverProgress from "@/components/skillSaver/SaverProgress";
import SaverPaused from "@/components/skillSaver/SaverPaused";
import { SKILL_SAVER_PATH, skillSaverLearner } from "@/data/skillSaverLearner";
import { saverLevels } from "@/lib/skillSaver";
import { loadSkillSaver } from "@/lib/skillSaverServer";
import { breadcrumbLd, faqPageLd, jsonLd, pageMetadata } from "@/lib/seo";
import { getServerClaims } from "@/lib/supabase/server";
import { faqItems } from "@/lib/siteContent";
import { loadSiteContent } from "@/lib/siteContentServer";

// Skill Saver Programme for learners (/skill-saver), the footer's "Skill Saver Programme", in the Provider Skill Saver page
// language: masthead with an example learner level > how it works > the three levels (lavender) > your own level beside the
// rules (signed in) or a sign-in prompt > FAQs > call to action > need help > footer. Copy: data/skillSaverLearner.js.
// Who is signed in is read on the server (proxy.js refreshes the session first), so the hero's buttons arrive right with no
// flash: signed out "Create a free account" and "See the levels", signed in "Find a course" and "See your level".
// The levels' numbers are an admin's (Admin › Financial settings, loaded on the server: lib/skillSaverServer.js); while the
// programme is turned off, the page says so under the masthead.

const crumbs = [{ label: "Home", href: "/" }, { label: "Skill Saver Programme" }];

export async function generateMetadata() {
  const settings = await loadSkillSaver();
  const s = skillSaverLearner(saverLevels(settings), settings.minPence);
  return pageMetadata({ title: s.title, description: s.description, path: SKILL_SAVER_PATH });
}

export default async function SkillSaverLearnerPage() {
  const [settings] = await Promise.all([loadSkillSaver(), loadSiteContent()]);
  const levels = saverLevels(settings);
  const s = skillSaverLearner(levels, settings.minPence);
  // the hero's example learner: Level 2, part way to Level 3
  const ex = s.hero.example;
  // part way to Level 3, whatever the admin set: never more courses done than Level 3 needs, less one
  const exampleStatus = { ...levels[ex.level - 1], next: { ...levels[ex.level], have: Math.max(0, Math.min(ex.have, levels[ex.level].courses - 1)) } };
  const faq = faqItems("skill-saver", s.faq.items);
  const claims = await getServerClaims();
  const person = claims ? { firstName: claims.user_metadata?.first_name || "" } : null;
  const [primary, secondary] = person ? s.hero.signedIn : [s.hero.primary, s.hero.secondary];

  return (
    <div className="main-content rt-home fb-page rt-ss-page">
      <a href="#rt-sv-main" className="rt-skip">Skip to main content</a>
      <Preloader />
      <HomeHeader />
      <div className="content-wrapper js-content-wrapper overflow-hidden">
        <main id="rt-sv-main" tabIndex={-1}>
          <SkillSaverHero
            hero={{ ...s.hero, primary, secondary }}
            id="rt-sv-hero"
            visual={<SaverStatus title={ex.frame} greeting={`Hi ${ex.name}, here's your level`} status={exampleStatus} levels={levels} />}
            float={s.hero.float}
          />
          {!settings.on && <SaverPaused />}
          <StepsSection workflow={s.steps} />
          <SaverLevels levels={s.levels} items={levels} />
          <SaverProgress progress={s.progress} initialPerson={person} levels={levels} />
          <FaqSection eyebrow={s.faq.eyebrow} title={s.faq.title} items={faq} idPrefix="sv-faq" className="layout-pt-lg layout-pb-lg bg-light-4" />
          <div className="layout-pt-lg">
            <CtaBand cta={s.cta} id="rt-sv-cta-h" />
          </div>
        </main>
        <HomeHelp />
        <HomeFooter />
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbLd(crumbs, SKILL_SAVER_PATH)) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(faqPageLd(faq)) }} />
    </div>
  );
}
