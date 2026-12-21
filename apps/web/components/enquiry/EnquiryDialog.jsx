"use client";

import React, { useState } from "react";
import Sheet from "@/components/testPrep/runner/Sheet";
import { TEAM } from "@/lib/teamTraining";
import EnquiryForm from "./EnquiryForm";

// "Get a team quote" on the course page (M5-29, decided 17 Dec: the form opens on the page itself): the enquiry form in the site's
// pop-up, the course already known and named under the title. Closing over typed answers asks first; not while it is sending.
export default function EnquiryDialog({ open, onClose, course, kind }) {
  const [state, setState] = useState({ dirty: false, busy: false, sent: false });
  const close = () => {
    setState({ dirty: false, busy: false, sent: false });
    onClose();
  };
  return (
    <Sheet open={open} onClose={close} title={TEAM.cta} description={course.title} closeLabel="Close" className="rt-eq-sheet" unsaved={state.dirty} busy={state.busy}>
      <EnquiryForm inCard course={course} start={{ kind }} onState={setState}>
        <button type="button" className="button -md -purple-1 text-white" onClick={close}>Back to the course</button>
      </EnquiryForm>
    </Sheet>
  );
}
