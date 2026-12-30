// A saved card's expiry as the account shows it (M4-43: API me.cards gives the month and year Stripe holds). A card is good until
// the end of its expiry month.

/** "08/27" */
export const cardExpiry = ({ expMonth, expYear }) => `${String(expMonth).padStart(2, "0")}/${String(expYear % 100).padStart(2, "0")}`;

/** Past the end of its expiry month (`now`: for tests). */
export const cardExpired = ({ expMonth, expYear }, now = new Date()) => expYear < now.getFullYear() || (expYear === now.getFullYear() && expMonth < now.getMonth() + 1);
