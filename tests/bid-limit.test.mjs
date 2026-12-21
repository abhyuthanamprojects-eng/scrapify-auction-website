import test from "node:test";
import assert from "node:assert/strict";
import { bidLimit, validBid, positiveNumber, formatBidTime } from "../src/lib/bid-limit.ts";

test("forward and reverse limits include the first bid and the next increment", () => {
  assert.equal(bidLimit(false, 100, null, 5), 100);
  assert.equal(bidLimit(false, 100, 110, 5), 115);
  assert.equal(bidLimit(true, 100, null, 5), 100);
  assert.equal(bidLimit(true, 100, 90, 5), 85);
  assert.equal(validBid(105, 115, false), false);
  assert.equal(validBid(115, 115, false), true);
  assert.equal(validBid(90, 85, true), false);
  assert.equal(validBid(85, 85, true), true);
});

test("reserve and timestamp validation handles invalid input", () => {
  for (const value of ["", " ", "-1", "0", "Infinity", "NaN"]) assert.equal(positiveNumber(value), false);
  assert.equal(positiveNumber("1.25"), true);
  assert.equal(formatBidTime("invalid"), "—");
  assert.match(formatBidTime("2026-12-21T09:00:00Z"), /IST/);
});
