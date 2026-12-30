import React from "react";
import Link from "next/link";
import Preloader from "@/components/common/Preloader";
import HomeHeader from "@/components/home/HomeHeader";
import HomeFooter from "@/components/home/HomeFooter";
import MarketingHero from "@/components/marketing/MarketingHero";
import EnquiryForm from "@/components/enquiry/EnquiryForm";
import { loadCoursePage } from "@/lib/catalogueServer";
import { CATALOGUE_HREF, QUOTE_HREF, coursePath } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { enquiryFrom } from "@/lib/enquiries";
import { categoryOptions } from "@/lib/taxonomy";
import { loadTaxonomy } from "@/lib/taxonomyServer";
import { TEAM } from "@/lib/teamTraining";

// Team quote (/quote): the Contact page's layout (marketing hero, then how it works beside the form in a frame). Its heading is the
// course page's button (TEAM.cta). The form is EnquiryForm, the same one the course page opens, behind its switch in lib/forms.js.
// A link can fill it in: ?course= (its address or number: the basket, old links), ?about= (a catalogue subject's name: the home
// page's band), ?kind=, ?people= and ?where= (lib/enquiries.js enquiryFrom). Only a real course or subject is ever shown.

const copy = {
  hero: { eyebrow: TEAM.cardTitle, title: [TEAM.cta], lead: "Tell us how many people need training and where, and we’ll put you in touch with the right provider." },
  how: {
    eyebrow: "How it works",
    title: "Training for your whole team",
    text: "One quote for everyone, on our dates or at your workplace.",
    steps: [
      { icon: "icon-person-3", title: "Tell us about your team", text: "How many people, which course and any dates or places that suit you." },
      { icon: "icon-wall-clock", title: "Get your quote", text: "By email or phone, with the price and the dates and places on offer." },
      { icon: "icon-calendar", title: "Book and send your team", text: "Agree the date, and your team gets the details they need." },
    ],
  },
  formTitle: "Your team's details",
};

export const metadata = pageMetadata({
  title: `${TEAM.cta} | ReadTraining`,
  description: "Tell us how many people need training and where, and get a quote for your team.",
  path: QUOTE_HREF,
});

export default async function QuotePage(props) {
  await loadTaxonomy(); // catalogue names (categories, methods) on the server
  const query = (await props.searchParams) || {};
  const course = query.course ? await loadCoursePage(String(query.course)) : null; // a live course, or none
  const subject = !course && typeof query.about === "string" ? categoryOptions().find((c) => c.label.toLowerCase() === query.about.trim().toLowerCase())?.label ?? null : null;
  const topic = course?.title ?? subject;
  const hero = course ? { ...copy.hero, lead: `Training your team on ${course.title}? ${copy.hero.lead}` } : copy.hero;

  return (
    <div className="main-content rt-home fb-page rt-tpage rt-contact-page">
      <a href="#rt-quote-main" className="rt-skip">Skip to main content</a>
      <Preloader />
      <HomeHeader />
      <div className="content-wrapper js-content-wrapper">
        <main id="rt-quote-main" tabIndex={-1}>
          <MarketingHero hero={hero} />
          <section className="fb-section -white" aria-labelledby="rt-quote-how-h">
            <div className="container">
              <div className="fb-split rt-contact__split">
                <div>
                  <div className="rt-eyebrow rt-eyebrow--pill"><span className="rt-eyebrow__dot"></span>{copy.how.eyebrow}</div>
                  <h2 className="fb-title" id="rt-quote-how-h">{copy.how.title}</h2>
                  <p className="fb-lede">{copy.how.text}</p>
                  <ol className="rt-benefits rt-contact__channels">
                    {copy.how.steps.map((x) => (
                      <li key={x.title} className="rt-benefit">
                        <span className="rt-benefit__icon" aria-hidden="true"><i className={`${x.icon} text-16`}></i></span>
                        <div>
                          <h3 className="rt-benefit__title">{x.title}</h3>
                          <p className="rt-benefit__text">{x.text}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
                <div className="fb-frame" id="quote-form">
                  <div className="fb-frame__body rt-contact__form">
                    <h2 className="rt-contact__form-title">{topic ? `${copy.formTitle}: ${topic}` : copy.formTitle}</h2>
                    <EnquiryForm key={`${course?.id ?? ""}|${subject ?? ""}`} course={course ? { id: course.id, title: course.title } : null} about={subject} start={enquiryFrom(query)}>
                      <Link href={course ? coursePath(course.slug) : CATALOGUE_HREF} className="rt-cd__link">{course ? "Back to the course" : "See all courses"}</Link>
                    </EnquiryForm>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </main>
        <HomeFooter />
      </div>
    </div>
  );
}
