import React from "react";
import ProviderShell from "@/components/providerWorkspace/ProviderShell";
import ProviderLearner, { LearnerTitle } from "@/components/providerWorkspace/ProviderLearner";
import ProviderSampleLearner, { LearnerTitle as SampleLearnerTitle } from "@/components/providerWorkspace/ProviderSampleLearner";
import { pw } from "@/data/providerWorkspace";
import { pageMetadata } from "@/lib/seo";

// Provider workspace: one learner. A real one's address holds one of their booking rows (a uuid; API provider.learners.get,
// M4-35), never their email; any other is one of the demo records the sample pages link to, shown as before with its Demo tag.
// Private, so kept out of search.
const p = pw.pages.learner;
const REAL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function generateMetadata(props) {
  const { id } = await props.params;
  return pageMetadata({ title: `${p.title} | ${pw.title}`, description: pw.pages.learners.lead, path: `/provider/learners/${id}`, noindex: true });
}

export default async function Page(props) {
  const { id } = await props.params;
  const real = REAL.test(id);
  return (
    <ProviderShell demo={real ? false : pw.demo.learners} current="learners" title={real ? <LearnerTitle learnerId={id} fallback={p.title} /> : <SampleLearnerTitle learnerId={id} fallback={p.title} />} back={{ label: "Learners", href: "/provider/learners" }}>
      {real ? <ProviderLearner learnerId={id} /> : <ProviderSampleLearner learnerId={id} />}
    </ProviderShell>
  );
}
