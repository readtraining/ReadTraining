import React from "react";
import CheckoutHeader from "@/components/checkout/CheckoutHeader";
import CheckoutFooter from "@/components/checkout/CheckoutFooter";
import PayLinkPage from "@/components/checkout/PayLinkPage";
import { payLink as copy } from "@/data/payLink";
import { pageMetadata } from "@/lib/seo";

// A payment link's pay page (M5-38): /pay/<BK-ref>?k=<pay code>. Personal (opened with its pay code), so kept out of search and
// robots.txt, and never cached: the page reads the booking from the API in the browser (checkout.payLink.view, marked no-store).
export const metadata = { ...pageMetadata({ title: `${copy.meta.title} | ReadTraining`, description: copy.meta.description, path: "/pay", noindex: true }), title: undefined };
export const dynamic = "force-dynamic";

export default async function PayPage({ params }) {
  const { ref } = await params;
  return (
    <div className="main-content rt-home fb-page rt-bk-page rt-ck-page">
      <a href="#rt-ck-main" className="rt-skip">Skip to main content</a>
      <CheckoutHeader />
      <main id="rt-ck-main" tabIndex={-1}>
        <PayLinkPage refParam={ref} />
      </main>
      <CheckoutFooter />
    </div>
  );
}
