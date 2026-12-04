import "server-only";
import { cache } from "react";
import { SKILL_SAVER_DEFAULTS } from "@readtraining/permissions";
import { apiQuery, withLastGood } from "@/lib/apiServer";

// Server side: Skill Saver's settings (API content.skillSaver: on or off, each level's discount and what unlocks it, the default
// for providers' new courses), saved by Next for a minute under the tag "skill-saver". An admin's change marks it out of date
// (app/admin/actions.js refreshSkillSaver), so the pages pick it up within seconds. When the API can't answer, the last settings
// this server had; while the site is built, the defaults. cache(): one request asks once.
export const loadSkillSaver = cache(
  withLastGood(async () => (await apiQuery("content.skillSaver", undefined, { tags: ["skill-saver"], whenBuilding: SKILL_SAVER_DEFAULTS })) ?? SKILL_SAVER_DEFAULTS),
);
