import React from "react";
import CheckoutHeader from "@/components/checkout/CheckoutHeader";
import CheckoutFooter from "@/components/checkout/CheckoutFooter";
import DateChoicePage from "@/components/checkout/DateChoicePage";
import { dateChoice as copy } from "@/data/dateChoice";
import { pageMetadata } from "@/lib/seo";

// A cancelled date's choice page (M5-41): /booking/choice/<RT-ref>?k=<choice code>. Personal (opened with its code), so kept out of
// search and robots.txt, and never cached: the page reads the booking from the API in the browser (checkout.dateChoice.view).
export const metadata = { ...pageMetadata({ title: `${copy.meta.title} | ReadTraining`, description: copy.meta.description, path: "/booking", noindex: true }), title: undefined };
export const dynamic = "force-dynamic";

export default async function DateChoiceRoute({ params }) {
  const { ref } = await params;
  return (
    <div className="main-content rt-home fb-page rt-bk-page rt-ck-page">
      <a href="#rt-ck-main" className="rt-skip">Skip to main content</a>
      <CheckoutHeader />
      <main id="rt-ck-main" tabIndex={-1}>
        <DateChoicePage refParam={ref} />
      </main>
      <CheckoutFooter />
    </div>
  );
}
