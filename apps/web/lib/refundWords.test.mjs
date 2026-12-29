import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { admin as A } from "../data/admin.js";
import { account } from "../data/account.js";
import { pw } from "../data/providerWorkspace.js";

// Every refund status the database knows has its words wherever a refund is shown (QA W-1: a new status once read as a blank pill),
// so a status added later fails here until each map words it. The list is read from the schema itself.
const schema = readFileSync(new URL("../../../packages/db/src/schema.ts", import.meta.url), "utf8");
const STATUSES = schema.match(/refundStatus = pgEnum\('refund_status', \[([^\]]*)\]\)/)[1].split(",").map((s) => s.trim().replace(/'/g, "")).filter(Boolean);

const worded = (map, key) => typeof map?.[key] === "string" && map[key].trim().length > 0;

describe("refund status words", () => {
  it("reads the statuses from the schema", () => assert.ok(STATUSES.length >= 8 && STATUSES.includes("requested") && STATUSES.includes("withdrawn"), STATUSES.join(", ")));
  it("the admin's order page and Admin › Refunds word every status, and 'recorded'", () => {
    for (const s of [...STATUSES, "recorded"]) assert.ok(worded(A.refunds.statuses, s), `admin: no words for ${s}`);
  });
  // the admin's colour for each (AdminStatus.jsx TONES.refund, read from the file: a status with no tone would show grey; QA L2 note)
  it("the admin's status pill has a tone for every status, and 'recorded'", () => {
    const file = readFileSync(new URL("../components/admin/AdminStatus.jsx", import.meta.url), "utf8");
    const line = file.match(/^\s*refund: \{([^}]*)\}/m)?.[1] ?? "";
    const tones = Object.fromEntries([...line.matchAll(/(\w+): "(\w+)"/g)].map((m) => [m[1], m[2]]));
    for (const s of [...STATUSES, "recorded"]) assert.ok(["success", "info", "warning", "danger", "neutral"].includes(tones[s]), `admin: no tone for ${s}`);
  });
  it("the provider's order history words every status, and 'recorded', each with a tone", () => {
    for (const s of [...STATUSES, "recorded"]) {
      assert.ok(worded(pw.orders.history.states, s), `provider: no words for ${s}`);
      assert.ok(worded(pw.orders.history.tones, s), `provider: no tone for ${s}`);
    }
  });
  // a withdrawn request shows nothing on the learner's course (the user, 29 Dec: the course is back to normal), so it has no words
  it("the learner's booking page words every status a request of theirs can be in, and 'recorded', but not 'withdrawn'", () => {
    for (const s of [...STATUSES.filter((x) => x !== "withdrawn"), "recorded"]) assert.ok(worded(account.refund.states, s), `learner: no words for ${s}`);
    assert.ok(!worded(account.refund.states, "withdrawn"), "learner: a withdrawn request is shown");
  });
  // the refund pop-up's course choice says the same states in a few words: the same states, never one more or one missing
  it("the course choice's short words cover the same states as the booking page's", () => {
    assert.deepEqual(Object.keys(account.refund.short).sort(), Object.keys(account.refund.states).sort());
    for (const s of Object.keys(account.refund.short)) assert.ok(worded(account.refund.short, s), `course choice: no words for ${s}`);
  });
});

// Stripe's refund failure reasons in words: the admin email's (apps/api lib/stripeRefund.mts FAILURE_WORDS) and the admin pages' (M5-16)
describe("refund failure words", () => {
  it("the admin email and the admin pages word the same reasons, the same way", () => {
    const api = readFileSync(new URL("../../api/src/lib/stripeRefund.mts", import.meta.url), "utf8");
    const block = api.match(/export const FAILURE_WORDS: Record<string, string> = \{([^}]*)\}/)?.[1] ?? "";
    const words = Object.fromEntries([...block.matchAll(/(\w+): '([^']*)'/g)].map((m) => [m[1], m[2]]));
    assert.ok(Object.keys(words).length >= 10, "read the API's words");
    assert.deepEqual(words, A.refunds.failureReasons);
  });
});

// where a refund's money went: the refund-done email's (apps/api lib/refundDone.mts DONE_WORDS) and the learner's page (M5-17)
describe("refund done words", () => {
  it("the refund-done email and the learner's booking page say the same", () => {
    const api = readFileSync(new URL("../../api/src/lib/refundDone.mts", import.meta.url), "utf8");
    const block = api.match(/export const DONE_WORDS: Record<string, string> = \{([^}]*)\}/)?.[1] ?? "";
    const words = Object.fromEntries([...block.matchAll(/(\w+): '([^']*)'/g)].map((m) => [m[1], m[2]]));
    assert.ok(Object.keys(words).length === 8, "read the API's words");
    assert.deepEqual(words, account.refund.doneBy);
  });
});
