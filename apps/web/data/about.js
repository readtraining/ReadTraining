import { bookingOptions, footer } from "@/data/home";
import { trustFigures } from "@/lib/siteContent";
import { CATALOGUE_HREF } from "@/lib/routes";
import { formReady } from "@/lib/forms";

// where online booking is on (lib/forms.js checkout switch, M4-27) the pages say so; elsewhere "coming soon", with a phone booking
const online = formReady("checkout");

// About ReadTraining (/about-us). The section headings follow the client's current About page ("Get to
// know…", "Who we are", "What we do", "Why we do it", the mission statement). The copy written for this page lives here; numbers, accreditations, booking promises and
// contact details are imported from data/home and the trust numbers from lib/siteContent.js, so the About and home pages always
// say the same thing.

const accreditations = footer.accreditations;
// "SIA, CITB, CSCS, Highfield and Qualsafe" (the bodies; "Ofqual-regulated" describes qualifications, not a body)
const bodies = accreditations.filter((a) => !/regulated/i.test(a));
const bodyList = `${bodies.slice(0, -1).join(", ")} and ${bodies[bodies.length - 1]}`;

export const about = {
  title: "About us | ReadTraining",
  description: "ReadTraining is a UK marketplace for accredited training: compare courses, dates and prices from approved providers and book in one place.",
  hero: {
    eyebrow: "About ReadTraining",
    title: ["Get to know ReadTraining"],
    lead: "We bring accredited UK training providers together in one marketplace, so learners and employers can compare courses, dates and prices and book with confidence.",
    primary: { label: "Find courses", href: CATALOGUE_HREF },
    secondary: { label: "Contact us", href: "/contact-us" },
  },
  story: {
    eyebrow: "Our story",
    title: "Who we are",
    paragraphs: [
      "Finding the right course used to mean searching provider by provider, comparing dates, venues and prices across dozens of websites. We built ReadTraining to put it all in one place.",
      `Accredited training providers list their courses with us, so you can compare them side by side and book your place with us. ${online ? "Book online and pay securely by card, or call us and we'll book it for you." : "Online booking is coming soon: until then, call us and we'll book it for you."} The provider delivers the course; we make it simple to find the right one and support you from booking to certificate.`,
    ],
    promisesLabel: "What we do",
    promises: bookingOptions.benefits,
  },
  // StepsSection's shape (as /for-business): eyebrow, title, text and four steps with an icon each
  steps: {
    eyebrow: "How it works",
    title: "From search to certificate",
    text: "Every booking follows the same simple path, whichever provider runs your course.",
    steps: [
      { title: "Search", text: "Look up a course by name, subject or location, classroom or online.", icon: "icon-search" },
      { title: "Compare", text: "See dates, venues and prices from different providers side by side.", icon: "icon-list" },
      { title: "Book", text: online ? "Choose your date and book your place online, paying securely by card." : "Choose your date, then call us and we’ll book your place. Online booking is coming soon.", icon: "icon-basket" },
      { title: "Get certified", text: "Attend your course with the provider and receive your qualification.", icon: "icon-badge" },
    ],
  },
  audiences: {
    eyebrow: "Who we help",
    title: "Why we do it",
    text: "One marketplace for the people who need training, the teams that buy it and the providers who deliver it.",
    items: [
      { icon: "icon-person", title: "Learners", text: "Find an accredited course near you or online, compare your options and call us to book your place.", link: { label: "Find a course", href: CATALOGUE_HREF } },
      { icon: "icon-person-3", title: "Businesses", text: online ? "Book places for your whole team online, each with their own details, or ask us for a group quote." : "Book courses for your whole team and ask us for a group quote. Online booking is coming soon: until then, call us and we'll book everyone's places.", link: { label: "Training for business", href: "/for-business" } },
      { icon: "icon-book", title: "Training providers", text: "List your courses and reach learners across the UK, with no upfront cost.", link: { label: "List your courses", href: "/for-providers" } },
    ],
  },
  mission: {
    eyebrow: "Our mission statement",
    // one phrase per line on a laptop; a phone wraps it normally
    lines: ["To make accredited training", "easy to find, compare and book,", "for every learner and employer in the UK."],
    marksLabel: "Our courses lead to recognised qualifications, licences and cards.",
    accreditations,
  },
  faq: {
    eyebrow: "FAQs",
    title: "Questions about ReadTraining",
    items: [
      { q: "Is ReadTraining a training provider?", a: "No. ReadTraining is a marketplace. Accredited training providers list their courses with us, and you book through ReadTraining. The provider delivers the course and arranges your certificate." },
      { q: "Who delivers the courses?", a: "Independent training providers, in classrooms across the UK, live online or as online self-paced courses. Each course page shows the venues, dates, prices and what is included, and your basket shows which provider runs the date you choose." },
      { q: "Are the courses accredited?", a: `Courses lead to recognised qualifications, licences and cards from awarding and licensing bodies such as ${bodyList}. Each course page shows the qualification you will get.` },
      { q: "How are training providers checked?", a: "Providers are approved before they can publish courses on ReadTraining, and our team checks every course before it goes live. Each course must follow the rules for its qualification." },
      { q: "Can I book training for my team?", a: online ? "Yes. You can book places for several learners at once online, each with their own details, or ask us for a group quote." : "Yes. You can book places for several learners at once or ask us for a group quote. Online booking is coming soon: until then, call us and we'll book everyone's places." },
    ],
  },
  cta: {
    title: "Ready to find your course?",
    text: "Compare accredited courses, dates and prices from providers across the UK.",
    primary: { label: "Find courses", href: CATALOGUE_HREF },
    secondary: { label: "Talk to our team", href: "/contact-us" },
  },
};

// the key facts strip on the hero's lower edge (SubjectFacts): the trust numbers (the site's editable content; call after
// loadSiteContent())
export const aboutFacts = () => {
  const t = trustFigures();
  return [
    { icon: "icon-person-3", value: t.customers, label: "Customers" },
    { icon: "icon-book", value: t.courses, label: "Courses to compare" },
    { icon: "icon-star", value: t.ratingSlash, label: `From ${t.reviews} reviews` },
  ];
};
