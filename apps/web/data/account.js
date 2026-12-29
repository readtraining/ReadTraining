import { CATALOGUE_HREF } from "@/lib/routes";
import { contactHref } from "@/lib/forms";
// The customer account (/account): dashboard, bookings (history, details, cancellation request), saved courses and profile.
// Structured as the large booking sites do it and as Baymard's account research recommends: a short menu of a few clear pages,
// the next booking first, and every booking task (details, receipt, change of date, cancellation) one step from the booking.
// A learner's account sits behind its log-in ("Access your courses, bookings, and dashboard"); the wording here is ours.
// Bookings (lib/myBookings.js, API me.bookings.*), saved cards (API me.cards) and the wallet (API me.wallet) are real.

export const account = {
  title: "My account",
  // the client's account menu (My learning, Payment methods, User wallet, Purchase history, Account setting), plus our
  // dashboard and saved courses
  nav: [
    { key: "dashboard", label: "Dashboard", href: "/account", icon: "icon-bar-chart-2" },
    { key: "learning", label: "My learning", href: "/account/learning", icon: "icon-online-learning" },
    { key: "purchases", label: "Purchase history", href: "/account/purchases", icon: "icon-document" },
    { key: "notifications", label: "Notifications", href: "/account/notifications", icon: "icon-notification" },
    { key: "payments", label: "Payment methods", href: "/account/payment-methods", icon: "icon-badge" },
    { key: "wallet", label: "Wallet", href: "/account/wallet", icon: "icon-basket" },
    { key: "saved", label: "Saved courses", href: "/account/saved", icon: "icon-bookmark" },
    { key: "settings", label: "Account settings", href: "/account/settings", icon: "icon-setting" },
  ],
  signOut: "Sign out",
  // Switch account: the identities on this login, the current one marked, and how to add the ones missing
  switchAccount: {
    title: "Switch account",
    current: "Current",
    admin: { label: "Admin panel", sub: "ReadTraining team", href: "/admin" },
    student: { label: "Student account", sub: "My learning and bookings", href: "/account" },
    provider: { sub: "Provider account", href: "/provider" },
    business: { sub: "Business account", href: "/business" },
    becomeProvider: { label: "Become a provider", sub: "List and run your courses", href: "/provider/onboarding" },
    // invited to a provider's team and not joined yet (useSwitchAccount): instead of Become a provider
    joinProvider: { label: (provider) => `Join ${provider}`, sub: "Accept your invitation", href: "/provider/join" },
    createBusiness: { label: "Create a business account", sub: "Buy and manage team training", href: "/business/create" },
  },
  noAccess: {
    back: "Go to my account",
    provider: {
      eyebrow: "Provider workspace",
      title: "This page is for training providers",
      heading: "You don't have a provider account yet",
      text: "Provider pages are only open to people who run a training provider on ReadTraining. Add a provider account to your login to list and run your courses.",
      cta: { label: "Become a provider", href: "/provider/onboarding" },
    },
    // someone whose provider application was not approved: the team's reason, and applying again reopens it
    providerRejected: {
      eyebrow: "Provider workspace",
      title: "Your provider application",
      heading: "Your application for {name} wasn't approved",
      reason: "Our team's reason:",
      text: "You can apply again with updated details, and our team will review it.",
      cta: { label: "Apply again", href: "/provider/onboarding" },
    },
    business: {
      eyebrow: "Business account",
      title: "This page is for business accounts",
      heading: "You don't have a business account yet",
      text: "Business pages are only open to members of a business account. Create one to buy training for your team and manage it in one place.",
      cta: { label: "Create a business account", href: "/business/create" },
    },
    unavailable: {
      eyebrow: "Something went wrong",
      title: "We couldn't open this page",
      heading: "We couldn't check your access",
      text: "This is usually brief. Please try again in a moment.",
      cta: null,
      retry: "Try again",
    },
  },

  dashboard: {
    greeting: "Hello, {name}",
    lead: "Your courses and bookings in one place.",
    next: { title: "Your next course", none: "You have no upcoming courses.", cta: { label: "Find a course", href: CATALOGUE_HREF } },
    // the page head's main button
    action: { label: "Find a course", href: CATALOGUE_HREF },
    // each number links to its page, with a short line saying what it means
    stats: {
      // `n`: how many are to come; none dated (self-paced, or dates still to be arranged) is never "nothing booked"
      upcoming: { label: "Upcoming courses", hint: (next, n = 0) => (next ? `Next on ${next}` : n ? "Start any time, or date to come" : "Nothing booked yet") },
      completed: { label: "Completed courses", hint: "See them in My learning" },
      purchases: { label: "Purchases", hint: "Receipts in Purchase history" },
      saved: { label: "Saved courses", hint: (n) => (n ? "Ready to compare" : "Tap the heart on a course") },
    },
    // the courses after the next one (the next one has its own card above)
    upcoming: { title: "Also coming up", all: "View my learning" },
    help: {
      title: "Need to change something?",
      items: [
        { label: "Change a course date", href: "/help-centre/changes-and-refunds/change-your-course-date" },
        { label: "Cancel a booking", href: "/help-centre/changes-and-refunds/cancel-a-booking" },
        { label: "Get your certificate", href: "/help-centre/booking-a-course/get-your-certificate" },
        { label: "Contact us", href: contactHref("booking") },
      ],
    },
  },

  // My learning: every course booked, as the buyer or as one of its learners, one card each (API me.bookings.learning)
  learning: {
    title: "My learning",
    lead: "Your courses, upcoming and completed, with when and where they run.",
    tabs: { upcoming: "Upcoming", completed: "Completed" },
    view: "View booking",
    loading: "Loading your courses…",
    failed: "We couldn't load your courses right now.",
    // shown while the account's email isn't confirmed: bookings made for this email by someone else, or before signing in, show once it is
    confirmEmail: "Confirm your email address to see courses booked for you by someone else. We sent you a link when you signed up.",
    dateCancelled: "This date was cancelled. Whoever booked it can choose a full refund or another date.",
    join: { text: "This course runs live online.", link: "Join the session" },
    selfPaced: "{provider} emails your log-in for the online course.",
    empty: {
      upcoming: { title: "No upcoming courses", text: "Courses you book show here until they finish." },
      completed: { title: "No completed courses yet", text: "Courses show here once you have finished them." },
    },
  },

  // Notifications: the header's bell (M4-45)
  notifications: { title: "Notifications", lead: "Updates on your bookings, newest first." },

  // Purchase history: every booking paid for, with its receipt (API me.bookings.purchases)
  purchases: {
    // what was given back, on each purchase's line; while a refund Stripe couldn't make is sorted out, it is still on its way (OR-9)
    given: "{amount} refunded",
    givenPending: "{amount} being refunded",
    title: "Purchase history",
    lead: "Every booking you paid for, what you paid and how, and any refund.",
    columns: ["Booking", "Date", "Courses", "Paid", "Status", "Refund"],
    // the Refund cell, about the whole booking: Request a refund, open requests counted, or "—" (what was given back is under Paid)
    requested: { one: "1 refund requested", many: "{n} refunds requested" },
    noRefund: "No refund available", // read for "—"; the booking page says why
    view: "View booking", // phones only: the reference is the link
    // the receipt page (Print there, where "Save as PDF" downloads it)
    receipt: "Receipt",
    staff: "Booked by our team",
    bookedWith: "Booked with {name}", // the provider took it by phone (M5-37)
    loading: "Loading your purchases…",
    failed: "We couldn't load your purchases right now.",
    empty: { title: "No purchases yet", text: "Bookings you pay for show here with their receipts." },
  },

  // The payment receipt of an online booking (plan R1): ReadTraining took the payment as booking agent; each provider is the seller
  receipt: {
    title: "Payment receipt",
    back: "Back to booking",
    reference: "Booking reference",
    // the summary at the top: what was paid, when and how
    summary: { amount: "Amount paid", date: "Date paid", method: "Payment method", both: "{a} and {b}" },
    paidBy: "Paid by",
    agentLabel: "Received by",
    agent: "Booking and payment agent for the training providers below",
    soldBy: "Sold by",
    vatNumber: "VAT number",
    order: "Order",
    cols: { course: "Course", places: "Places", each: "Each", amount: "Amount" },
    // a provider's own total, shown only when the booking has more than one provider
    sellerTotal: "Total for {seller}",
    saver: "Skill Saver",
    coupon: "Code",
    discount: "Discount",
    refunded: "{amount} refunded",
    vatIn: "The price includes VAT of {amount} charged by {seller}.", // the VAT inside what was paid (plan line 86, QA AR-4)
    noVat: "{seller} doesn't charge VAT on this booking.",
    terms: { own: "Booked under {seller}'s terms.", ours: "Booked under ReadTraining's terms." },
    // on a booking's page: the terms it was booked under, as a link (QA review: the receipt named them, the booking page didn't)
    termsLink: { own: "{seller}'s booking terms", ours: "ReadTraining's terms", before: "Booked under" },
    totals: { subtotal: "Full price", paid: "Total paid", wallet: "From your wallet", card: "Paid by card", klarna: "Paid with Klarna", invoice: "Paid by invoice", how: "Paid", given: "Refunded to you" },
    // the button opens the browser's print window (window.print); the site makes no PDF file itself
    print: "Print receipt",
    // plan M9: Read Training is the booking agent and the provider the seller, so a business customer never takes this for a VAT
    // invoice (RCP-1, decided 10 Dec)
    notInvoice: "This is a payment receipt from ReadTraining as booking agent, not a VAT invoice. Each training provider is the seller of its courses: ask the provider if you need a VAT invoice.",
    // a booking with no receipt (M5-09): our team made it (a free place), it was never made (paid late and refunded in full), or
    // nothing was paid for it
    staff: { title: "No receipt for this booking", text: "Our team made this booking for you. Contact us if you need its paperwork." },
    lateRefunded: { title: "No receipt for this booking", text: "This booking couldn’t be made, so we refunded your payment in full. As nothing was charged in the end, there’s no receipt." },
    // true however the provider was paid (nothing, or paid to them directly): ReadTraining took no payment, so has no receipt to give
    nothingPaid: { title: "No receipt for this booking", text: "No payment was made through ReadTraining for this booking, so we have no receipt to give. Ask the training provider if you need its paperwork." },
    notFound: { title: "We could not find that receipt", text: "Check the reference, or open the booking from your purchase history.", cta: "Go to purchase history" },
  },

  // a learner's own refund request (M5-11, M5-12): the button on Purchase history and on each course of a booking, the pop-up, and the
  // request's state. Whether they can ask, and the state, come from the server (me.bookings, refundStanding); these are only the words
  refund: {
    button: "Request a refund",
    title: "Request a refund",
    choose: "Which course?",
    chooseLead: "This booking has more than one course. Each is refunded on its own, and its own provider decides.",
    pick: "Choose this course",
    intro: "You’re asking for a refund of this booking ({amount} left). {provider} decides under its cancellation and refund terms.",
    terms: "The terms you agreed to when booking",
    policy: "Cancellation and refunds",
    bookingTerms: "Booking terms",
    termsOurs: "ReadTraining’s refund and cancellation terms apply to this booking.",
    termsOursLink: "Read them",
    reason: "Why are you asking for a refund?",
    reasonHint: "{provider} reads this. At least 10 characters.",
    count: "{n} of 1,000 characters",
    tooShort: "Tell {provider} why, in at least 10 characters.",
    send: "Send request",
    sending: "Sending…",
    cancel: "Cancel",
    sent: "Your refund request was sent to {provider}.",
    withdraw: "Withdraw request",
    withdrawTitle: "Withdraw your refund request?",
    withdrawText: "{provider} won’t be asked to decide it. You can ask again while the course hasn’t ended.",
    withdrawYes: "Withdraw it",
    withdrawing: "Withdrawing…",
    keep: "Keep it",
    withdrawn: "Your refund request was withdrawn.",
    states: {
      requested: "Refund requested: waiting for {provider}",
      // the provider said yes; our team still approves it, and may decline (D2), so the money isn't promised yet
      accepted: "Accepted by {provider} ({amount}): ReadTraining is now processing it",
      approved: "Accepted, being refunded ({amount})",
      refunded: "Refunded {amount}",
      recorded: "Refunded {amount}",
      rejected: "Not accepted by {provider}",
      declined: "Not accepted by ReadTraining",
      // Stripe couldn't make it; our team is sorting it out (OR-9: the booking's pill says the same)
      failed: "Refund in progress",
    },
    // the pop-up's course choice: the courses that can't be refunded now, each with its state in a few words (the words test keeps
    // `short` covering the same states as `states`), or why not when nothing was asked
    cannot: "Can’t be refunded now",
    short: {
      requested: "Refund requested",
      accepted: "Accepted, being processed",
      approved: "Being refunded",
      refunded: "Refunded {amount}",
      recorded: "Refunded {amount}",
      rejected: "Not accepted",
      declined: "Not accepted",
      failed: "Refund in progress",
    },
    whyShort: { ended: "Course ended", disputed: "Disputed with your bank", nothing_left: "Nothing left to refund", refused: "Not accepted", choosing: "Date cancelled", open: "Refund in progress" },
    reply: "{provider}’s reply: “{text}”",
    // our team's reason when we declined it, or decided it instead of the provider (H1: the customer reads it)
    ourNote: "ReadTraining’s reason: “{text}”",
    // approved, by how it goes back (M5-15, Q4); all to the wallet is refunded at once, so it reads "Refunded"
    // once refunded, where the money went: the same words as the refund-done email (apps/api lib/refundDone.mts DONE_WORDS; the words
    // test keeps them alike)
    doneBy: {
      stripe: "It goes back to the card or account you paid with, and can take 5 to 10 working days to show.",
      mixed: "The share you paid with wallet credit is back in your ReadTraining wallet, and the rest goes back to the card or account you paid with, which can take 5 to 10 working days to show.",
      none: "It is back in your ReadTraining wallet, ready to use on your next booking.",
      bank: "We have sent it to you by bank transfer.",
      another: "Our team has paid it back to you directly.",
      dispute: "Your bank has already returned it to you, as it decided the dispute you raised with it in your favour.",
      closed_none: "It was due back as ReadTraining wallet credit, which closed with your account, as closing it said.",
      closed_mixed: "The share you paid with wallet credit closed with your account, as closing it said, and the rest goes back to the card or account you paid with, which can take 5 to 10 working days to show.",
    },
    approvedBy: {
      stripe: "Approved: {amount} goes back to the card or account you paid with within 5 to 10 working days",
      bank: "Approved: we’ll send {amount} by bank transfer",
    },
    disagree: "Contact us if you disagree",
    // why there's no button, where it helps to say (a request's own state says the rest; nothing left says nothing)
    why: { choosing: "This date was cancelled.", ended: "This course has ended. Contact us about a refund.", disputed: "This payment is disputed with your bank, so the dispute decides it.", open: "A refund is already in progress on this booking." },
    contact: "Contact us",
    chooseDate: "Choose a full refund or another date",
  },

  payments: {
    title: "Payment methods",
    lead: "Cards saved for faster checkout. Card details are kept by our payment provider, never on our servers.",
    heading: "Saved cards",
    // the cards are kept by Stripe (M4-43); the card field is Stripe's own, in its secure frame
    add: "Add a card",
    addTitle: "Add a card",
    addLead: "Card details go straight to our payment provider’s secure form and are never stored on our servers.",
    nameLabel: "Name on card",
    nameMissing: "Enter the name on the card.",
    save: "Save card",
    saving: "Saving…",
    added: "Your card has been saved.",
    notAdded: "We couldn’t save that card. Check the details, or try another card.",
    default: "Default",
    makeDefault: "Make default",
    madeDefault: "{card} is now your default card.",
    remove: "Remove",
    removeTitle: "Remove this card?",
    removeText: "{card} comes off your account. You can add it again at any time.",
    removeConfirm: "Remove card",
    expires: "Expires {date}",
    expired: "Expired {date}",
    removed: "Card ending {last4} removed.",
    failed: "That didn’t work. Please try again.",
    loading: "Loading your cards…",
    loadFailed: "We couldn’t load your saved cards. Check your connection, then reload the page.",
    none: "No saved cards",
  },

  wallet: {
    title: "Wallet",
    lead: "Credit you can spend on any course. Tick \"Use my wallet balance\" at checkout to use it.",
    balance: "Wallet balance",
    use: "Use it at checkout: tick \"Use my wallet balance\" before you pay.",
    history: "Transactions",
    columns: ["Date", "Details", "Amount", "Balance"],
    kinds: {
      credit: "Credit from ReadTraining",
      creditWhy: "Credit from ReadTraining: {note}",
      spend: "Used on booking {ref}",
      return: "Credit returned",
      returnWhy: "Credit returned: {note}",
    },
    how: {
      title: "How wallet credit works",
      items: [
        "Credit is added by our team, for example as goodwill, with the reason shown here.",
        "Wallet credit can pay for all or part of a booking. Your card pays the rest.",
        "If a booking paid from your wallet isn't completed, or is refunded, that credit comes back here.",
        "Wallet credit doesn't expire and can't be withdrawn as cash.",
      ],
    },
    none: { title: "Your wallet is empty", text: "Credit from our team, and credit returned from bookings paid from your wallet, shows here." },
    loading: "Loading your wallet…",
    loadFailed: "We couldn't load your wallet. Reload the page to try again.",
  },

  bookings: { view: "View booking" }, // the booking card's link (components/account/BookingRow)

  status: {
    confirmed: "Confirmed",
    completed: "Completed",
    requested: "Cancellation requested",
    cancelled: "Cancelled",
  },

  detail: {
    back: "Purchase history",
    backLearning: "My learning",
    backNotifications: "Notifications",
    booked: "Booked on {date}",
    loading: "Loading your booking…",
    payTitle: "Payment",
    attending: "Attending",
    whoAttending: "Who's attending ({n})", // the booking page's list
    firstAidNote: "First aid: {n} × {price}. {provider} will contact each learner to arrange the date.",
    // a learner on a booking someone else paid for sees only their own place
    asLearner: "Someone booked this place for you. They have the payment details and the receipt.",
    joining: "Joining instructions: we email them to each learner as soon as the booking is paid.",
    manage: "Manage this booking",
    actions: { calendar: "Add to calendar", map: "Get directions", receipt: "View receipt", change: "Request a date change" },
    // what was given back and where it goes, by how the booking was paid (refundNote in BookingDetail): our team refunds the card
    // or Klarna part in Stripe, the wallet's share goes back by itself, a staff booking is paid back by bank
    refunded: {
      card: "{amount} refunded. It goes back to the {way} you paid with and can take 5 to 10 working days to show.",
      mixed: "{amount} refunded. Your wallet credit's share is back in your wallet; the rest goes back to the {way} you paid with and can take 5 to 10 working days to show.",
      wallet: "{amount} refunded to your wallet.",
      staff: "{amount} refunded to your original payment method.",
      way: { card: "card", bnpl: "Klarna account" },
    },
    lineRefunded: "{amount} of this course was refunded.",
    // while a refund Stripe couldn't make is sorted out by our team (OR-9): not yet back
    refundedPending: "{amount} being refunded. It didn’t go through at first, so our team is sorting it out and will email you once it is on its way.",
    lineRefundPending: "{amount} of this course is being refunded.",
    // after the server's reason (the same words as the refund email): the places gone, someone already on the date, the date changed…
    lateRefunded: "Nothing was booked, and we refunded your payment in full straight away.",
    staffBooking: "Our team made this booking for you, so it has no online receipt. Contact us if you need its paperwork.",
    // a provider took it by phone (M5-37): a free place has nothing paid, so no receipt
    providerBooking: "{name} took this booking for you by phone.",
    providerFree: "{name} gave you this place free, so there is no receipt.",
    pay: { how: "How it was paid", subtotal: "Full price", saver: "Skill Saver", discount: "Discount", wallet: "From your wallet", card: "Paid by card", klarna: "Paid with Klarna", total: "Total paid" },
    help: { text: "Questions about this booking? Call us on", or: "or", message: "send us a message" },
    notFound: { title: "We could not find that booking", text: "Check the reference, or find it in your purchase history or My learning.", cta: { label: "Go to purchase history", href: "/account/purchases" } },
  },


  profile: {
    title: "Account settings",
    lead: "Your personal details, address, email and password.",
    loading: "Loading your account settings",
    save: "Save changes",
    saving: "Saving…",
    saved: "Your changes have been saved.",
    failed: { title: "We couldn't load your settings", text: "Check your connection, then try again." },
    basic: { title: "Basic information", lead: "Used for your account and on your bookings.", verified: "Verified" },
    photo: { title: "Profile photo", hint: "JPG, PNG or WebP, up to 15 MB.", add: "Add a photo", change: "Change photo", remove: "Remove photo", uploading: "Uploading…", removing: "Removing…", saved: "Your photo has been updated.", removed: "Your photo has been removed." },
    address: { title: "Address", lead: "Your billing address." },
    email: {
      title: "Email",
      lead: "The email address you log in with. To change it, enter the new address and your current password.",
      sent: "Check your inboxes: we've sent a link to {email} and to your current address. Your email changes when you've opened both.",
      pending: "Waiting for you to confirm {email}. Open the links we sent to both addresses.",
      oneMore: "Thanks. Now open the link we sent to the other address to finish changing to {email}.",
      changed: "Your email address is now {email}.",
      lapsed: "Your change to {email} didn't finish, and its links no longer work (they run out, and changing your password cancels them). Enter the new address again to get new links.",
    },
    password: {
      title: "Password",
      lead: "Choose a strong password you don't use anywhere else. Other devices are signed out when you change it.",
      hint: "At least 8 characters, with a letter and a number.",
      show: "Show passwords",
      save: "Change password",
      saved: "Your password has been changed. Other devices have been signed out.",
      // someone who signs in with Google or Facebook adds a first password (me.setPassword)
      setLead: "You log in with {via}. Add a password so you can also log in with your email address and password.",
      set: "Set password",
      setDone: "Your password is set. You can now log in with your email address and password too.",
      reauth: "For your security, sign in with {via} again, then set your password.",
      reauthButton: "Sign in with {via} again",
      // an account made for a booking made without signing in (M4-55): no Google or Facebook, signed in by the emailed link
      setLeadBooking: "Set a password so you can log in with your email address and see your bookings.",
      reauthBooking: "For your security, the link from your email only lets you set a password for 15 minutes. Open your booking's page and ask for a new link.",
    },
    noPassword: "You log in with Google or Facebook, so there's no password here yet. Set one under Password below, then you can change your email here.",
    // an account made for a booking made without signing in (M4-55)
    noPasswordBooking: "There's no password on this account yet. Set one under Password below, then you can change your email here.",
    marketing: { title: "Emails from us", label: "Send me offers and news about new courses", note: "You can change this at any time. We always email you about your bookings." },
    // a request our team handles within one month (UK GDPR); it can be withdrawn until then
    delete: {
      title: "Close your account",
      text: "Ask us to close your account and delete your personal details. We keep only the booking and payment records the law requires.",
      cta: "Close account",
      sheet: {
        title: "Close your account",
        what: ["We close your account and delete your personal details within one month, and email you when it’s done.", "We keep the booking and payment records the law asks us to keep, without your login.", "Until then you can still sign in, and withdraw the request here."],
        wallet: "You have {amount} of wallet credit. It can't be paid out as cash, and it goes when your account is closed, so spend it on a booking first if you'd like to use it.",
        // J3: a refund still being decided, part of which would come back as wallet credit (never a blocker)
        refundWallet: "A refund is in progress: {amount} of it goes back as wallet credit, which closes with the account.",
        reason: "Why are you leaving? (optional)",
        password: "Current password",
        submit: "Send request",
        sending: "Sending…",
      },
      requested: "You asked to close your account on {date}. We’ll email you when it’s done, within one month.",
      withdraw: "Withdraw request",
      withdrawn: "Your request is withdrawn. Your account stays open.",
      sent: "Request sent. We’ve emailed you a confirmation.",
      // something has to happen first (me.get closureBlockers): what it is and what to do, instead of the request button
      blocked: {
        lead: "Before we can close your account:",
        business: "You own {name} (business account). Delete it first, then come back here.",
        businessTeam: "You own {name} (business account), and {others} other {people} on its team. Contact us to hand it over or close it first.",
        provider: "You own {name} (provider account). Provider accounts are closed by our team, so contact us to close it first.",
        admin: "You’re on the ReadTraining admin team. Ask a Full admin to remove you from the team first (Admin › Admin team).",
        toBusiness: "Go to your business account",
        contact: "Contact us",
        contactHint: "Call {phone} ({hours}) or email {email}.",
        after: "Once that’s done, you can ask us to close your account here.",
        close: "Close",
      },
    },
  },

  saved: {
    title: "Saved courses",
    lead: "Courses you saved with the heart. Choose a date to add one to your basket.",
    empty: { title: "No saved courses yet", text: "Tap the heart on any course to save it here.", cta: { label: "Browse courses", href: CATALOGUE_HREF } },
  },

};
