/** Use the auction-scoped alias supplied by the server. */
export function bidderAlias(bid: { bidder_alias?: unknown }): string {
  return typeof bid.bidder_alias === "string" && bid.bidder_alias.trim()
    ? bid.bidder_alias.trim()
    : "Participant";
}

export function bidderDisplay(bid: {
  is_mine?: unknown;
  bidder_display_name?: unknown;
  bidder_alias?: unknown;
}): string {
  if (bid.is_mine === true) return "You";
  if (typeof bid.bidder_display_name === "string" && bid.bidder_display_name.trim()) {
    return bid.bidder_display_name.trim();
  }
  return bidderAlias(bid);
}
