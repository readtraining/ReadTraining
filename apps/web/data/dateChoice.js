// The words of a cancelled date's choice page (M5-41, components/checkout/DateChoicePage.jsx).
export const dateChoice = {
  meta: { title: "Your course date was cancelled", description: "Choose a full refund or another date for your booking." },
  checking: "Checking your booking…",
  notFound: { title: "This link isn’t valid", text: "Check you opened the whole link from your email, or contact us and we’ll help." },
  waiting: {
    title: "Your course date was cancelled",
    intro: "{provider} cancelled {course} on {date}.",
    reason: "Their reason: {reason}",
    choose: "Choose a full refund or another date by {deadline}. If you don’t choose by then, we refund you in full.",
    refund: "Refund {amount} in full",
    refundNote: "It goes back the way you paid. We’ll email you when it’s on its way.",
    other: "Would you rather have another date? Contact us and we’ll move your booking.",
    free: "This booking was free, so there’s nothing to refund. Contact us and we’ll find you another date.",
    disputed: "This payment is disputed with your bank, so the dispute decides its money. Contact us if you need help.",
  },
  refunded: { title: "Your refund has started", text: "We’re refunding booking {ref} in full. We’ve emailed you how and when it reaches you." },
  moved: { title: "Your booking has moved", text: "Booking {ref} is now on another date. Your booking’s page and emails have the details." },
  closed: { title: "Nothing to choose now", text: "There’s nothing to choose for booking {ref} now. Contact us if you need help." },
  contact: "Contact us",
  failed: "We couldn’t do that. Please try again.",
  busy: "Refunding…",
};
