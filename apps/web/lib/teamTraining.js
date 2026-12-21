// All the team / group training wording in ONE place. The booking card, the Team training card, the "Interested in staff training?"
// box, the mobile buy bar and the "Buying for your team?" trust item all read from here, so the text stays identical everywhere.
// Every team action on a course page opens the same enquiry form (TeamQuoteButton, components/enquiry), and every one of them says the
// same thing: one name ("Team training") and one button ("Get a team quote"). `enquiry` is that form's own wording.
// In-house training is arranged with a provider case by case, so nothing here promises a discount, a venue or tailored content.
export const TEAM = {
  note: "For groups of 6 or more at your workplace",
  short: "At your workplace, 6 or more", // the header menu's In-house line
  line: "Team training can be arranged with a provider at your workplace, on a date that suits your team. Ask us and we'll check availability and the price.",
  quoteText: "Price on request",
  cardTitle: "Team training",
  barTitle: "Team training",
  cta: "Get a team quote",
  bullets: [
    "Your team trains together at your workplace.",
    "On a date that suits you, if a provider can run it.",
    "For groups of 6 or more.",
    "Ask us and we'll check availability and the price.",
  ],
  trust: {
    title: "Buying for your team?",
    text: "Add places for your team, family or colleagues to one basket, or ask us for a team quote to train together at your workplace.",
  },
  enquiry: {
    kindLegend: "What do you need?",
    kinds: {
      onsite: { title: "Training at your workplace", text: "A trainer comes to you, for groups of 6 or more." },
      group: { title: "Places on dates already running", text: "Your group joins a provider's dates at a venue or live online." },
    },
    whichCourse: "Tell us which course or courses you need.",
    send: "Send enquiry",
    privacy: "We share your details only with the provider who replies to you. See our",
    failed: "We couldn’t send your enquiry. Please check your connection and try again.",
    sent: {
      title: "We have your enquiry",
      provider: "We’ve sent it to {provider}. They’ll reply to you by email or phone.",
      us: "We’ll reply by email or phone within one working day.",
    },
  },
};
