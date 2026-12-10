import { AUTH_ROUTES, CATALOGUE_HREF } from "@/lib/routes";
import { yearsText } from "@/lib/skillSaver";

// Skill Saver Programme for learners (/skill-saver, the footer's Resources & company > Skill Saver Programme). The programme's
// functions follow Hurak's Skill Saver page (hurak.com/skill-saver): three levels, the discount applied automatically on courses
// with the Skill Saver badge, levels kept for life, cancelled courses not counting. The layout and wording are ours. The numbers
// are an admin's (Admin › Financial settings; Hurak's 10% / 15% / 20% are only the starting placeholders), so the copy is built
// from them: `levels` is lib/skillSaver.js saverLevels(settings). Level 1 may be 0%: the copy then never says "0% off".
// Not copied: Hurak's hero line "free lifetime access to Level 3 rewards", which contradicts its own level rules.
const SIGN_UP = { label: "Create a free account", href: AUTH_ROUTES.signUp };
const YOUR_LEVEL = { label: "See your level", href: "#rt-sv-progress" }; // signed-in visitors already have an account
export const SKILL_SAVER_PATH = "/skill-saver";

export const skillSaverLearner = (levels, minPence = 0) => {
  const [L1, L2, L3] = levels;
  // the higher levels' discounts that give something, for the copy ("15% and 20% off"): a level at 0% is never quoted
  const higher = [L2, L3].filter((l) => l.discount > 0).map((l) => `${l.discount}%`).join(" and ");
  const start = L1.discount > 0 ? `with up to ${L1.discount}% off Skill Saver courses` : higher ? `and completing courses unlocks up to ${higher} off` : "and completing courses moves you up a level";
  return {
    title: "Skill Saver Programme | ReadTraining",
    description: L1.discount > 0
      ? `Skill Saver is ReadTraining's free loyalty programme. Sign in for up to ${L1.discount}% off${higher ? `, then complete courses to reach ${higher} off` : ""}. Levels are kept for life.`
      : `Skill Saver is ReadTraining's free loyalty programme. Complete courses to move up a level${higher ? ` and reach ${higher} off` : ""}. Levels are kept for life.`,
    hero: {
      eyebrow: "Skill Saver Programme",
      title: "Learn more. Pay less.",
      text: "Skill Saver is our free loyalty programme for learners. Sign in to start at Level 1, complete courses to move up, and your discount comes off automatically when you book a Skill Saver course.",
      primary: SIGN_UP,
      secondary: { label: "See the levels", href: "#rt-sv-levels" },
      signedIn: [{ label: "Find a course", href: CATALOGUE_HREF }, YOUR_LEVEL], // the hero's buttons for someone signed in
      points: ["Free to join", "Levels kept for life", "No codes to enter"],
      float: { title: "Discount applied", text: L2.discount > 0 ? `Level 2 · ${L2.discount}% off` : "Level 2" },
      example: { frame: "Example learner · Skill Saver", name: "Sam", level: 2, have: 4 },
    },
    steps: {
      eyebrow: "How it works",
      title: "Savings made simple.",
      text: "There are no codes to remember. Your level does the work every time you book.",
      steps: [
        { title: "Sign in", text: "Create a free account or log in. You are at Level 1 straight away.", icon: "icon-person-2" },
        { title: "Look for the badge", text: "Courses with the Skill Saver badge include your level discount.", icon: "icon-star" },
        { title: "Book as normal", text: "Your discount is taken off automatically when you book.", icon: "icon-basket" },
        { title: "Complete and level up", text: "Every course you complete counts towards your next level.", icon: "icon-check" },
      ],
    },
    levels: {
      eyebrow: "The levels",
      title: "Three levels. Yours for life.",
      text: "Every course you complete moves you closer to the next level. Once you reach a level, you keep it.",
      cta: { label: "Find a course", href: CATALOGUE_HREF },
    },
    progress: {
      eyebrow: "Your level",
      title: "See where you stand.",
      text: "Your level, your discount and how many courses until the next one, all in one place.",
      rules: [
        "Only completed courses count towards a level",
        "Cancelled courses do not count",
        ...(minPence > 0 ? [`Courses under £${minPence / 100} do not count`] : []),
        "Discounts apply to courses with the Skill Saver badge",
        "You keep a level once you reach it",
      ],
      frame: "Your Skill Saver level",
      signedOut: {
        title: "Sign in to see your level",
        text: `New to ReadTraining? Creating a free account puts you at Level 1, ${start}.`,
        login: { label: "Log in", href: `${AUTH_ROUTES.login}?next=${SKILL_SAVER_PATH}` },
        signUp: SIGN_UP,
      },
      learning: { label: "See my learning", href: "/account/learning" },
      find: { label: "Find a Skill Saver course", href: CATALOGUE_HREF },
    },
    faq: {
      eyebrow: "Questions learners ask",
      title: "Skill Saver questions.",
      items: [
        { q: "How do I claim my discount?", a: "You don't need to do anything. When you book a course with the Skill Saver badge, the discount for your level is taken off automatically." },
        { q: "How many levels are there?", a: `Three. Level 1 when you sign in (${L1.discount > 0 ? `up to ${L1.discount}% off` : "no discount yet"}), Level 2 when you complete ${L2.courses} courses in ${yearsText(L2.years)} (${L2.discount > 0 ? `${L2.discount}% off` : "no discount"}) and Level 3 when you complete ${L3.courses} courses in ${yearsText(L3.years)} (${L3.discount > 0 ? `${L3.discount}% off` : "no discount"}).` },
        { q: "Can I use a coupon as well?", a: "Not on the same course. If you have a coupon too, each course gets whichever takes more off, worked out for you." },
        { q: "Can I lose my level?", a: "No. Once you reach a level, you keep it for life." },
        { q: "What if I cancel a course?", a: `Cancelled courses don't count. A course counts towards your level once you have completed it${minPence > 0 ? `, if it costs £${minPence / 100} or more` : ""}.` },
        { q: "Does it cost anything?", a: "No. Skill Saver is free to join, and ReadTraining pays for the discount, so the course provider's price stays the same." },
      ],
    },
    cta: {
      title: "Start saving on your next course.",
      text: `Your discount comes off automatically on every Skill Saver course. New here? A free account starts you at Level 1, ${start}.`,
      primary: { label: "Find a course", href: CATALOGUE_HREF },
      secondary: YOUR_LEVEL,
    },
  };
};
