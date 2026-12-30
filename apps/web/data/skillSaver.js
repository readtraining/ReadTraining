import { yearsText } from "@/lib/skillSaver";

// Provider Skill Saver (/provider-skill-saver). The programme's rules follow Hurak's Skill Saver pages (hurak.com/skill-saver,
// /provider-loyalty-page): the learner levels, levels kept for life and cancelled courses not counting
// (/skill-saver FAQs), and the discount being funded by the marketplace reducing its commission (provider terms, section 2).
// The layout and wording are ours. Draft until confirmed: the expected averages and the learner behaviour figures (the client
// gives them without a source) and the opt-out answer (the client's FAQ asks it but publishes no answer).

const JOIN = { label: "Join Skill Saver", href: "/provider/onboarding" }; // as "Become a provider": log in, then provider details
// the levels' numbers are an admin's (Admin › Financial settings): `levels` is lib/skillSaver.js saverLevels(settings), shared with
// the learner page (/skill-saver). Level 1 may be 0%: the copy then says it gives no discount, never "0%".
const pct = (l) => `${l.discount}%`;

export const skillSaver = (levels, minPence = 0) => {
  const [L1, L2, L3] = levels;
  return {
    title: "Provider Skill Saver | ReadTraining for training providers",
    description: "Skill Saver puts your courses in front of loyal ReadTraining learners. Discounts are applied automatically and funded from our commission, so your price stays the same.",
    hero: {
      eyebrow: "For training providers",
      title: "Reach learners who keep coming back.",
      text: "Skill Saver is our loyalty programme for training providers. Your courses carry the Skill Saver badge, loyal learners get a discount for their level, and we fund it from our commission.",
      primary: JOIN,
      secondary: { label: "See the learner levels", href: "#rt-ss-levels" },
      points: ["Free to join", "Discount funded from our commission", "Applied automatically"],
      other: { text: "Booking a course?", label: "See Skill Saver for learners", href: "/skill-saver" },
      listing: {
        frame: "Course listing · Learner view",
        course: "Door Supervisor Course",
        meta: "Northstar Training · Classroom · London",
        badge: "Skill Saver",
        price: 240,
        level: 2,
        foot: { title: "Your payout", text: "Worked out on your full listed price" },
      },
    },
    steps: {
      eyebrow: "How it works",
      title: "Four steps. No extra admin.",
      text: "Turn it on for your courses and Skill Saver runs on its own. Learners see their discount at checkout and you are paid as normal.",
      steps: [
        { title: "Include your courses", text: "Sign up or log in, then tick Include in Skill Saver on each course you want in it.", icon: "icon-person-2" },
        { title: "Get the badge", text: "The courses you include carry the Skill Saver badge across the marketplace.", icon: "icon-star" },
        { title: "Learners save", text: "A learner's level discount is applied automatically when they book.", icon: "icon-basket" },
        { title: "You're paid as normal", text: "We fund the discount from our commission, so your price stays the same.", icon: "icon-check" },
      ],
    },
    levels: {
      eyebrow: "Learner levels",
      title: "Meet your Skill Savers.",
      text: "Learners move up a level as they complete courses on ReadTraining. The higher the level, the bigger their discount and the more loyal they are.",
      points: ["Only completed courses count towards a level", "Learners keep their level for life", "The discount is set by the level, not by you"],
      frame: "Skill Saver levels",
      items: [
        { level: 1, discount: L1.discount > 0 ? pct(L1) : null, upTo: true, who: "Every learner with a ReadTraining account", note: "The starting level. Learners join it as soon as they sign in.", stats: [] },
        {
          level: 2, discount: L2.discount > 0 ? pct(L2) : null, who: `Learners who have completed ${L2.courses} courses in ${yearsText(L2.years)}`,
          stats: [{ label: "Less likely to cancel", value: 10 }, { label: "More likely to leave a review", value: 20 }],
        },
        {
          level: 3, discount: L3.discount > 0 ? pct(L3) : null, who: `Learners who have completed ${L3.courses} courses in ${yearsText(L3.years)}`, note: "The most likely to book a Skill Saver course.",
          stats: [{ label: "Less likely to cancel", value: 25 }, { label: "More likely to leave a review", value: 40 }, { label: "More likely to share a good experience", value: 70 }],
        },
      ],
    },
    funding: {
      eyebrow: "Who pays the discount",
      title: "Your price stays. Your payout stays.",
      text: "When a Skill Saver learner books, ReadTraining funds their discount by reducing its own commission. You list your normal price and it counts in full.",
      points: [
        { title: "We fund it", text: "The discount comes out of our commission, not your course fee." },
        { title: "It's automatic", text: "Learners see their level price at checkout. There is nothing to set up per booking." },
        { title: "Paid as usual", text: "Your payout is worked out on your full listed price and paid on the 28th." },
      ],
      cta: JOIN,
      example: { label: "One booking, three learners", course: "Door Supervisor Course", price: 240, discounts: levels.map((l) => l.discount), note: "Standard marketplace fee and transaction charges apply as on any booking." },
    },
    // the level discounts as the admin sets them (Admin › Financial settings), never made-up averages: the figures here had no
    // source, and UK law bans claims that can't be shown to be true (decided 10 Dec). A level at 0% is left out; none, no section.
    results: {
      eyebrow: "The discounts",
      title: "What your learners save.",
      text: "Set by ReadTraining for the whole programme and paid from our commission, never your course fee:",
      items: levels.map((l, i) => ({ value: pct(l), label: `off for Level ${i + 1} learners`, on: l.discount > 0 })).filter((x) => x.on),
    },
    faq: {
      eyebrow: "Questions providers ask",
      title: "Skill Saver questions.",
      items: [
        { q: "How do I join Skill Saver?", a: "Select Join Skill Saver, then sign up or log in to your provider account. Skill Saver is chosen course by course: tick Include in Skill Saver when you create a course, or in its Price step. While the programme is running, the courses you include carry the Skill Saver badge." },
        { q: "Who pays for the learner's discount?", a: "We do. ReadTraining funds Skill Saver discounts by reducing its own commission, so the price you list counts in full." },
        { q: "Can I choose the amount my course is discounted by?", a: `No. The discount is set by the learner's level: ${L1.discount > 0 ? `up to ${pct(L1)}` : "nothing"} at Level 1, ${L2.discount > 0 ? pct(L2) : "nothing"} at Level 2 and ${L3.discount > 0 ? pct(L3) : "nothing"} at Level 3. It is applied automatically at checkout.` },
        { q: "How does a learner reach a higher level?", a: `By completing courses: ${L2.courses} courses in ${yearsText(L2.years)} for Level 2 and ${L3.courses} courses in ${yearsText(L3.years)} for Level 3. Cancelled courses do not count${minPence > 0 ? `, nor courses under £${minPence / 100}` : ""}, and learners keep a level once they reach it.` },
        { q: "Can I opt out if I change my mind?", a: "Yes. Untick “Include this course in the Skill Saver loyalty programme” in the course’s Price step, and the badge comes off straight away." },
      ],
    },
    cta: {
      title: "Ready to reach loyal learners?",
      text: "Join Skill Saver and put your courses in front of learners who book again and again.",
      primary: JOIN,
      secondary: { label: "Talk to us", href: "/contact-us" },
    },
  };
};
