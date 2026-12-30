"use server";

import { updateTag } from "next/cache";
import { getAdminAccess } from "@/lib/adminAccess";

// After an admin changes the catalogue's one list, the site's saved copies (lib/taxonomyServer.js, tag "taxonomy", and the menus' catalogue.nav, tag "courses") are marked
// out of date, so the filters and menus pick the change up within seconds (Next refreshes it in the background on the next
// page views) instead of within 5 minutes. Only for admins who can
// change the catalogue; the change itself is checked and saved by the API.
export async function refreshCatalogueList() {
  const admin = await getAdminAccess();
  if (!admin?.permissions?.includes("catalogue")) return { ok: false };
  updateTag("taxonomy");
  updateTag("courses");
  return { ok: true };
}

// The same for the site's editable content (lib/siteContentServer.js, tag "content"), after an admin saves some.
export async function refreshSiteContent() {
  const admin = await getAdminAccess();
  if (!admin?.permissions?.includes("content")) return { ok: false };
  updateTag("content");
  return { ok: true };
}

// The same for the public catalogue (lib/catalogueServer.js, tag "courses"), after an admin decides on a course or saves a
// shared course page, so the change shows on the site at once instead of within a minute.
export async function refreshCourses() {
  const admin = await getAdminAccess();
  if (!admin?.permissions?.some((p) => p === "approve" || p === "catalogue")) return { ok: false };
  updateTag("courses");
  return { ok: true };
}

// The same for Skill Saver's settings (lib/skillSaverServer.js, tag "skill-saver") and the catalogue's badges (tag "courses"),
// after an admin changes them in Financial settings.
export async function refreshSkillSaver() {
  const admin = await getAdminAccess();
  if (!admin?.permissions?.includes("finance.settings")) return { ok: false };
  updateTag("skill-saver");
  updateTag("courses");
  return { ok: true };
}

// The same for the customer reviews (lib/siteReviewsServer.js, tag "reviews"), after an admin adds, changes, publishes or
// hides one.
export async function refreshReviews() {
  const admin = await getAdminAccess();
  if (!admin?.permissions?.includes("content")) return { ok: false };
  updateTag("reviews");
  return { ok: true };
}
