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
  it("the learner's booking page words every status a request of theirs can be in, and 'recorded'", () => {
    for (const s of [...STATUSES, "recorded"]) assert.ok(worded(account.refund.states, s), `learner: no words for ${s}`);
  });
});
