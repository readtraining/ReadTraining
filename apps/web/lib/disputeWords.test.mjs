import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { admin as A } from "../data/admin.js";
import { pw } from "../data/providerWorkspace.js";

// The bank's reasons and Stripe's dispute steps (R3, M5-21): the dispute emails' words (apps/api lib/disputeMoney.mts), the admin's
// Disputes page (data/admin.js disputes) and the provider's Disputes list (data/providerWorkspace.js disputes) say the same.
const api = readFileSync(new URL("../../api/src/lib/disputeMoney.mts", import.meta.url), "utf8");
const mapOf = (name) => {
  const block = api.match(new RegExp(`export const ${name}: Record<string, string> = \\{([^}]*)\\}`))?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/(\w+): '([^']*)'/g)].map((m) => [m[1], m[2]]));
};

describe("dispute words", () => {
  it("the bank's reasons: the emails, the admin and the provider say the same", () => {
    const words = mapOf("BANK_REASON_WORDS");
    assert.ok(Object.keys(words).length >= 8, "read the API's words");
    assert.deepEqual(A.disputes.bankReasons, words);
    assert.deepEqual(pw.disputes.bankReasons, words);
  });
  it("Stripe's steps: the emails, the admin and the provider say the same", () => {
    const words = mapOf("STRIPE_STEP_WORDS");
    assert.ok(Object.keys(words).length >= 7, "read the API's words");
    assert.deepEqual(A.disputes.steps, words);
    assert.deepEqual(pw.disputes.steps, words);
  });
});
