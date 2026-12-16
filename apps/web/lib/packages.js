// What a package also includes (M4-51, plan B11). A package can include the provider's own other courses ("CCTV + First Aid"); it is
// booked as it is, and a course of it taught on dates is arranged with the learner by the provider afterwards (never chosen when
// booking); a self-paced one the provider sets up. `includes`: [{ name, dated }], from the course page's packages
// (lib/catalogueData.js toPackages), the server's price quote, or an order (kept as it was the day it was bought).

const listOf = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Before booking, for the learner: what the package also includes and how it is arranged (null when it includes nothing else). */
export function includesNote(includes, provider) {
  const inc = includes || [];
  if (!inc.length) return null;
  const who = provider || "The provider";
  const dated = inc.filter((c) => c.dated).map((c) => c.name);
  const other = inc.filter((c) => !c.dated).map((c) => c.name);
  return [
    dated.length ? `Includes ${listOf(dated)}: ${who} arranges its date with you after booking.` : null,
    other.length ? `Includes ${listOf(other)}: ${who} sends you how to start after booking.` : null,
  ].filter(Boolean).join(" ");
}

/** On a booking's record, each course with how it is arranged: for the learner and our team (`"provider"`: the provider's own
 *  orders and learners, worded as their to-do). */
export const includedList = (includes, reader = "learner") =>
  (includes || [])
    .map((c) => `${c.name} (${reader === "provider" ? (c.dated ? "arrange its date with the learner" : "send the learner how to start") : c.dated ? "date arranged by the provider" : "set up by the provider"})`)
    .join(", ");
