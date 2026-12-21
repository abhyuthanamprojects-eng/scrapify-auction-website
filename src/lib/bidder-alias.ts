/** Use the auction-scoped alias supplied by the server. */
export function bidderAlias(bid: { bidder_alias?: unknown }): string {
  return typeof bid.bidder_alias === "string" && bid.bidder_alias.trim()
    ? bid.bidder_alias.trim()
    : "Participant";
}
