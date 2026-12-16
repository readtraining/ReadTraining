// A saved card's expiry as the account shows it (lib/cards.js, M4-43). `pnpm test` runs it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { cardExpired, cardExpiry } from "@/lib/cards";

describe("saved cards: expiry", () => {
  it("shown as MM/YY", () => assert.equal(cardExpiry({ expMonth: 8, expYear: 2027 }), "08/27"));
  it("good until the end of its expiry month", () => {
    const now = new Date(2026, 11, 8); // 8 Dec 2026
    assert.equal(cardExpired({ expMonth: 12, expYear: 2026 }, now), false);
    assert.equal(cardExpired({ expMonth: 11, expYear: 2026 }, now), true);
    assert.equal(cardExpired({ expMonth: 1, expYear: 2027 }, now), false);
    assert.equal(cardExpired({ expMonth: 12, expYear: 2025 }, now), true);
  });
});
