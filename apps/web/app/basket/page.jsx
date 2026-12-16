import React from "react";
import { unstable_rethrow } from "next/navigation";
import Preloader from "@/components/common/Preloader";
import HomeHeader from "@/components/home/HomeHeader";
import HomeHelp from "@/components/home/HomeHelp";
import HomeFooter from "@/components/home/HomeFooter";
import BasketPage from "@/components/basket/BasketPage";
import { toCourseCard } from "@/lib/courses";
import { loadCatalogue } from "@/lib/catalogueServer";
import { pageMetadata } from "@/lib/seo";
import { BASKET_HREF } from "@/lib/routes";
import { loadTaxonomy } from "@/lib/taxonomyServer";

// The course basket (/basket, where every "Add to basket" and the header's basket lead): our header and footer, the
// title and booking steps, the lines beside the order summary, more courses, need help.
// Components: components/basket; rules and copy: lib/basket.js and data/basket.js.

export const metadata = pageMetadata({ title: "Your basket | ReadTraining", description: "Review the courses and dates in your basket before you pay.", path: BASKET_HREF, noindex: true });

// "You might also like" is a nice-to-have: when the catalogue can't be read (the API slow or down), the basket still opens, without
// suggestions. The basket itself is in the browser and prices itself from the server (lib/useQuote.js).
const optional = (load, empty) =>
  load().catch((e) => {
    unstable_rethrow(e);
    return empty;
  });

export default async function CourseCartPage() {
  // the most popular live courses (they come most popular first), with the catalogue's names; the page leaves out any already in the
  // basket. Not awaited: the basket shows at once, and the suggestions follow when they arrive (a slow API never holds it up)
  const recommended = Promise.all([optional(loadTaxonomy, null), optional(loadCatalogue, [])]).then(([, courses]) => courses.slice(0, 8).map(toCourseCard));
  return (
    <div className="main-content rt-home fb-page rt-bk-page">
      <a href="#rt-bk-main" className="rt-skip">Skip to main content</a>
      <Preloader />
      <HomeHeader />
      <div className="content-wrapper js-content-wrapper">
        <main id="rt-bk-main" tabIndex={-1}>
          <BasketPage recommended={recommended} />
        </main>
        <HomeHelp />
        <HomeFooter />
      </div>
    </div>
  );
}
