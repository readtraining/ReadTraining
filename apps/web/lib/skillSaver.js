// Skill Saver, the learner loyalty programme, as the website shows it. The numbers are an admin's (Admin › Financial settings,
// API content.skillSaver; lib/skillSaverServer.js loads them on the server) and the rules and level maths are shared with the
// API (@readtraining/permissions), so the pages, the basket and the checkout can never show different numbers. A learner's own
// level is worked out on the server from their real completed courses (API me.skillSaver); the browser only shows it.
import { SKILL_SAVER_DEFAULTS } from "@readtraining/permissions";

export const yearsText = (n) => (n === 1 ? "1 year" : `${n} years`);

/** The three levels as the pages word them, from the settings (the defaults until they have loaded). */
export function saverLevels(settings = SKILL_SAVER_DEFAULTS) {
  const [a, b, c] = settings.levels;
  const rule = (l) => `Complete ${l.courses} courses in ${yearsText(l.years)}`;
  return [
    { level: 1, discount: a.percent, upTo: true, rule: "Sign in to your ReadTraining account" },
    { level: 2, discount: b.percent, courses: b.courses, years: b.years, rule: rule(b) },
    { level: 3, discount: c.percent, courses: c.courses, years: c.years, rule: rule(c) },
  ];
}

/** A level's discount in words: "Up to 10% off", "15% off", or "No discount" for a level at 0% (never "0% off"). */
export const offText = (l) => (l.discount > 0 ? `${l.upTo ? "Up to " : ""}${l.discount}% off` : "No discount");

/** A learner's status from the API (me.skillSaver) in the shape the level frame shows. */
export const displayStatus = (s) => ({
  level: s.level,
  discount: s.percent,
  upTo: s.level === 1,
  next: s.next && { level: s.next.level, discount: s.next.percent, courses: s.next.courses, years: s.next.years, have: s.next.have },
});
