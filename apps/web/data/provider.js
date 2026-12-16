// "For training providers" page content. Same functionality as the client's current site, our own copy and UI.
export const provider = {
  hero: {
    eyebrow: "For training providers",
    title: "Run your training business. Grow with ReadTraining.",
    text: "Manage courses, cohorts, learners and digital learning in one provider workspace, then list eligible dates on the marketplace when you want more learner demand.",
    // provider details: signed out, the login asks first and comes back here (proxy.js); with a provider, its workspace opens
    primary: { label: "Become a provider", href: "/provider/onboarding" },
    secondary: { label: "Book a call", href: "/contact-us" },
    points: ["No monthly subscription", "Commission on marketplace sales only", "Approval in days", "SCORM-ready LMS"],
    image: { src: "/assets/img/business/provider-dashboard.png", alt: "Provider workspace dashboard" },
    floats: [
      { title: "New booking", text: "2 places · Manchester", icon: "icon-basket", circle: "bg-purple-3", iconColor: "text-purple-1", titleColor: "text-purple-1" },
      { title: "Payout sent", text: "£3,140 · 28 Sep", icon: "icon-check", circle: "bg-dark-1", iconColor: "text-green-1", titleColor: "text-purple-1" },
    ],
    // workspace is read by the /admin provider dashboard preview
    workspace: {
      company: "Northstar Training",
      stats: [
        { label: "Courses", value: "12", note: "9 active" },
        { label: "Upcoming cohorts", value: "8", note: "Next 30 days" },
        { label: "Learners", value: "146", note: "Across active training" },
        { label: "Marketplace dates", value: "24", note: "Published" },
      ],
      activity: [
        { course: "Emergency First Aid at Work", meta: "Manchester · 24 Sep", status: "14 / 16 learners" },
        { course: "Door Supervisor Refresher", meta: "Live online · 27 Sep", status: "9 / 12 learners" },
        { course: "Health & Safety Awareness", meta: "Self-paced online", status: "38 active learners" },
      ],
    },
  },
  workflow: {
    eyebrow: "One connected provider workflow",
    title: "From course setup to delivery and marketplace.",
    text: "Set up the training you deliver, organise dates and learners, build the learning experience, and add marketplace distribution where it makes sense for your business.",
    steps: [
      { title: "Create your courses", text: "Keep course information, delivery options and provider settings together in one workspace.", icon: "icon-list" },
      { title: "Plan cohorts and dates", text: "Schedule classroom, virtual or online delivery with learner capacity tied to each cohort.", icon: "icon-calendar" },
      { title: "Manage learners and learning", text: "Keep learner activity together and deliver digital curriculum including SCORM content.", icon: "icon-person-2" },
      { title: "List on the marketplace", text: "Publish eligible training when you want an extra learner-acquisition channel.", icon: "icon-global-search" },
    ],
  },
  cohorts: {
    eyebrow: "Cohorts and scheduling",
    title: "Plan dates without losing sight of capacity.",
    text: "Create scheduled delivery for your courses, keep dates and learning modes together, and see the learner capacity attached to each cohort.",
    options: [
      { title: "Multiple delivery modes", text: "Organise classroom, virtual and online delivery around the course and cohort." },
      { title: "Capacity stays visible", text: "Learner numbers sit on the delivery date instead of being tracked separately." },
    ],
    card: {
      frame: "Cohorts and dates · This month",
      cohorts: 8, booked: 36, left: 8,
      rows: [
        { course: "Door Supervisor Refresher", meta: "London · 25 to 26 Sep · Classroom", seats: "11 / 12", status: "Published" },
        { course: "Emergency First Aid at Work", meta: "Birmingham · 28 Sep · Classroom", seats: "0 / 12", status: "Draft" },
        { course: "Manual Handling", meta: "01 Oct · Live online", seats: "17 / 20", status: "Published" },
      ],
    },
  },
  learners: {
    eyebrow: "Learners and follow-up",
    title: "Records, activity and follow-up in one workflow.",
    text: "Manage learners you bring yourself, review their training context and use follow-up actions without jumping between disconnected records.",
    points: ["Learner identity and training activity together", "Email follow-up actions from the learner record"],
    card: {
      frame: "Learners · 146 learners",
      stages: ["Booked", "In progress", "Complete"],
      rows: [
        { name: "Sophie Williams", course: "Door Supervisor Refresher", status: "In progress", pct: 74 },
        { name: "Daniel Khan", course: "Emergency First Aid at Work", status: "Booked", note: "25 Sep" },
        { name: "Fatima Patel", course: "Health & Safety Awareness", status: "Complete", pct: 100 },
      ],
      followUp: { title: "Learner follow-up", text: "Request missing learner information without leaving the record.", action: "Send request" },
    },
  },
  campaigns: {
    eyebrow: "Marketing campaigns",
    title: "Reach the right learners again.",
    text: "Build targeted email campaigns around learner history instead of treating every learner as the same audience.",
    points: ["Contact learners whose training is approaching expiry", "Create plan-upgrade and related-training campaigns"],
    card: {
      frame: "Marketing campaigns",
      rows: [
        { name: "Training renewal", meta: "42 learners · qualifications expiring soon", status: "Ready" },
        { name: "Plan upgrade", meta: "18 learners · eligible upgrade audience", status: "Draft" },
        { name: "Related training", meta: "31 learners · completed First Aid training", status: "Scheduled" },
      ],
      preview: { label: "Renewal email", subject: "Your training is due to expire soon", text: "Send the right course back to learners who are approaching renewal.", audience: "42 learners", action: "Send campaign" },
    },
  },
  lms: {
    eyebrow: "Learning management",
    title: "Build the learning behind each course.",
    text: "Structure the curriculum and combine activity types for digital learning, including SCORM-compatible content.",
    points: ["Text, video, quizzes, assignments, downloads and SCORM", "Learning content tied to the course and learner journey"],
    card: {
      frame: "Course curriculum · 4 activities",
      module: "Module 1 · Core learning",
      activities: [
        { title: "Welcome and course guide", type: "Text" },
        { title: "Workplace safety", type: "Video" },
        { title: "Knowledge check", type: "Quiz" },
        { title: "Compliance module", type: "SCORM" },
      ],
      progress: { label: "Learner progress", learners: "38 active learners", avg: 67 },
    },
  },
  marketplace: {
    eyebrow: "ReadTraining marketplace",
    title: "Add eligible dates when you want extra reach.",
    text: "Keep running your training in your workspace, then use the marketplace channel for eligible courses and dates where additional learner demand is useful.",
    points: ["Prepare availability for the marketplace from the provider workflow", "Publication is approval-gated for eligible training"],
    card: {
      label: "Course listing",
      status: "Marketplace",
      course: "Door Supervisor Refresher",
      text: "Add eligible dates to your marketplace listing while keeping delivery in the provider workspace.",
      dates: [
        { date: "25 Sep · London", meta: "Classroom · £189", status: "Published" },
        { date: "01 Oct · Birmingham", meta: "Classroom · £179", status: "Published" },
        { date: "05 Oct · Live online", meta: "Virtual · £149", status: "Draft" },
      ],
      note: "Marketplace publication is subject to approval and eligibility.",
    },
  },
  pricing: {
    eyebrow: "Commercial clarity",
    title: "No monthly subscription. Fees only on marketplace sales.",
    text: "The operating tools and the marketplace have different commercial models, so the economics are explicit before you join.",
    tiers: [
      { label: "Provider tools", value: "£0", sub: "No monthly subscription", text: "Use the provider capabilities available today without a paid monthly plan." },
      { label: "Marketplace", value: "20%", sub: "Standard marketplace fee", text: "Rates may vary by course, category and agreed terms. Transaction charges also apply." },
    ],
    calc: { title: "Estimate your payout", note: "Illustrative. 20% marketplace fee plus 3% card transaction charge." },
  },
  // a training provider's own review, word for word (Proshield Training, sent by the client with permission to use it,
  // docs/project website.docx); the home page's provider section quotes one sentence of it
  review: {
    eyebrow: "From a provider",
    title: "What providers say about ReadTraining",
    rating: 5,
    headline: "Excellent results, great value",
    text: [
      "We’ve been advertising our courses with Read Training and couldn’t be happier with the service. Within a short time of listing, we saw a steady stream of enquiries and bookings, and we’ve filled a good number of places on our courses through their site.",
      "The team made the listing process simple and straightforward, and their platform puts our courses in front of the right audience: people who are actively looking to train and book. The fees are very reasonable for the results we’ve received, which makes it a cost-effective way for us to reach new learners.",
      "We’d highly recommend Read Training to any training provider looking to grow their bookings and fill course places.",
    ],
    author: "Proshield Training",
    role: "Training provider",
  },
  faq: {
    eyebrow: "Questions providers ask",
    title: "Questions providers ask.",
    text: "How the provider workspace, learning tools and marketplace fit together before you get started.",
    items: [
      { q: "Who can become a provider?", a: "ReadTraining is built for professional training providers and training businesses. Sole traders operating a training business can also create a provider account." },
      { q: "What can I manage in the provider workspace?", a: "Courses, classes and cohorts, your own learners, learning content and marketplace listings. Some deeper modules can vary by workflow or account." },
      { q: "Can I manage and follow up with learners I bring myself?", a: "Yes. Provider tools include learner records and follow-up actions, including learner-information request emails, alongside training and learning activity." },
      { q: "Can I deliver online learning?", a: "The provider LMS supports text, video, quizzes, assignments, downloads, certificates and SCORM-compatible content." },
      { q: "How does marketplace publication work?", a: "You prepare eligible training and dates for the marketplace from your workspace. Publication is subject to approval and the rules that apply to the course or category." },
      { q: "Is there a monthly provider subscription?", a: "No. The provider tools available today need no paid monthly plan. Marketplace sales use separate marketplace fees." },
      { q: "What is the standard marketplace fee?", a: "The standard marketplace fee is 20%. Rates may vary by course, category and agreed commercial terms. Transaction charges also apply." },
      { q: "How are transaction fees and commission calculated?", a: "Card payments carry a 3% transaction fee and buy-now-pay-later payments 6%. The transaction fee comes off the gross order first, then commission is calculated on the remaining amount." },
      { q: "When are provider payouts made?", a: "Payouts are made on the 28th of each month for bookings completed in the previous month. Bookings completed in February are paid on 28 March." },
      { q: "Are you a broker, reseller or agent?", a: "We take bookings and payments for you as your agent; you remain the seller. You list the same courses, prices and offers as on your own website, and anyone who books through us remains your customer under your refund and rescheduling policies." },
      { q: "Who issues invoices for marketplace bookings?", a: "For each booking we invoice you for our commission. You are responsible for invoicing the customer for the full course amount." },
      { q: "What happens if I approve a full refund?", a: "We process the approved refund to the customer in full. Payment transaction fees are non-refundable, so those fees are deducted from the provider." },
      { q: "What do providers need to manage after onboarding?", a: "Review bookings when order notifications arrive, disable fully booked or cancelled dates, and keep upcoming course dates up to date." },
    ],
  },
  // the main button for someone who already has a provider account (components/provider/ProviderCta.jsx), by their account's
  // status: their application while our team reviews it, "Manage your courses" (their workspace) once approved, for every role
  // on the team (a suspended account shows why there); a rejected application stays "Become a provider", to apply again.
  // `bandText` replaces the closing band's sign-up sentence. Someone a provider's team invited who hasn't joined yet (no provider
  // account of their own) gets `invited`: accepting it (/provider/join, which also explains an expired one) instead of signing up.
  account: {
    invited: { label: "Accept your invitation", href: "/provider/join", text: "A provider's team has invited you: accept to start working on its courses, cohorts and learners." },
    pending: { label: "View your application", href: "/provider/review" },
    changes_requested: { label: "Update your application", href: "/provider/review" },
    active: { label: "Manage your courses", href: "/provider" },
    suspended: { label: "Manage your courses", href: "/provider" },
    bandText: "Carry on setting up the courses, cohorts and learners you manage.",
  },
  cta: {
    title: "Put your training operation and marketplace reach in one place.",
    text: "Create your provider account to start setting up the courses, cohorts and learners you manage.",
    primary: { label: "Become a provider", href: "/provider/onboarding" },
    secondary: { label: "Book a call", href: "/contact-us" },
  },
};
