
// The provider workspace (/provider/*): the words on every page, the choice lists, and the demo records a new browser starts
// with. DEMO: seedProvider() stands in for the provider API; lib/providerWorkspace.js keeps the records and every change in this
// browser, so the screens stay the same when the API arrives.

export const PROVIDER_HOME = "/provider";
const DAY = 86400000;

export const pw = {
  // the course type (brief: required by law/regulation or not): asked in New course and the editor, saved as courses.compliance;
  // our team checks it at approval. It never decides where a course is listed (its topic does).
  compliance: {
    legend: "Course type",
    sharedHint: "Shown on this page as Compliance training. At approval, a provider's answer for a course on it is checked against this one.",
    error: "Choose whether this is a compliance course.",
    options: [
      { value: "yes", label: "Compliance", text: "Required by law, regulation or an employer's policy. For example First Aid at Work, Food Hygiene or Door Supervisor." },
      { value: "no", label: "Non compliance", text: "Learned by choice. For example personal development, photography or sales." },
    ],
    name: (v) => (v === true ? "Compliance" : v === false ? "Non compliance" : "Not answered"),
  },
  title: "Provider workspace",
  tag: "Provider",
  backToSite: { label: "View site", href: "/" },
  help: { label: "Help centre", href: "/help-centre" },
  // the provider account's status: one line at the top of every workspace page (the status bar), with at most one action. The
  // work itself (the team's message, the changes, sending it back) is on the Account review page (/provider/review).
  accountStatus: {
    pending: { tone: "info", title: "Your account is being reviewed", text: "We'll email you when our team has decided. Meanwhile, complete your public profile and cancellation and refund policy, and start your courses, dates, venues and price plans: they stay private until you're approved.", action: { label: "View review", href: "/provider/review" } },
    changes_requested: { tone: "warning", title: "A few changes are needed before we approve you", text: "Our team has asked for some changes to your account.", action: { label: "Review changes", href: "/provider/review" } },
    suspended: { tone: "critical", title: "Your account is suspended", text: "Your courses can't be booked and you can't make changes.", action: { label: "See why", href: "/provider/review" } },
    approved: { tone: "success", title: "Your account is approved", text: "Learners find you on ReadTraining once you have a live course. Turn bookings on for your dates and send your courses for approval when they're ready.", action: { label: "Your courses", href: "/provider/courses" } },
    reinstated: { tone: "success", title: "Your account is active again", text: "Everything works as before." },
    hide: "Hide this message",
  },

  // the Account review page: where the application stands, what our team asked for, and its history
  review: {
    // shown to a team member who isn't the owner or an admin, in place of our team's note (lib: profile.review `private`)
    privateNote: "Our team's message is shown to the account owner and admins only. Ask them for the details.",
    statuses: {
      pending: { pill: "Being reviewed", tone: "info", title: "Our team is checking your details", text: "Most providers hear back within 2 working days. We'll email you with the decision." },
      changes_requested: { pill: "Changes needed", tone: "warn", title: "A few changes are needed", text: "Make the changes below, then send your account back to our team." },
      active: { pill: "Approved", tone: "ok", title: "Your account is approved", text: "Your courses can be sent for approval. Learners find you on ReadTraining once you have a live course." },
      suspended: { pill: "Suspended", tone: "late", title: "Your account is suspended", text: "Your courses can't be booked and you can't make changes. Contact us to sort it out." },
    },
    updated: "Updated",
    steps: ["Applied", "Review", "Changes", "Approved"],
    stepsLabel: "Application progress",
    asked: { title: "What our team asked for", where: "Where to make the changes" },
    places: [
      { label: "Provider name, logo, headline and biography", href: "/provider/settings?tab=info" },
      { label: "Cancellation and refund policy, booking terms", href: "/provider/settings?tab=terms" },
    ],
    send: {
      title: "Send it back for review",
      reply: "Anything to tell our team?",
      hint: "For example, what you changed.",
      button: "I've made the changes: send for review",
      busy: "Sending…",
      after: "Our team is emailed and checks your account again. We'll email you with the decision.",
      sent: "Sent for review. We'll email you when our team has decided.",
      onlyManagers: "The account owner or an admin can send your account back for review.",
    },
    suspended: { reason: "The reason", contact: { label: "Contact us", href: "/contact-us" } },
    wait: "While you wait",
    history: { title: "History", empty: "Nothing yet." },
    events: {
      applied: "Applied to list on ReadTraining",
      reapplied: "Applied again",
      renamed: "Name changed",
      resubmitted: "Sent back for review",
      changes: "Our team asked for changes",
      approved: "Approved",
      rejected: "Not approved",
      suspended: "Suspended",
      reinstated: "Active again",
      staff: "Our team edited your courses or details",
    },
    team: "ReadTraining team",
  },

  // the dashboard's "getting started" list until every step is done (checklist, our design)
  // a provider our team hasn't approved yet: it builds private drafts while it waits (DraftsPrivateNote, providerParts.jsx: one
  // note on every page where drafts are made); sending a course for approval and a date's bookings wait for the approval (the API
  // refuses them with the same reasons)
  notApproved: {
    note: "Drafts stay private until your account is approved.",
    text: "Build your courses, dates, venues and price plans now: learners see none of it yet. Once our team approves your account, you send courses for approval and turn bookings on.",
    action: { label: "Your account review", href: "/provider/review" },
    send: "Your account is waiting for our team's approval, so courses can't be sent for approval yet. Drafts stay private until your account is approved: send this course once it is.",
    bookings: "Bookings can be turned on once your account is approved.",
  },

  checklist: {
    title: "Get set up to sell on ReadTraining",
    done: (n, total) => `${n} of ${total} done`,
    steps: {
      approved: { title: "Get approved by our team", text: { pending: "We're checking your details and will email you.", changes_requested: "Our team has asked for a few changes.", active: "Your account is approved." }, action: { label: "Review changes", href: "/provider/review" } },
      profile: { title: "Complete your public profile", text: "A headline, a short biography and your logo.", action: { label: "Edit profile", href: "/provider/settings?tab=info" } },
      policy: { title: "Add your cancellation and refund policy", text: "Learners read it before they book.", action: { label: "Add policy", href: "/provider/settings?tab=terms" } },
      course: { title: "Create your first course", text: { pending: "Start it as a draft now: it stays private, and you send it to us for approval once your account is approved.", changes_requested: "Start it as a draft now: it stays private, and you send it to us for approval once your account is approved.", active: "Describe it, add its dates and send it to us for approval." }, action: { label: "New course", href: "/provider/courses?newcourse=1" } },
      date: { title: "Publish your first date", text: { pending: "Add when and where each course runs now; its bookings go on once your account is approved.", changes_requested: "Add when and where each course runs now; its bookings go on once your account is approved.", active: "Add a date taking bookings to a course: once our team approves the course, learners can book it. A self-paced course needs no dates." }, action: { label: "Create cohort", href: "/provider/cohorts?new=1" } },
      payouts: { title: "Set up payouts", text: "Connect your payout account to get paid." },
    },
  },

  // payouts (M4-46, Stripe Connect): the dashboard's banner and the checklist's last step stay until the payout account can be
  // paid; `connect` is the Payouts tab, where the owner sets it up in Stripe's own onboarding
  payouts: {
    banner: "Connect your payout account to get paid",
    bannerUnfinished: "Finish setting up payouts to get paid",
    connect: "/provider/settings?tab=payouts",
    soon: "Coming soon",
    label: "Set up payouts",
    tab: {
      title: "Payouts",
      intro: "Each month ReadTraining pays your share of the bookings made on ReadTraining into your bank account, through Stripe. Stripe checks your business and keeps your bank details: they're never entered or stored on ReadTraining.",
      states: {
        none: { title: "Not set up yet", text: "Set up payouts with Stripe so we can pay you. It takes about 10 minutes: have your business details and bank account to hand.", action: "Set up payouts" },
        incomplete: { title: "Not finished", text: "Stripe still needs a few details before we can pay you.", action: "Continue with Stripe" },
        checking: { title: "Being checked by Stripe", text: "You've given Stripe your details and it is checking them. This usually takes a few minutes, sometimes a day or two.", action: "Check your details with Stripe" },
        restricted: { title: "Not accepted by Stripe", text: "Stripe can't send payouts to this account. Contact us and we'll help you sort it out.", action: "See what Stripe says" },
        enabled: { title: "Ready to be paid", text: "Your payout account is set up. Your monthly earnings go to it on the payout day.", action: "Open your Stripe dashboard" },
      },
      due: (n) => `${n} ${n === 1 ? "thing" : "things"} for you to add or check with Stripe.`,
      ownerOnly: "Your provider's owner sets up payouts.",
      notApproved: "You can set up payouts once our team has approved your provider account.",
      back: "Welcome back. We've checked with Stripe:",
      opening: "Opening Stripe…",
      offline: "We couldn't reach Stripe just now, so this shows what we last knew.",
    },
  },

  // the sidebar: our dashboard, then the sections in order. Courses and Cohorts open to show their pages (the group heading
  // is a button, not a link); Orders and Performance are plain links. Team, Settings and Help come last; Public profile is in the account menu
  nav: [
    { key: "dashboard", label: "Dashboard", icon: "icon-bar-chart", href: "/provider" },
    { key: "courses", label: "Courses", icon: "icon-book", can: "provider.courses.view", items: [
      { label: "All courses", href: "/provider/courses" },
      { label: "Price plans", href: "/provider/packages", can: "provider.pricing.view" },
    ] },
    { key: "cohorts", label: "Cohorts", icon: "icon-online-learning-4", can: "provider.cohorts.view", items: [
      { label: "Cohort list", href: "/provider/cohorts" },
      { label: "Calendar", href: "/provider/calendar" },
    ] },
    { key: "venues", label: "Venues", href: "/provider/venues", can: "provider.venues.view" },
    { key: "learners", label: "Learners", icon: "icon-person-2", href: "/provider/learners", can: "provider.learners.view" },
    // the money pages with the bookings (Phase 5, Q1 decided 21 Dec): each by its own permission, the group for anyone with one of them
    { key: "orders", label: "Orders", icon: "icon-basket", can: ["provider.orders.view", "provider.refunds.view", "provider.finance.view"], items: [
      { label: "All orders", href: "/provider/orders", can: "provider.orders.view" },
      { label: "Refunds and disputes", href: "/provider/requests", can: ["provider.refunds.view", "provider.finance.view"] },
      { label: "Transactions", href: "/provider/transactions", can: "provider.finance.view" },
      { label: "Payouts", href: "/provider/payouts", can: "provider.finance.view" },
    ] },
    { key: "enquiries", label: "Enquiries", href: "/provider/enquiries", navIcon: "requests", badge: "enquiries", can: "provider.leads.view" },
    { key: "performance", label: "Performance", icon: "icon-bar-chart-2", href: "/provider/performance", can: "provider.performance.view" },
    // the provider's team and own account, then help, last
    { key: "team", label: "Team", href: "/provider/team", navIcon: "team", can: "provider.team.view" },
    { key: "settings", label: "Settings", href: "/provider/settings", navIcon: "gear", can: ["provider.settings.view", "provider.vat.view", "provider.emails.view"] },
    { key: "help", label: "Help", icon: "icon-message", href: "/provider/help" },
  ],
  // the account menu under the avatar: account settings, refund requests, public profile; then Switch account (the
  // identities on this login, added by ProviderShell from the API) and log out
  accountMenu: [
    { label: "Account settings", href: "/account/settings" },
    { label: "Public profile", href: "/provider/profile", need: "provider.settings.view" },
  ],

  // Performance (M5-35): the totals, the days and how each compares with the days just before
  performance: {
    days: "Quick choices of days",
    pick: "Choose the days",
    quick: { month: "This month", lastMonth: "Last month", week: "Last 7 days" },
    from: "From",
    to: "To",
    long: "Choose up to a year. Move the first or last day closer.",
    totals: { revenue: "Revenue", earning: "Your earning", enrolments: "Enrolments", enquiries: "Enquiries" },
    won: (n) => (n ? `${n.toLocaleString("en-GB")} won` : "None won yet"),
    change: { up: "Up", down: "Down", new: "New", same: "No change", none: "No comparison" },
    was: "was {v}",
    compared: "Compared with {v}, the same number of days just before.",
    refunds: "Revenue is your full prices. A refund comes off the day its booking was made.",
    none: "No bookings or enquiries on these days.",
    shown: "Showing",
    failed: "We couldn't load your figures",
  },
  // team training enquiries (M5-30); the list's and page's own words are data/enquiries.js
  enquiries: { none: { title: "No enquiries yet", text: "When a company or group asks for a quote on one of your course pages, it appears here." } },

  // the notes about a page's made-up records (development and test copies only, lib/demo.js); the "Demo data" tag that showed
  // them beside a page's title was removed at the owner's request (2 Dec 2026)
  demo: {
    all: { label: "Demo data", note: "The records on this page are made up for now. They become real when bookings and payments are connected." },
    partly: { label: "Some demo data", note: "Some records on this page are made up for now. They become real when bookings and payments are connected." },
    orders: "These orders, customers and amounts are made up, to show how this page works. Your real orders show here once learners can book and pay.",
    learners: "These learners and their details are made up, to show how this page works. Your real learners show here once they book.",
    notifications: "These notifications are made up, to show how this page works. Real ones show here once booking goes live.",
    cohort: "This is a sample cohort with made-up learners, to show how the register and results work. Your real cohorts are in the Cohort list.",
  },

  pages: {
    dashboard: { title: "Dashboard", lead: "What needs you today, what is with our team and what is coming up." },
    review: { title: "Account review", lead: "Where your provider account stands, what our team needs from you, and what has happened so far." },
    performance: { title: "Performance", lead: "Your revenue, enrolments and enquiries over any days you choose." },
    courses: { title: "Courses", lead: "Every course you run. New courses, and changes to a live course's wording, are reviewed before they go live." },
    packages: { title: "Price plans" },
    course: { title: "Edit course" },
    courseOverview: { title: "Course details" },
    cohorts: { title: "Cohorts", lead: "Each run of a course: its dates, venue, tutor and places." },
    cohort: { title: "Cohort" },
    calendar: { title: "Calendar", lead: "All your sessions by month, week or day, in each cohort's colour." },
    learners: { title: "Learners", lead: "Everyone booked on your courses, with their bookings, results and certificates." },
    learner: { title: "Learner" },
    orders: { title: "Orders", lead: "Bookings from ReadTraining, your website and the orders you add yourself." },
    enquiries: { title: "Enquiries", lead: "Companies and groups asking about team training on your courses." },
    newOrder: { title: "Create order", lead: "Book a customer onto a course yourself: by phone, for a company or for free." },
    order: { title: "Order details" },
    notifications: { title: "Notifications", lead: "Updates on your courses, orders and reviews." },
    // no lead: the tab list beside it already names every part
    settings: { title: "Settings" },
    venues: { title: "Venues" },
    profile: { title: "Public profile", lead: "What learners see about you on ReadTraining." },
    transactions: { title: "Transactions", lead: "Every sale, refund, fee and payout on your account." },
    payouts: { title: "Payouts", lead: "What ReadTraining has paid you, and the bookings in each payout." },
    requests: { title: "Refunds and disputes", lead: "Your learners' refund requests and the payments disputed with their bank, in one place." },
    team: { title: "Team", lead: "People who can use this workspace, and what each of them can do." },
    help: { title: "Help", lead: "Guides, help articles and a person to talk to when you need one." },
  },

  // How each delivery method is explained in the course wizard . `key` is the method's slug in the catalogue
  // list; its name, and the categories, sub-categories, topics and levels, come from that list (lib/taxonomy.js), the same
  // one the public filters read, so a provider's course always lands in the right filters.
  formats: [
    { key: "classroom", label: "On set dates", icon: "icon-online-learning-4", text: "For workshops, classes and courses at a venue, on dates you choose.", more: "Add one or more dates to each run (a cohort) at one of your venues. Learners book a run, and you take the register and record results on the day." },
    { key: "live-online", label: "Live online", icon: "icon-online-learning-2", text: "For live, tutor-led training by video, one to one or in groups.", more: "Run sessions by video on dates you choose. Learners get the joining link in their joining instructions before each session." },
    { key: "self-paced", label: "Self-paced", icon: "icon-time-management", text: "For recorded lessons and self-paced e-learning.", more: "Build the course from lessons (text, video, quizzes and downloads). Learners start straight after booking and work at their own pace." },
  ],
  // The course editor's Learning options step: the primary way a course is taught, and the other ways switched on beside
  // it. One set of words, pictures and syllabus covers them all.
  learningOptions: {
    title: "Learning options",
    primary: "Primary learning option",
    others: "Other ways to offer it",
    upcoming: (n) => `It has ${n} upcoming ${n === 1 ? "date" : "dates"}. Stop new bookings for it instead (below), or cancel ${n === 1 ? "it" : "them"} before turning this off.`,
    closedUpcoming: (n) => `Not taking bookings. It has ${n} upcoming ${n === 1 ? "date" : "dates"}, so it stays on until ${n === 1 ? "it is" : "they are"} over or cancelled.`,
    closed: "Not taking bookings.",
    closedPrimary: "Not taking bookings. Take bookings again before making it the main way.",
    retired: "No longer offered on ReadTraining.",
    retiredOn: "No longer offered on ReadTraining. Turn it off, then save.",
    // stopping new bookings for one way: saved at once, undone with "Take bookings again"
    bookings: {
      title: "Taking bookings",
      lead: "Stop new bookings for a way you no longer run. Nothing is cancelled: dates already booked still go ahead, and you can take bookings again at any time.",
      main: "Main way",
      open: "Taking bookings",
      stop: "Stop new bookings",
      stopping: "Stopping…",
      pause: "To stop all bookings, pause the course.",
      closedTitle: "Not taking bookings",
      closedNote: "Dates already booked still go ahead.",
      reopen: "Take bookings again",
      reopening: "Taking bookings…",
      confirmTitle: (name) => `Stop new bookings for ${name}?`,
      confirmText: (name, next) => `Learners can't book ${name} any more. Dates already booked still go ahead, and those learners keep their places.${next ? ` ${next} becomes this course's main way.` : ""}`,
      stopped: (name) => `${name} is no longer taking bookings.`,
      reopened: (name) => `${name} is taking bookings again.`,
    },
    selfPacedNote: "Self-paced has no dates: learners start straight after booking, at the price you set in the next step.",
    liveSelfPaced: "A live course offering self-paced needs its price: add it in the next step, then save.",
  },
  courseStatuses: { draft: "Draft", pending: "In review", changes: "Changes requested", live: "Live", paused: "Paused" },
  // the Courses list on a status tab with none
  noCourses: { draft: "No drafts", pending: "No courses in review", changes: "No courses waiting for changes", live: "No live courses yet", paused: "No paused courses" },

  // the question that chooses one (New course and the editor's Learning options step)
  modelQuestion: {
    legend: "How do learners reach you?",
    hint: "Bookings is revenue share: our commission comes off each booking. Pay per lead comes later.",
  },
  // performance models: learners book and pay on ReadTraining (revenue share), or send an enquiry (pay per lead)
  models: {
    bookings: { label: "Bookings", short: "Revenue share", text: "Learners book and pay directly on ReadTraining.", points: ["Bookings go straight to your inbox", "Free training management system", "Add learners you booked elsewhere for free"] },
    enquiries: { label: "Enquiries", short: "Pay per lead", soon: "Coming later", text: "Learners send an enquiry and you get their contact details.", points: ["Leads go straight to your inbox", "Free training management system", "Suits higher value courses and providers with a sales team"] },
  },
  // a course's visibility (the gear's Public / Private)
  visibility: { public: "Public", private: "Private" },
  // the colour a cohort shows in on the calendar (cohort colour picker)
  cohortColours: [
    { key: "purple", label: "Purple" },
    { key: "blue", label: "Blue" },
    { key: "green", label: "Green" },
    { key: "orange", label: "Orange" },
    { key: "red", label: "Red" },
  ],
  cohortStatuses: { upcoming: "Upcoming", progress: "In progress", completed: "Completed", partial: "Partly certificated", certificated: "Certificated", cancelled: "Cancelled" },
  // the real orders and learners (M4-35; API provider.orders / provider.learners): statuses, how an order came in, how it was paid
  orders: {
    // what went back to the customer; while a refund Stripe couldn't make is sorted out (OR-9), it is still on its way
    refundedToCustomer: "Refunded to the customer",
    beingRefunded: "Being refunded to the customer",
    statuses: { paid: "Paid", part_refunded: "Part refunded", refunded: "Refunded", cancelled: "Cancelled" },
    tones: { paid: "ok", part_refunded: "warn", refunded: "muted", cancelled: "muted" },
    // a refund on the order that Stripe couldn't make (OR-9): our team is sorting it out, so the pill says so instead of Refunded or
    // Part refunded (the ledger already counts it as given back); info, as the history's "failed" is: nothing for the provider to do
    inProgress: { label: "Refund in progress", tone: "info" },
    // the list's flags under the status: the customer's own request (theirs to answer), our team's refund, an open bank dispute
    flags: { asked: "Refund asked for", ours: "Refund in progress", disputed: "Payment disputed" },
    // an order taken by phone with a payment link, still waiting for the customer (M5-38): not booked until it is paid
    waiting: "Waiting for payment",
    waitingTone: "info",
    link: {
      title: "Waiting for payment",
      waiting: "The customer has a payment link until {date}. The places are held until then; the booking is made once it is paid.",
      stopped: "Five cards were declined, so the link has stopped taking cards. Check with the customer, then resend it for them to try again.",
      blocked: "The customer can’t pay it: {reason} Cancel it, or sort out the date and resend it.",
      urlLabel: "Payment link",
      copy: "Copy",
      copied: "Copied",
      copiedSaid: "Payment link copied",
      copyFailed: "We couldn’t copy the link: it’s selected, so press Ctrl+C (⌘+C on a Mac) to copy it.",
      resend: "Resend link",
      resendFresh: "Resend a new link",
      changeEmail: "Change email",
      keepEmail: "Keep the same email",
      newEmail: "The customer’s correct email",
      sendTo: "Send to this email",
      badEmail: "Enter an email address, like name@example.com.",
      resent: "The link was sent again to {email}.",
      // L2: renewed, but its email didn't go (the email service refused it)
      resentNotEmailed: "The link is renewed, but we couldn’t email it to {email}. Copy it above and send it yourself, or press Resend again.",
      cancel: "Cancel order",
      cancelTitle: "Cancel this order?",
      cancelText: "The payment link stops working and the places are released at once. Nothing has been charged.",
      cancelConfirm: "Cancel order",
      failed: "That didn’t work. Try again.",
      ours: "ReadTraining sent this payment link. Contact us to change or cancel it.",
      learnersLater: "The customer fills in who is going when they pay.",
      cancelledTitle: "Order cancelled",
      // a waiting order's page left open while its link ran out, or someone else cancelled it
      endedTitle: "Payment link ended",
      cancelledText: "The payment link has stopped working and the places are free again. Nothing was charged.",
    },
    // who booked it (orders.channel): online, ReadTraining (our team; never our staff member's name, P2-Q1), or the provider's own
    // member by name, "A former team member" once their account is closed
    bookedBy: { online: "Online", staff: "ReadTraining", former: "A former team member" },
    // the Orders list's filter bar (M5-08): each control says what it is when nothing is chosen, as "All statuses" does; the two
    // ranges keep their name in the box, and an error uses the boxes' own words
    filters: {
      bookedAny: "Booked by anyone",
      teamAll: "Anyone on your team",
      teamMember: "{name} (your team)",
      // the payment filter: "Any payment method", then the methods by their plain names (methods below), as the table says them
      paymentAny: "Any payment method",
      matching: "{n} {orders} match",
      // the two ranges, each one button with its own panel (FilterPop.jsx): the button says what is set, as the dropdowns do
      price: {
        label: "Price", any: "Any price", from: "From {amount}", upTo: "Up to {amount}", min: "From", max: "To", anyBox: "Any",
        apply: "Apply", clear: "Clear price",
        notAmount: "Enter an amount in pounds, like 85 or 85.50.", tooMuch: "Enter an amount up to £1,000,000.",
        wrong: "‘From’ can’t be more than ‘To’.",
      },
      days: {
        label: "Booking day", any: "Booked any time", anyOption: "Any time",
        presets: { today: "Today", week: "Last 7 days", month: "This month", lastMonth: "Last month" },
        presetsShown: { today: "Booked today", week: "Booked in the last 7 days", month: "Booked this month", lastMonth: "Booked last month" },
        between: "Booked {from} – {to}", since: "Booked from {day}", until: "Booked up to {day}",
        custom: "Or choose the days", from: "From", to: "To", anyDay: "Any day", apply: "Apply",
      },
    },
    methods: { card: "Card", bnpl: "Klarna", wallet: "Wallet credit", free: "Nothing to pay", invoice: "Invoice", payment_link: "Payment link" },
    none: { title: "No orders yet", text: "Bookings learners make on ReadTraining, and the ones our team makes for you, appear here." },
    noLearners: { title: "No learners yet", text: "Once people book your courses, you can see them and their bookings here." },
    // the Learners page's courses column and course filter (M5-10)
    learners: { courses: "Courses", allCourses: "All courses", otherCourse: "Another course", more: "+{n} more", refunded: "(refunded)", cancelled: "(cancelled)" },
    help: "To change, move or refund a booking, contact us: we look after payments and refunds for bookings made on ReadTraining.",
    // the order page's refunds, cancellations and disputes (M5-09). Every refund state once, Phase 3's too, so no page keeps its own
    // copy; "recorded": a refund approved before refunds were automatic (settled by hand). Our team's own refund or cancellation is one
    // line with no reasons (our notes are never shown to providers)
    history: {
      title: "Refunds, cancellations and disputes",
      refundAsked: "The customer asked for a refund",
      firstAidAsked: "The customer asked for a refund of first aid ({ref})",
      ourRefund: "ReadTraining refunded this booking",
      ourFirstAid: "ReadTraining refunded first aid ({ref})",
      systemRefund: "Refunded under ReadTraining's rules",
      cancelled: "ReadTraining cancelled this booking",
      disputed: "The customer disputed the payment with their bank",
      states: {
        requested: "Waiting for a decision",
        accepted: "Accepted, waiting for ReadTraining",
        rejected: "Not accepted",
        approved: "Being refunded",
        declined: "Declined by ReadTraining",
        refunded: "Refunded",
        failed: "Refund in progress",
        recorded: "Refunded (recorded by ReadTraining)",
        withdrawn: "Withdrawn by the customer",
        replaced: "Replaced: the date was cancelled",
      },
      // "failed" needs nothing from the provider (our team is sorting it), so it is info, never the red "act now" tone
      tones: { requested: "warn", accepted: "info", rejected: "muted", approved: "info", declined: "muted", refunded: "ok", failed: "info", recorded: "ok", withdrawn: "muted", replaced: "muted" },
      disputeStates: { open: "Open", won: "Won", lost: "Lost" },
      disputeTones: { open: "late", won: "ok", lost: "muted" },
      reason: "Their reason: “{text}”",
      reply: "Your reply: “{text}”",
      // our team's reason on a learner's request (H1): a decline, or a decision made instead of you
      ourNote: "ReadTraining’s reason: “{text}”",
      disputeReason: "Reason: {text}",
      // a Stripe dispute on a booking already refunded (J1-d): recorded at £0
      disputeZero: "£0 (already refunded)",
      asked: "Asked for {amount}",
      askedOn: "Asked {date}",
      answeredOn: "You answered {date}",
      decidedOn: "Decided by ReadTraining {date}",
      refundedOn: "Refunded {date}",
      // how the money goes back, after its amount (refunds.back_via; wallet credit says nothing here)
      via: { stripe: "to the card", bank: "by bank transfer" },
      openedOn: "Opened {date}",
      closedOn: "Closed {date}",
      // our team answers the bank, not the provider (the notice above the card says we will contact them)
      evidence: "Send your evidence by {date}",
    },
  },
  orderStatuses: { paid: "Paid", incomplete: "Incomplete", cancelled: "Cancelled", refunded: "Refunded", partial: "Partially refunded", dispute: "In dispute", lost: "Disputed" },
  channels: { marketplace: "ReadTraining", website: "Website", manual: "Manual" },
  // how an order was paid, as the orders list and order page show it
  paymentMethods: { card: "Card", link: "Payment link", offline: "Offline payment", free: "Free enrolment" },
  // a learner's place on a cohort (student status): booked, moved here from another date, or cancelled
  studentStatuses: { enrolled: "Enrolled", rescheduled: "Rescheduled", cancelled: "Cancelled" },
  // the email templates a provider can send a learner from a cohort ("Select email template"), or write a new one; `body` is
  // paragraphs (joined with a blank line); {name} {course} {date} {where} {order} are filled in for each learner
  emailTemplates: [
    { key: "joining", label: "Joining instructions", subject: "Joining instructions for {course}", body: ["Hello {name},", "Your {course} course starts on {date} at {where}. Please arrive 15 minutes early with photo ID.", "See you there."] },
    { key: "confirmation", label: "Order confirmation", subject: "Your booking for {course} is confirmed", body: ["Hello {name},", "This confirms your place on {course}, {date}, at {where}. Your order number is {order}."] },
    { key: "reminder", label: "Course reminder", subject: "Reminder: {course} starts soon", body: ["Hello {name},", "A reminder that {course} starts on {date} at {where}."] },
    { key: "certificate", label: "Certificate ready", subject: "Your {course} certificate", body: ["Hello {name},", "Well done on completing {course}. Your certificate is ready."] },
  ],
  // Refund requests (M5-14; API provider.refunds, M5-13): a learner's own requests only. The owner, admin and accounts roles answer
  // them (a money decision, the user, 18 Dec); support reads them without amounts. Each request's state is worded by
  // orders.history.states (one map, guarded by lib/refundWords.test.mjs). 3 working days to answer (D2).
  // Next payout (M5-25; API provider.money.next): how much, when and why; never a reason our team typed (H1)
  nextPayout: {
    title: "Next payout",
    headline: "{amount} on {day}",
    headlineNone: "Nothing to be paid on {day}",
    suspended: "Held: your account is suspended. Contact us.",
    period: "For courses delivered up to {date}.",
    see: "See what's in it",
    failed: "We couldn't load your next payout.",
    account: "Part of it goes to your Stripe account, which can't receive payouts yet.",
    carried: "{amount} is taken off this payout: the card fee on refunds isn't given back.",
    preparing: "An earlier payout is being prepared. We'll email you when it's sent.",
    preparingAmount: "An earlier payout of {amount} is ready to send. We'll email you when it's sent.",
    heldPayout: { account: "A payout is held until your Stripe account can receive payouts.", suspended: "Payouts are held while your account is suspended.", checking: "A payout is held while ReadTraining checks it." },
    heldTitle: "Held back",
    // changed: money given back on it after this payout's period ended (a refund, say): it goes into the next payout with that, netted
    heldReasons: { refund_request: "A refund request is open", dispute: "The payment is disputed", checking: "Being checked by ReadTraining", changed: "Given back on {date}, so it is paid together with that in the next payout" },
    laterTitle: "In a later payout",
    // a booking whose lines net to nothing or less (its sale paid out before, a refund since): never a bare minus
    refundedNothing: "Refunded: nothing to pay",
    // L2: a course finishing inside the period: this payout pays it once it has run
    finishingTitle: "In this payout once the course has run",
    // L4: what waits for the payout account
    accountHeld: "{amount} is held until your payout account is ready.",
    finishes: "The course finishes {date}",
    noDate: "Its date is still to be arranged",
  },
  // Payouts (M5-24; API provider.money.payouts / payout): sent payouts only (T4); the rest "being prepared", never our reasons
  payoutsPage: {
    preparing: "A payout is being prepared",
    preparingNote: "We'll email you when it's sent. Its amount shows here once it's ready.",
    preparingAmount: "{amount}, ready to send. We'll email you when it's sent.",
    accountNeeded: "Part of it goes to your Stripe account, which can't receive payouts yet.",
    finishSetup: "Finish setting up payouts",
    head: { ref: "Payout", sent: "Sent", how: "How", period: "Covers", amount: "Amount", booking: "Booking" },
    how: { transfer: "To your Stripe account", recorded: "Bank transfer from ReadTraining" },
    upTo: "Bookings up to {date}",
    lines: "{n} lines",
    total: "Total",
    none: "No payouts yet. Once a payout is sent, it shows here with the bookings in it.",
    notFound: "Payout not found",
    notFoundText: "It may not have been sent yet. Sent payouts are listed on your Payouts page.",
    failed: "We couldn't load your payouts.",
  },
  // All transactions (M5-23; API provider.money.transactions): the brief's nine columns
  transactions: {
    lead: "Sales are shown at the full price: a ReadTraining discount (a coupon or Skill Saver) never lowers your earning. The card fee isn't given back on a refund.",
    typeLabel: "Type",
    types: { all: "All types", purchase: "Sales", refund: "Refunds", cancel: "Cancellations", dispute: "Disputes lost", charge: "Charges", adjust: "Adjustments", payout: "Payouts" },
    typesOne: { purchase: "Sale", refund: "Refund", cancel: "Cancellation", dispute: "Dispute lost", charge: "Charge", adjust: "Adjustment", payout: "Payout" },
    head: { type: "Type", gross: "Gross", fee: "Card fee", net: "Net", marketplace: "Marketplace fee", earning: "Your earning", description: "Description", reference: "Reference", date: "Date" },
    totals: "Total ({n})",
    none: "No transactions yet. Sales, refunds and payouts appear here.",
    noneFiltered: "Nothing matches these filters.",
    failed: "We couldn't load your transactions.",
  },
  // All refunds (M5-22; API provider.money.refunds): every refund, cancellation and lost dispute, from the ledger, for the finance roles
  allRefunds: {
    lead: "Every refund, cancellation and lost dispute on your bookings. Amounts given back are at the full price; the card fee isn't given back on a refund, so your earning goes down by a little more than your share.",
    kindLabel: "Kind",
    kinds: { all: "All kinds", refund: "Refunds", cancel: "Cancellations", dispute: "Disputes lost" },
    kindsOne: { refund: "Refund", cancel: "Cancellation", dispute: "Dispute lost" },
    by: { customer: "The customer asked", readtraining: "By ReadTraining", bank: "The customer’s bank" },
    statusLabel: "Status",
    statusFilter: { all: "Any status", in_progress: "In progress", done: "Done" },
    statuses: { in_progress: "Refund in progress", done: "Refunded", lost: "Lost" },
    tones: { in_progress: "late", done: "muted", lost: "muted" },
    head: { day: "Date", order: "Booking", kind: "Kind", back: "Given back", off: "Off your earning", status: "Status" },
    totals: "{n} shown · {back} given back · {off} off your earnings",
    none: "Nothing refunded yet.",
    noneFiltered: "Nothing matches these filters.",
    failed: "We couldn't load your refunds.",
    days: {
      label: "Date", any: "Any date", anyOption: "Any time",
      presets: { today: "Today", week: "Last 7 days", month: "This month", lastMonth: "Last month" },
      presetsShown: { today: "Today", week: "Last 7 days", month: "This month", lastMonth: "Last month" },
      between: "{from} – {to}", since: "From {day}", until: "Up to {day}",
      custom: "Or choose the days", from: "From", to: "To", anyDay: "Any day", apply: "Apply",
    },
  },
  // Disputes (M5-21; API provider.disputes.list): the finance roles' list. The bank's reasons and Stripe's steps are the same words as the
  // dispute emails' and the admin's (apps/api lib/disputeMoney.mts; lib/disputeWords.test.mjs keeps them alike)
  disputes: {
    sections: { requests: "Refund requests", disputes: "Disputes", refunds: "All refunds" },
    sectionsLabel: "Refunds and disputes",
    statuses: { all: "All", open: "Open", won: "Won", lost: "Lost" },
    statusesLabel: "Disputes by status",
    evidenceNote: "A customer disputed these payments with their bank. Send your evidence to info@readtraining.co.uk with the booking reference in the subject: we send it to the bank for you.",
    empty: { all: "No disputes. When a customer disputes a payment with their bank, it shows here.", open: "No open disputes.", won: "No disputes won.", lost: "No disputes lost." },
    failed: "We couldn't load your disputes.",
    head: { order: "Booking", course: "Course", amount: "Amount", reason: "Bank’s reason", evidence: "Your evidence", status: "Status" },
    byHand: "raised with the customer’s bank",
    evidenceBy: "Send by {date}",
    evidenceLate: "Send it as soon as possible",
    noEvidence: "Nothing to send",
    step: "Stripe: {step}",
    fee: "Stripe’s dispute fee charged to you: {amount}",
    steps: { needs_response: "needs a response", warning_needs_response: "inquiry, needs a response", under_review: "under review", warning_under_review: "inquiry under review", won: "won", lost: "lost", warning_closed: "inquiry closed" },
    bankReasons: { fraudulent: "fraud (the card holder didn’t make it)", unrecognized: "not recognised", duplicate: "charged twice", product_not_received: "course not received", product_unacceptable: "course not as described", credit_not_processed: "refund not given", subscription_canceled: "subscription cancelled", general: "other" },
  },
  requests: {
    tabs: { waiting: "Waiting for you", accepted: "Accepted", rejected: "Rejected", done: "Done" },
    tabsLabel: "Refund requests",
    // what each tab holds, under the tabs
    about: {
      waiting: "Answer each request by its date. Oldest first.",
      accepted: "You accepted these. ReadTraining is processing them.",
      rejected: "You didn't accept these. The customer has been told why.",
      done: "Refunded, withdrawn by the customer, or decided by ReadTraining.",
    },
    empty: {
      waiting: "Nothing waiting for you. When a customer asks for a refund, it shows here.",
      accepted: "No accepted requests.",
      rejected: "No rejected requests.",
      done: "Nothing here yet.",
    },
    failed: "We couldn't load your refund requests.",
    // one request that couldn't be read (the pop-up says so, OR-13)
    readFailed: "We couldn't load this refund request. Check your connection, then try again.",
    tryAgain: "Try again",
    notFound: "This refund request was not found.",
    head: { request: "Request", learner: "Customer", course: "Course", amount: "Amount", reason: "Reason", answer: "Answer by", state: "Status" },
    paid: "Paid {amount}",
    asked: "Asked for {amount}",
    askedOn: "Asked {date}",
    answerBy: "Answer by {date}",
    late: "Answer was due {date}",
    lateNote: "Past the answer-by day: ReadTraining may now decide this request.",
    more: "More",
    less: "Less",
    noDate: "No date: self-paced, or to be arranged",
    answer: "Answer",
    view: "View",
    openOrder: "Open order",
    // the pop-up
    title: "Refund request {ref}",
    readTitle: "Refund request {ref}",
    theirReason: "Their reason",
    yourReply: "Your reply",
    ourNote: "ReadTraining’s reason",
    left: "Left to refund",
    leftNote: "What's left on the order after any earlier refund.",
    choose: "Your answer",
    nothingLeft: "Nothing is left to refund on this booking (it was refunded or disputed since), so this request can only be turned down.",
    choices: {
      full: { label: "Accept in full", hint: "Refund {amount}." },
      part: { label: "Accept part", hint: "Refund less than they asked. Tell them why." },
      reject: { label: "Reject", hint: "No refund. Tell them why." },
    },
    amount: "Amount to refund (£)",
    amountHint: "Up to {amount}.",
    reply: "Your reply",
    replyHint: { full: "Optional. The customer sees this.", part: "The customer sees this.", reject: "The customer sees this." },
    count: "{n} of 1,000 characters",
    send: "Send answer",
    sending: "Sending…",
    cancel: "Cancel",
    close: "Close",
    errors: {
      choose: "Choose your answer.",
      amount: "Enter an amount in pounds, such as 25 or 25.50.",
      tooMuch: "Enter {amount} or less.",
      noAmount: "Enter more than £0.",
      reply: "Tell the customer why, in at least 10 characters.",
    },
    done: { full: "Refund accepted. ReadTraining is now processing it.", part: "Part refund accepted. ReadTraining is now processing it.", reject: "Refund not accepted. The customer has been told why." },
    // the Dashboard's to-do row (agreed by the user, 18 Dec)
    todo: (n, date, late) => `${n === 1 ? "1 refund request" : `${n} refund requests`} waiting for your answer · ${late ? `the first was due ${date}` : `the first by ${date}`}`,
    todoLabel: (n) => `${n === 1 ? "1 refund request" : `${n} refund requests`} waiting for your answer`,
    todoCta: "Answer",
    // the order page, while a refund on it is open
    notice: {
      waiting: "The customer asked for a refund on {date}.",
      answerBy: "Answer by {date}.",
      teamAnswers: "Waiting for your team to answer.",
      accepted: "You accepted this refund. ReadTraining is processing it.",
      ours: "ReadTraining is refunding this booking.",
      answer: "Answer request",
      view: "View request",
    },
  },

  // the real New order page (M5-39, components/providerWorkspace/ProviderNewOrder.jsx; API provider.orders.*)
  newOrder: {
    steps: { customer: "Customer", courses: "Courses and learners", payment: "Payment and emails" },
    customerLead: "The person or company paying. Their receipt goes to this email, and so does the payment link.",
    coursesLead: "Add each course with the people going on it. A company can book several people at once.",
    noCourses: "You have no live courses yet. An order can be taken once our team has approved a course and it has dates.",
    courseN: (n) => `Course ${n}`,
    chooseCourse: "Choose a course",
    chooseDates: "Choose the dates",
    noDates: "No dates with places left",
    choosePackage: "Choose a package",
    started: "These dates have already started: the payment link lasts 30 minutes, so the customer pays during your call.",
    placesLeft: (n) => `${n} ${n === 1 ? "place" : "places"} left on these dates.`,
    learners: "Learners",
    learnerWord: "Learner ",
    copyCustomer: (many) => (many ? "Add the customer as a learner" : "Copy from customer"),
    laterTick: "The customer fills in who is going when they pay",
    later: "The customer fills in who is going on the payment page, before paying.",
    // more than 10 places on a payment link, with the tick above off
    bigGroup: "Booking a big group? Tick the box above, and the customer adds who is going on the payment page.",
    paste: {
      open: "Paste a list",
      label: "Paste the learners",
      hint: "One learner per line, like “Abdul Wahab, abdul@example.com”, with a phone number if you have it. Rows copied from a spreadsheet work too.",
      add: "Add learners",
      cancel: "Cancel",
      empty: "Paste at least one learner: a name and an email on each line.",
      done: (n, places, unnamed) => `${n} ${n === 1 ? "learner" : "learners"} added.${places ? ` Places is now ${places}.` : ""}${unnamed ? ` ${unnamed === 1 ? "One needs its" : `${unnamed} need their`} first or last name typed in below.` : ""}`,
      bad: (n) => `${n === 1 ? "This line has" : `These ${n} lines have`} no email address. Add one, or delete ${n === 1 ? "the line" : "them"}.`,
      twice: (n) => `${n === 1 ? "This line has" : `These ${n} lines have`} more than one email address. Keep the learner’s own, or put each person on a line of their own.`,
      full: "One course takes up to 500 learners: the lines left here didn’t fit.",
    },
    // the review's learner table
    reviewLearners: (n) => (n === 1 ? "Learner" : `Learners (${n})`),
    showAll: (n) => `Show all ${n} learners`,
    showFewer: "Show fewer",
    firstAidShort: { have: "Has a certificate", need: "Needs first aid" },
    firstAidQuestion: "Do they have a valid Emergency First Aid at Work certificate?",
    firstAid: { have: "Yes, they have one", need: "No, they need first aid" },
    firstAidAsk: (price) => `An SIA licence needs first aid: ask each learner.${price ? ` Those who need it are charged your first aid price, ${price}.` : " You don’t sell first aid, so those who need it take it elsewhere before the course."}`,
    firstAidFree: "A free place never includes first aid: learners who need it arrange it themselves.",
    addCourse: "Add another course",
    howPaid: "How does the customer pay?",
    methods: {
      payment_link: { label: "Card, by payment link", hint: "We email the customer a payment link. They type their card into our secure payment page: card details are never taken over the phone or typed here. Their places are held until the link ends." },
      free: { label: "Free place", hint: "The customer pays nothing and you receive nothing for it. No first aid is included." },
    },
    linksOff: "Payment links are coming soon. Until then you can give a free place, or ask the customer to book on the website.",
    nothingToChoose: "Only the owner and admins can give free places, so there is no way to take this order yet.",
    receiptTick: "Email the booking confirmation and receipt to the customer",
    joiningTick: "Email joining instructions to each learner",
    // left off, learners get no email about the booking at all (M5-40; outside review #4, #4)
    joiningHint: "With the dates, venue or joining link. Left off, learners aren’t emailed about this booking, nor if its date is cancelled, changed or moved.",
    whenPaid: "Sent once they have paid.",
    receipt: "Receipt to the customer",
    joining: "Joining instructions to each learner",
    noEmails: "None",
    summary: {
      title: "Order summary",
      choose: "Choose each course’s dates and places to see the price.",
      working: "Working out the price…",
      failed: "We couldn’t work out the price. Check your connection.",
      pays: "The customer pays",
      free: "Free",
      cardFee: "Comes off your share: card fee",
      platformFee: "Comes off your share: ReadTraining’s commission",
      receive: "You receive",
      feesNote: "The fees come off your share, never on top of the customer’s price. Prices include any VAT you charge.",
      vatNote: "The customer pays the course’s price, including any VAT you charge.",
      freeNote: "A free place: the customer pays nothing and you receive nothing.",
      lasts: "The payment link lasts until {date}.",
      quick: "These dates are tomorrow, today or under way, so the link lasts 30 minutes, until {date}: the customer pays during your call.",
    },
    review: "Review order",
    updatingPrice: "Updating price…",
    reviewTitle: "Check the order, then place it",
    backToEdit: "Back to edit",
    placing: "Placing order…",
    placeLink: "Place order and send link",
    placeFree: "Place order",
    cantBook: (n, title, why) => `Course ${n}${title ? `, ${title},` : ""} can’t be booked: ${why}`,
    failed: "We couldn’t place the order. Try again.",
    placed: { payment_link: "Order placed. The payment link is on its way to {email}.", free: "Order placed. The customer’s free place is booked." },
  },
  payments: {
    card: { label: "Payment via card", hint: "Take the card details on the phone." },
    link: { label: "Payment via link", hint: "The customer pays by email. Places are held for 48 hours." },
    offline: { label: "Offline payment", hint: "Bank transfer, invoice or cash. Mark the order paid when the money arrives." },
    free: { label: "Enrol for free", hint: "No payment. For staff, resits or goodwill." },
  },
  // course activity types, in order
  lessonTypes: {
    text: { label: "Text", icon: "icon-document" },
    download: { label: "Download / Resource", icon: "icon-cloud" },
    assignment: { label: "Assignment", icon: "icon-edit" },
    quiz: { label: "Quiz", icon: "icon-check" },
    video: { label: "Video", icon: "icon-play-button" },
    certificate: { label: "Certificate", icon: "icon-badge" },
    scorm: { label: "Scorm", icon: "icon-play" },
  },
  perkTypes: { included: "Included", excluded: "Not included", course: "Course included", noCourse: "Course not included" },
  tiers: [
    { key: "saver", label: "Saver" },
    { key: "flexi", label: "Flexi", badge: "Most popular" },
    { key: "premium", label: "Premium" },
  ],
  clrFields: [
    { key: "name", label: "Full name" },
    { key: "dob", label: "Date of birth" },
    { key: "gender", label: "Gender" },
    { key: "result", label: "Course result" },
    { key: "dispatch", label: "Certificate dispatch date" },
  ],
  roles: [
    { key: "admin", label: "Admin", can: "Everything except removing the account owner" },
    { key: "tutor", label: "Tutor", can: "Their cohorts: students, learning records and results" },
    { key: "course_editor", label: "Course editor", can: "Courses, their dates and venues, and FAQs" },
    { key: "support", label: "Customer support", can: "Learners, orders and refund requests" },
    { key: "sales", label: "Sales executive", can: "Orders, new orders and enquiries" },
    { key: "accounts", label: "Accounts analyst", can: "Orders, earnings and VAT" },
    { key: "marketing", label: "Marketing executive", can: "Course pages, SEO and reviews" },
    { key: "assistant", label: "Account assistant", can: "View everything, change nothing" },
  ],

  settingsTabs: [
    { key: "info", label: "Provider information" },
    { key: "terms", label: "Cancellation and terms" },
    { key: "faqs", label: "FAQs" },
    { key: "vat", label: "VAT" },
    { key: "payouts", label: "Payouts" },
    { key: "affiliate", label: "Affiliate" },
    { key: "emails", label: "Emails" },
    { key: "qa", label: "Q&A" },
    { key: "integrations", label: "Integrations" },
  ],


  fee: { commission: 30, card: 3 },
};

// ---- demo records ----------------------------------------------------------------------------------------------------------

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// DEMO: one provider with a few months of trading, relative to the first time this browser opens the workspace.
export function seedProvider(now = Date.now()) {
  const d = (n) => iso(now + n * DAY);
  const at = (n, h = 10) => now + n * DAY + (h - 12) * 3600000;

  const learners = [
    ["Aisha", "Rahman", "aisha.rahman@example.co.uk", "07700 900112", "Brightcare Homes"],
    ["Tom", "Whitfield", "tom.whitfield@example.co.uk", "07700 900245", ""],
    ["Priya", "Nair", "priya.nair@example.co.uk", "07700 900318", "Northline Facilities"],
    ["Callum", "Reid", "callum.reid@example.co.uk", "07700 900427", ""],
    ["Grace", "Okafor", "grace.okafor@example.co.uk", "07700 900533", "Brightcare Homes"],
    ["Daniel", "Hughes", "daniel.hughes@example.co.uk", "07700 900641", "NightSafe Venues"],
    ["Sophie", "Turner", "sophie.turner@example.co.uk", "07700 900756", ""],
    ["Marek", "Nowak", "marek.nowak@example.co.uk", "07700 900869", "NightSafe Venues"],
    ["Hannah", "Lewis", "hannah.lewis@example.co.uk", "07700 900974", ""],
    ["Kwame", "Mensah", "kwame.mensah@example.co.uk", "07700 900183", "Northline Facilities"],
    ["Ellie", "Brooks", "ellie.brooks@example.co.uk", "07700 900292", ""],
    ["Ravi", "Patel", "ravi.patel@example.co.uk", "07700 900361", "Brightcare Homes"],
  ].map(([first, last, email, phone, company], i) => ({ id: `L${101 + i}`, first, last, email, phone, company, town: ["Leeds", "Bradford", "Wakefield", "Huddersfield", "Halifax"][i % 5], added: at(-120 + i * 7) }));

  const venues = [
    { id: "V1", name: "Northfield Training Centre", street: "14 Wellington Street", city: "Leeds", postcode: "LS1 4DL", active: true },
    { id: "V2", name: "The Exchange Rooms", street: "2 Albion Place", city: "Bradford", postcode: "BD1 1RU", active: true },
    { id: "V3", name: "Riverside Business Hub", street: "Unit 5, Calder Wharf", city: "Wakefield", postcode: "WF1 5PF", active: false },
  ];

  const faqs = [
    { id: "F1", q: "What should I bring on the day?", a: "Photo ID, a pen and comfortable clothes. Lunch is not provided, but there are cafes close by." },
    { id: "F2", q: "Is the certificate accepted by employers?", a: "Yes. Our first aid courses are regulated qualifications that meet the HSE's guidance for workplace first aiders." },
    { id: "F3", q: "Can I change my date?", a: "Yes, up to 5 working days before the course for free. After that a fee may apply." },
    { id: "F4", q: "Is there parking at the venue?", a: "There is a pay and display car park on Wellington Street, 2 minutes' walk away." },
  ];

  const perk = (heading, items) => ({ heading, description: "", items });
  const packages = [
    {
      id: "P1", name: "First aid bundles", active: true, created: at(-90),
      features: [perk("Course essentials", [{ type: "included", text: "Regulated certificate, valid 3 years" }, { type: "included", text: "Course book" }])],
      tiers: {
        saver: { price: 210, discount: 0, perks: [perk("Changes", [{ type: "excluded", text: "Free date change" }])] },
        flexi: { price: 235, discount: 15, perks: [perk("Changes", [{ type: "included", text: "One free date change" }])] },
        premium: { price: 265, discount: 30, perks: [perk("Changes and resits", [{ type: "included", text: "Free date changes" }, { type: "included", text: "One free resit" }]), perk("Extra course", [{ type: "course", courseId: "C5", text: "Manual Handling (online)" }])] },
      },
    },
    {
      id: "P2", name: "SIA licence packages", active: true, created: at(-70),
      features: [perk("Course essentials", [{ type: "included", text: "Level 2 award, exams included" }, { type: "included", text: "Emergency First Aid at Work" }])],
      tiers: {
        saver: { price: 265, discount: 0, perks: [perk("Licence application", [{ type: "excluded", text: "We apply for your licence" }])] },
        flexi: { price: 299, discount: 20, perks: [perk("Licence application", [{ type: "included", text: "We check and send your SIA application" }])] },
        premium: { price: 349, discount: 40, perks: [perk("Licence and jobs", [{ type: "included", text: "We check and send your SIA application" }, { type: "included", text: "Introductions through Security Jobs" }])] },
      },
    },
  ];

  const settings = (extra = {}) => ({
    modes: [],
    clr: { enabled: false, fields: ["name", "result"], custom: [] },
    reschedule: { enabled: true, paid: false, fee: 0 },
    resit: { exam: false, allowed: false, paid: false, title: "", price: 0 },
    confirmation: "Thank you for booking. Your joining instructions arrive 5 days before the course with the venue details and what to bring.",
    seo: { title: "", description: "", keywords: [] },
    marketplace: true,
    ...extra,
  });
  const courses = [
    {
      id: "C1", title: "Emergency First Aid at Work", subtitle: "One-day regulated qualification for workplace first aiders in low-risk settings.",
      details: "Learn to deal with an emergency at work until help arrives: CPR, choking, bleeding, burns and shock. Practical assessment on the day.",
      format: "classroom", level: "beginner", category: "first-aid", features: ["1 day", "Certificate valid 3 years", "Ofqual regulated"],
      objectives: ["Give CPR to an adult and use a defibrillator", "Help someone who is choking", "Control bleeding and treat shock", "Manage an unresponsive casualty"],
      topics: [{ title: "Your role as a first aider", text: "What you must do, record and report." }, { title: "Life-saving skills", text: "CPR, AED, recovery position and choking." }],
      faqs: ["F1", "F2", "F3"], venues: ["V1", "V2"], media: [{ type: "image", src: "/assets/img/coursesCards/1.png", alt: "" }],
      status: "approved", enrolment: "public", pricing: { type: "flat", price: 95 }, curriculum: [],
      settings: settings({ clr: { enabled: true, fields: ["name", "dob", "result", "dispatch"], custom: [] }, resit: { exam: true, allowed: true, paid: true, title: "Practical reassessment", price: 25 }, seo: { title: "Emergency First Aid at Work course in Leeds", description: "One-day EFAW course in Leeds and Bradford.", keywords: ["efaw", "first aid leeds"] } }),
      updated: at(-12), rating: 4.8,
    },
    {
      id: "C2", title: "First Aid at Work", subtitle: "Three-day qualification for first aiders in higher-risk workplaces.",
      details: "Everything in the one-day course plus fractures, head and spinal injuries, poisoning, asthma, diabetes and more.",
      format: "classroom", level: "intermediate", category: "first-aid", features: ["3 days", "Certificate valid 3 years"],
      objectives: ["Assess an incident and call for help", "Give CPR and use a defibrillator", "Treat fractures and suspected spinal injuries", "Recognise major illnesses and give first aid"],
      topics: [], faqs: ["F1", "F2"], venues: ["V1"], media: [{ type: "image", src: "/assets/img/coursesCards/2.png", alt: "" }],
      status: "approved", enrolment: "public", pricing: { type: "tiered", packageId: "P1" }, curriculum: [],
      settings: settings({ clr: { enabled: true, fields: ["name", "dob", "result"], custom: [] } }), updated: at(-30), rating: 4.7,
    },
    {
      id: "C3", title: "SIA Door Supervisor", subtitle: "Six-day course for the Level 2 Award for Door Supervisors in the Private Security Industry.",
      details: "The licence-linked qualification you need to apply for an SIA door supervisor licence, with physical intervention skills.",
      format: "classroom", level: "beginner", category: "security", features: ["6 days", "Exams included", "Licence-linked"],
      objectives: ["Explain the law that applies to door supervisors", "Manage conflict and stay safe", "Use physical intervention safely", "Deal with emergencies and incidents"],
      topics: [], faqs: ["F1", "F3", "F4"], venues: ["V2"], media: [{ type: "image", src: "/assets/img/coursesCards/3.png", alt: "" }],
      status: "approved", enrolment: "public", pricing: { type: "tiered", packageId: "P2" }, curriculum: [],
      settings: settings({ resit: { exam: true, allowed: true, paid: true, title: "Exam resit (one unit)", price: 45 } }), updated: at(-21), rating: 4.6,
    },
    {
      id: "C4", title: "Fire Marshal", subtitle: "Half-day live online course for fire marshals and wardens.",
      details: "Fire safety law, how fires start and spread, evacuation and using extinguishers, taught live by video.",
      format: "live-online", level: "beginner", category: "health-and-safety", features: ["Half day", "Live by video"],
      objectives: ["Explain fire safety law at work", "Carry out fire marshal checks", "Lead an evacuation", "Choose the right extinguisher"],
      topics: [], faqs: ["F2"], venues: [], media: [], status: "approved", enrolment: "public", pricing: { type: "flat", price: 65 }, curriculum: [],
      settings: settings(), updated: at(-40), rating: 4.5,
    },
    {
      id: "C5", title: "Manual Handling", subtitle: "On-demand course on lifting and carrying safely, with a short assessment.",
      details: "Learn the law, how injuries happen and the TILE assessment, then show what you know in a 10-question quiz.",
      format: "self-paced", level: "beginner", category: "health-and-safety", features: ["About 90 minutes", "Certificate on passing"],
      objectives: ["Explain the Manual Handling Operations Regulations", "Use TILE to assess a task", "Lift and carry with a safe technique", "Know when to ask for help or equipment"],
      topics: [], faqs: [], venues: [], media: [], status: "approved", enrolment: "public", pricing: { type: "flat", price: 25 },
      curriculum: [
        { id: "S1", title: "Why manual handling matters", lessons: [
          { id: "LS1", type: "video", title: "How back injuries happen", minutes: 6 },
          { id: "LS2", type: "text", title: "The law in plain words", minutes: 8 },
        ] },
        { id: "S2", title: "Assessing and lifting", lessons: [
          { id: "LS3", type: "text", title: "The TILE assessment", minutes: 10 },
          { id: "LS4", type: "video", title: "A safe lift, step by step", minutes: 7 },
          { id: "LS5", type: "download", title: "TILE checklist (PDF)", minutes: 2 },
        ] },
        { id: "S3", title: "Assessment", lessons: [{ id: "LS6", type: "quiz", title: "Final quiz: 10 questions", minutes: 15, pass: 80 }] },
      ],
      settings: settings(), updated: at(-50), rating: 4.4,
    },
    {
      id: "C6", title: "Working at Height", subtitle: "One-day course on planning and doing work at height safely.",
      details: "The Work at Height Regulations, risk assessment, ladders, towers and fall protection.",
      format: "classroom", level: "beginner", category: "construction", features: ["1 day"],
      objectives: ["Explain the Work at Height Regulations", "Plan work at height", "Choose and inspect equipment", "Use ladders and towers safely"],
      topics: [], faqs: ["F1"], venues: ["V1"], media: [], status: "pending", enrolment: "public", pricing: { type: "flat", price: 120 }, curriculum: [],
      settings: settings(), updated: at(-2), rating: 0,
    },
    {
      id: "C7", title: "COSHH Awareness", subtitle: "", details: "", format: "self-paced", level: "beginner", category: "health-and-safety", features: [],
      objectives: [], topics: [], faqs: [], venues: [], media: [], status: "draft", enrolment: "private", pricing: { type: "flat", price: 0 }, curriculum: [],
      settings: settings(), updated: at(-1), rating: 0,
    },
  ];

  // what the new-course wizard asks: sub-category and topic (slugs from the catalogue list), compliance or not, performance
  // model, Skill Saver
  const setup = {
    C1: ["workplace-first-aid", "emergency-first-aid-at-work", "compliance", true],
    C2: ["workplace-first-aid", "first-aid-at-work", "compliance", true],
    C3: ["sia-licence-training", "door-supervisor", "compliance", true],
    C4: ["fire-safety", "fire-marshal", "compliance", false],
    C5: ["manual-handling", "", "compliance", false],
    C6: ["plant-and-access", "working-at-height", "compliance", false],
    C7: ["hazardous-substances", "coshh", "compliance", false],
  };
  courses.forEach((c) => {
    const [subcategory, topic, type, skillSaver] = setup[c.id];
    Object.assign(c, { subcategory, topic, type, sharedLanding: type === "compliance", model: "bookings", skillSaver });
    c.settings.assignmentEmail = "";
  });

  const team = [
    { id: "T1", name: "Joanne Fielding", email: "joanne@northfieldsafety.co.uk", role: "admin", status: "active", owner: true },
    { id: "T2", name: "Mark Ellison", email: "mark@northfieldsafety.co.uk", role: "tutor", status: "active" },
    { id: "T3", name: "Samira Haddad", email: "samira@northfieldsafety.co.uk", role: "tutor", status: "active" },
    { id: "T4", name: "", email: "bookings@northfieldsafety.co.uk", role: "support", status: "pending" },
  ];

  const s = (n, from = "09:30", to = "16:30") => ({ date: d(n), end: d(n), from, to });
  const cohorts = [
    { id: "K1", courseId: "C1", sessions: [s(-34)], venueId: "V1", tutorId: "T2", price: 95, max: 12, details: "", cancelled: false },
    { id: "K2", courseId: "C3", sessions: [-15, -14, -13, -12, -11, -10].map((n) => s(n, "09:00", "17:00")), venueId: "V2", tutorId: "T3", price: 299, packageId: "P2", max: 14, details: "Bring two forms of ID for the exams.", cancelled: false },
    { id: "K3", courseId: "C1", sessions: [s(-3)], venueId: "V2", tutorId: "T2", price: 95, max: 12, details: "", cancelled: false },
    { id: "K4", courseId: "C4", sessions: [s(0, "09:00", "12:30")], venueId: "", tutorId: "T3", price: 65, max: 20, details: "The joining link is in your joining instructions.", cancelled: false },
    { id: "K5", courseId: "C1", sessions: [s(6)], venueId: "V1", tutorId: "T2", price: 95, max: 12, details: "", cancelled: false },
    { id: "K6", courseId: "C2", sessions: [s(9), s(10), s(11)], venueId: "V1", tutorId: "T2", price: 235, packageId: "P1", max: 12, details: "", cancelled: false },
    { id: "K7", courseId: "C3", sessions: [20, 21, 22, 23, 24, 25].map((n) => s(n, "09:00", "17:00")), venueId: "V2", tutorId: "T3", price: 299, packageId: "P2", max: 14, details: "Bring two forms of ID for the exams.", cancelled: false },
    { id: "K8", courseId: "C4", sessions: [s(13, "13:30", "17:00")], venueId: "", tutorId: "T3", price: 65, max: 20, details: "", cancelled: true },
    { id: "K9", courseId: "C1", sessions: [s(27)], venueId: "V2", tutorId: "", price: 95, max: 12, details: "", cancelled: false },
  ];
  const palette = ["purple", "blue", "green", "orange", "red"];
  cohorts.forEach((k, i) => (k.colour = palette[i % palette.length]));

  // orders: [ref, days ago, channel, status, payment, customer index, [courseId, cohortId, plan, price, learner indexes], refunded]
  const rows = [
    ["NF-24811", -40, "marketplace", "paid", "card", 0, ["C1", "K1", "", 95, [0, 4, 11]], 0],
    ["NF-24816", -38, "website", "paid", "card", 1, ["C1", "K1", "", 95, [1]], 0],
    ["NF-24830", -30, "marketplace", "paid", "card", 5, ["C3", "K2", "flexi", 299, [5, 7]], 0],
    ["NF-24835", -28, "manual", "paid", "offline", 2, ["C3", "K2", "saver", 265, [2, 9]], 0],
    ["NF-24842", -26, "marketplace", "refunded", "card", 3, ["C3", "K2", "premium", 349, [3]], 349],
    ["NF-24851", -20, "marketplace", "paid", "card", 6, ["C1", "K3", "", 95, [6]], 0],
    ["NF-24857", -17, "website", "paid", "card", 8, ["C1", "K3", "", 95, [8, 10]], 0],
    ["NF-24863", -14, "marketplace", "paid", "card", 10, ["C4", "K4", "", 65, [10]], 0],
    ["NF-24870", -11, "marketplace", "partial", "card", 0, ["C2", "K6", "flexi", 235, [0, 4, 11]], 235],
    ["NF-24874", -9, "manual", "incomplete", "link", 9, ["C2", "K6", "saver", 210, [9]], 0],
    ["NF-24879", -7, "marketplace", "paid", "card", 7, ["C3", "K7", "flexi", 299, [7]], 0],
    ["NF-24883", -6, "marketplace", "dispute", "card", 3, ["C1", "K5", "", 95, [3]], 0],
    ["NF-24888", -4, "website", "paid", "card", 1, ["C5", "", "", 25, [1, 6]], 0],
    ["NF-24892", -3, "marketplace", "paid", "card", 2, ["C1", "K5", "", 95, [2]], 0],
    ["NF-24895", -2, "marketplace", "cancelled", "card", 8, ["C4", "K8", "", 65, [8]], 0],
    ["NF-24899", -1, "marketplace", "paid", "card", 5, ["C3", "K7", "premium", 349, [5]], 0],
  ];
  const orders = rows.map(([ref, ago, channel, status, payment, cust, [courseId, cohortId, plan, price, ls], refunded]) => {
    const c = learners[cust];
    return {
      ref, at: at(ago, 11), channel, status, payment,
      customer: { first: c.first, last: c.last, email: c.email, phone: c.phone, company: c.company, address: "", city: "Leeds", postcode: "" },
      lines: [{ courseId, cohortId, plan, price, qty: ls.length, learnerIds: ls.map((i) => learners[i].id) }],
      total: price * ls.length, refunded, notes: [],
    };
  });

  // a booking for each learner on each order line; past cohorts have results
  const enrolments = [];
  orders.forEach((o) => {
    if (o.status === "cancelled" || o.status === "refunded") return;
    o.lines.forEach((l) => l.learnerIds.forEach((learnerId, i) => {
      if (o.status === "partial" && i === 2) return;
      enrolments.push({ id: `E${enrolments.length + 1}`, orderRef: o.ref, cohortId: l.cohortId, courseId: l.courseId, learnerId, attended: null, result: null, certificate: null, progress: l.cohortId ? null : 40 * (i + 1), clr: {} });
    }));
  });
  const done = (cohortId, certify) => enrolments.filter((e) => e.cohortId === cohortId).forEach((e, i) => {
    e.attended = true;
    e.result = i === 1 && cohortId === "K2" ? "fail" : "pass";
    if (certify && e.result === "pass") e.certificate = { no: `NF-${cohortId}-${100 + i}`, issued: at(cohortId === "K1" ? -32 : -8) };
  });
  done("K1", true);
  done("K2", true);
  done("K3", false);

  const refunds = [
    { id: "RR1", orderRef: "NF-24842", learnerId: "L104", at: at(-24), amount: 349, reason: "Can't attend: started a new job that week.", status: "approved", note: "Full refund, more than 10 days before.", decided: at(-23) },
    { id: "RR2", orderRef: "NF-24870", learnerId: "L112", at: at(-10), amount: 235, reason: "Staff member has left the company.", status: "approved", note: "One of three places refunded.", decided: at(-9) },
    { id: "RR3", orderRef: "NF-24892", learnerId: "L103", at: at(-1, 15), amount: 95, reason: "My manager booked me on the wrong date. Can I have a refund or a different date?", status: "open", note: "" },
  ];
  // each request keeps the learner's booking reference, which stays after the refund frees the place
  refunds.forEach((r, i) => {
    const e = enrolments.find((x) => x.orderRef === r.orderRef && x.learnerId === r.learnerId);
    r.bookingRef = e ? e.id.replace(/^E/, "B-") : `B-${90 + i}`;
  });


  const qa = [
    { id: "QA1", courseId: "C3", question: "Do I need a first aid certificate before I start?", answer: "No. Emergency First Aid at Work is part of this course.", from: "provider", at: at(-60) },
    { id: "QA2", courseId: "C1", question: "Is the course suitable if I have a bad knee?", answer: "", from: "learner", name: "Sophie T.", at: at(-2) },
  ];

  const notifications = [
    { id: "N1", at: at(-1, 15), text: "Priya Nair submitted a refund request for Emergency First Aid at Work", href: "/provider/orders/NF-24892", read: false },
    { id: "N3", at: at(-2), text: "Working at Height was sent for review", href: "/provider/courses/C6", read: true },
    { id: "N4", at: at(-6), text: "Order NF-24883 is in dispute. Send your evidence within 7 days.", href: "/provider/orders/NF-24883", read: false },
    { id: "N5", at: at(-9), text: "New order NF-24879 from Marek Nowak for SIA Door Supervisor", href: "/provider/orders/NF-24879", read: true },
  ];
  // older ones, as the list keeps them: a note for each website or ReadTraining order
  const titleOf = (id) => courses.find((c) => c.id === id)?.title || "a course";
  notifications.push(
    ...orders.filter((o) => o.channel !== "manual" && o.at < at(-10)).map((o, i) => ({ id: `N${20 + i}`, at: o.at, text: `New order ${o.ref} from ${o.customer.first} ${o.customer.last} for ${titleOf(o.lines[0].courseId)}`, href: `/provider/orders/${o.ref}`, read: true })),
  );

  return {
    version: 3,
    seededAt: now,
    org: {
      name: "Northfield Safety Training", slug: "northfield-safety-training", city: "Leeds",
      headline: "First aid, fire and security training across West Yorkshire",
      bio: "Family-run training centre in Leeds since 2009. Small groups, practical courses and tutors who still work in the field.",
      facebook: "", linkedin: "https://www.linkedin.com/company/northfield-safety-training", youtube: "",
      policy: "Cancel more than 10 working days before the course for a full refund. Between 5 and 10 working days, we refund 50%. Within 5 working days we can move you to another date for a £20 fee.",
      terms: "Bookings are confirmed when paid. Learners must bring photo ID. Certificates are issued once every assessment is passed. We may move a course to another date or venue if numbers are too low, and offer a full refund if the new date does not suit.",
    },
    me: { id: "T1", name: "Joanne Fielding", email: "joanne@northfieldsafety.co.uk", role: "Account owner" },
    courses, cohorts, venues, faqs, packages, team, learners, orders, enrolments, refunds, qa, notifications,
  };
}
