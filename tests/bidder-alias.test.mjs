import test from "node:test";
import assert from "node:assert/strict";
import { bidderAlias, bidderDisplay } from "../src/lib/bidder-alias.ts";

test("uses the server alias consistently for repeated bids", () => {
  assert.deepEqual(
    [{bidder_alias: "Bidder 1"}, {bidder_alias: "Bidder 2"}, {bidder_alias: "Bidder 1"}].map(bidderAlias),
    ["Bidder 1", "Bidder 2", "Bidder 1"],
  );
});

test("marks every bid from the same account You across tabs", () => {
  const bids = [
    { is_mine: true, bidder_display_name: "First Co", bidder_alias: "Bidder 1" },
    { is_mine: false, bidder_display_name: "Second Co", bidder_alias: "Bidder 2" },
    { is_mine: true, bidder_alias: "Bidder 1" },
  ];
  assert.deepEqual(bids.map(bidderDisplay), ["You", "Second Co", "You"]);
  assert.equal(bidderDisplay({ bidder_alias: "Bidder 2" }), "Bidder 2");
  assert.equal(bidderDisplay({}), "Participant");
});

test("does not invent a bidder identity when the alias is unavailable", () => {
  assert.equal(bidderAlias({}), "Participant");
  assert.equal(bidderAlias({bidder_alias: "  "}), "Participant");
  assert.equal(bidderAlias({bidder_alias: 123}), "Participant");
  assert.equal(bidderAlias({bidder_alias: " Bidder 3 "}), "Bidder 3");
});
