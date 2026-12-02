"use client";

import { DraftsPrivateNote } from "./providerParts";

import React, { useCallback, useState } from "react";
import Toast from "@/components/courses/Toast";
import { VenuesTab } from "./SettingsProfile";

// Venues (/provider/venues): search, each venue with its linked courses, add, edit, archive (VenuesTab).
// A provider our team hasn't approved yet adds its venues too: they stay private (DraftsPrivateNote).
export default function ProviderVenues() {
  const [toast, setToast] = useState(null);
  const say = useCallback((message, { error = false } = {}) => setToast({ message, error }), []);
  return (
    <div className="rt-acc__stack">
      <DraftsPrivateNote />
      <VenuesTab say={say} />
      <Toast toast={toast} onDone={() => setToast(null)} />
    </div>
  );
}
