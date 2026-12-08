import { account } from "@/data/account";

// The customer account's saved cards and wallet, still demo until M4-43 (saved cards) and M4-44 (wallet): they live in this browser
// (localStorage). Bookings are real (lib/myBookings.js, API me.bookings.*). Browser-only: call from effects.

const DAY = 86400000;

const read = (key, fallback) => {
  try {
    return JSON.parse(window.localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const today = () => isoDay(Date.now());


// ---- the booking card's status (components/account/BookingRow), for the Business account's demo purchases ----
// (the learner's own bookings are real: lib/myBookings.js, API me.bookings.*)
// Where a booking sits: cancelled, waiting on a cancellation, still to come (a course has not finished) or past.
export function bookingState(b) {
  if (b.status === "cancelled") return "cancelled";
  if (b.cancellation) return "requested";
  return b.lines.some((l) => (l.endDate || l.date) >= today()) ? "upcoming" : "past";
}
export const statusOf = (b) => ({ cancelled: "cancelled", requested: "requested", upcoming: "confirmed", past: "completed" })[bookingState(b)];
export const firstDate = (b) => b.lines.map((l) => l.date).sort()[0];

// ---- payment methods: saved cards (the payment provider keeps the card; we keep its brand, last 4 digits and expiry) ----
// The demo's sample cards only: a card is never typed into our own pages (it will be saved in the payment provider's secure form,
// Milestone 4). The old "Add a card" kept what was typed (last 4 digits, expiry, name) under "rt-cards", shared by everyone on
// the browser: that is cleared the first time this runs.
const CARDS_KEY = "rt-cards-demo";
export const getCards = () => {
  try {
    window.localStorage.removeItem("rt-cards");
  } catch {}
  return read(CARDS_KEY, account.demoCards);
};
export function removeCard(id) {
  const rest = getCards().filter((c) => c.id !== id);
  if (rest.length && !rest.some((c) => c.default)) rest[0] = { ...rest[0], default: true }; // there is always a default
  write(CARDS_KEY, rest);
}
export const setDefaultCard = (id) => write(CARDS_KEY, getCards().map((c) => ({ ...c, default: c.id === id })));
// "MM/YY" in the past
export const cardExpired = (exp) => {
  const [mm, yy] = exp.split("/").map(Number);
  const d = new Date();
  return 2000 + yy < d.getFullYear() || (2000 + yy === d.getFullYear() && mm < d.getMonth() + 1);
};

// ---- wallet: credit (refunds to the wallet, goodwill and gift credit) spent at checkout ----
const WALLET_KEY = "rt-wallet"; // transactions added in this browser (spends at checkout)
export function getWallet() {
  const now = Date.now();
  const all = [...account.demoWallet.map((t) => ({ ...t, date: isoDay(now - t.daysAgo * DAY) })), ...read(WALLET_KEY, [])].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let running = 0;
  const transactions = all.map((t) => ({ ...t, balance: (running = Math.round((running + t.amount) * 100) / 100) })).reverse(); // newest first
  return { balance: running, transactions };
}
// Spend wallet credit on an order (checkout), up to the balance; returns what was used.
export function spendWallet(amount, reference) {
  const use = Math.min(Math.max(0, amount), getWallet().balance);
  if (use > 0) write(WALLET_KEY, [...read(WALLET_KEY, []), { id: `w${Date.now()}`, date: today(), label: `Used on order ${reference}`, amount: -Math.round(use * 100) / 100 }]);
  return use;
}
