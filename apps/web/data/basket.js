import { CATALOGUE_HREF, CHECKOUT_HREF } from "@/lib/routes";
import { TOPICS } from "@/data/courseTopics";
// The course basket (/basket). The flow and the rules follow the client's current site (Select bundle >
// Review basket > Pay securely, the package chosen with a date sold in packages, the first-aid rule for security courses, the
// delegates counter and the promo code). Our own wording and layout. Draft until confirmed: the first-aid add-on price. A promo
// code is any coupon an admin made (Admin › Coupons); the server checks it and gives its own message (API checkout.quote).

export const basket = {
  title: "Your basket",
  steps: ["Choose a date", "Review basket", "Pay securely"], // the basket is the second
  packageStep: "Choose your package", // the first step's name when a course in the booking comes in packages (lib/basket.js bookingSteps)
  continueLink: { label: "Continue browsing", href: CATALOGUE_HREF },
  checkout: { label: "Proceed to payment", href: CHECKOUT_HREF },
  // what the customer can rely on today (no promise of free date changes: each provider's own terms say what applies, M4-25)
  trust: ["No booking fee", "Approved providers only"],
  empty: { title: "Your basket is empty", text: "Find a course, choose a date and add it to your basket.", cta: { label: "Find courses", href: CATALOGUE_HREF } },
  recommended: { eyebrow: "More to consider", title: "You might also like" },
  noDate: "No date chosen yet.",
  // a date sold in packages (a provider's price plan): the package chosen, and choosing or changing it
  package: { label: "Package", change: "Change package", choose: "Choose a package", none: "This date comes in packages. Choose one to continue." },
  chooseDate: "Choose a date",
  edit: "Edit", // a line's pencil button: a menu of what it can change (components/basket/BasketLine.jsx)
  remove: "Remove", // a line's bin button
  // the bin asks first (the brief: "Remove asks for confirmation"); the line under the title says which booking it is, as the same
  // course can be in the basket on two dates
  removeAsk: { title: "Remove {title} from your basket?", confirm: "Remove", done: "{title} removed from your basket." },
  // the panel after Book now (components/basket/AddedPanel.jsx); a date already in the basket gets the new delegates on its line
  added: { title: "Added to your basket", already: "Already in your basket",
    // a date already in the basket: what changed on its line (QA L-2: it grew quietly)
    grew: (added, total) => `We added ${added} ${added === 1 ? "delegate" : "delegates"} to this date in your basket. It now has ${total}.`,
    unchanged: (total) => `This date already has ${total} ${total === 1 ? "delegate" : "delegates"} in your basket: no more places were left to add.`,
    // `places` is the date's places LEFT (M4-19), so it is worded as the quote words it
    capped: { many: "Only {n} places are left on this date, so your basket keeps {n} delegates.", one: "Only 1 place is left on this date, so your basket keeps 1 delegate." }, count: ", {n} course{s} in your basket", full: { title: "Your basket is full", text: "It holds up to {n} courses and dates. Book or remove some, then add this one." }, go: "Go to basket", more: "Continue shopping" },
  changeDate: "Change date",
  // a date the provider changed after it was added (lib/quoteLines.js dateUpdate): the line's notice, and what blocks payment
  changed: { title: "The provider changed this date.", now: "Now", was: "You added it for", keep: "Keep the new date", issue: "Check the new date" },
  dateChanged: "Date changed to {date}, {place}.",
  noDatesOpen: "{title} has no dates open for booking right now. Remove it, or check back later.",
  // the tick boxes: pay for the ticked courses, keep the rest in the basket (as Amazon's basket does)
  select: { all: "Select all", count: "{n} of {total} selected", none: "Select at least one course to continue", off: "Not in this booking. It stays in your basket.", include: "Include {title} in this booking" },


  // security licence courses need a first aid qualification: the learner says whether they have one (no price is added here:
  // first aid is its own course, from whichever provider, or part of a provider's package that includes it). Asked after the date
  // and package (components/courseDetail/PackageChooser.jsx), on the classroom courses whose SIA licence or renewal needs
  // Emergency First Aid at Work: Door Supervisor, Security Officer and their refreshers (not CCTV, which doesn't, nor Close
  // Protection, which needs a higher first aid qualification than Emergency First Aid at Work)
  firstAid: {
    picks: [TOPICS.doorSupervisor, TOPICS.securityOfficer, TOPICS.doorRefresher, TOPICS.securityRefresher],
    title: "First aid qualification required",
    text: "To get your SIA licence you must hold an Emergency First Aid at Work qualification (or higher).",
    findCourse: "Find Emergency First Aid at Work",
    haveRules: ["Bring the original certificate to your course", "Its practical parts must have been taken face to face", "It must stay valid for at least 12 months after your course starts"],
    noPrice: "This provider doesn’t sell first aid: take Emergency First Aid at Work before this course starts.",
    // one dropdown for the line's learners (decided 29 Dec 2026), "Some" ticking them one by one
    field: "First aid for these {n} learners",
    fieldOne: "First aid for this learner",
    placeholder: "Choose an answer",
    need: "Everyone needs first aid",
    needEach: "Everyone needs first aid · {each} each",
    have: "Everyone already has a valid certificate",
    needOne: "Needs first aid",
    needOneEach: "Needs first aid · {each}",
    haveOne: "Already has a valid certificate",
    some: "Some need it, some don’t",
    // "Delegate N", the basket's and the checkout's word, numbered by place: the checkout's cards keep the same numbers
    who: "Tick the delegates who need first aid",
    someNote: "Delegates you don’t tick must have a valid certificate.",
    learner: "Delegate {n}",
    // in red on the dropdown once Proceed was pressed
    chooseOne: "Choose an answer to continue.",
    tickSome: "Tick the learners who need first aid, or choose Everyone already has a valid certificate.",
    short: "Each learner needs a valid Emergency First Aid at Work certificate for their SIA licence.",
    readRule: "Read the rule",
    hideRule: "Hide the rule",
    line: "First aid for {n} {learners}",
    each: "First aid: {n} × {each}", // the checkout summary's short line
    arranged: "The provider arranges each first aid date with the learner.",
    summary: "First aid",
  },

  // what is left before payment (the summary's notice above Proceed, and the phone bar)
  finish: {
    one: "1 thing to finish",
    some: "{n} things to finish", // the phone bar
  },

  promo: {
    prompt: "Have a promo code?",
    apply: "Apply",
    label: "Promo code",
    // a code applied while no course is ticked: nothing to use it on yet (it stays, with Remove)
    noneTicked: "Tick a course to use this code.",
  },
  // the server's price quote (API checkout.quote) that every figure in the summary comes from
  quote: {
    working: "Working out your total…",
    // a ticked line with a date the server doesn't recognise (an old saved line): choose its date again
    notPriced: "Choose the date again: {title}",
    // under the total: the offers (was-prices), Skill Saver and the coupon together, so it never reads as one more thing taken off
    saved: "You save",
    // more than 50 courses ticked: the rest can be booked in another booking
    tooMany: "Book up to 50 courses at a time. Untick some to book this one: {title}",
    failed: "We couldn’t work out your total.",
    retry: "Try again",
    vat: "Includes {v} VAT. ", // only when above £0: the VAT inside what is paid
  },
  // Skill Saver (/skill-saver): the signed-in learner's level discount on Skill Saver courses; never with a promo code on the same
  // course (the server gives each line whichever takes more off)
  // the pay-later note (M4-52, the brief's step 3): shown only while Klarna is offered (Admin › Financial settings)
  payLater: {
    can: "You can pay in 3 interest-free instalments with Klarna at checkout.",
    from: "Pay in 3 with Klarna on bookings of {min} or more.",
  },
  skillSaver: {
    line: "Skill Saver Level {level} · {percent}% off",
    // a signed-out visitor with a Skill Saver course ticked; `afterZero` when signing in alone gives nothing (Level 1 at 0%), so only
    // learners who have reached a level get a discount
    signIn: { link: "Log in", after: " to get your Skill Saver discount on courses with the badge.", afterZero: " if you have a Skill Saver level, to get its discount on courses with the badge.", href: "/login?next=/basket" },
  },
};
