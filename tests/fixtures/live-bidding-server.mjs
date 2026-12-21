// Loopback-only browser QA fixture. All accounts, deposits and bids are synthetic.
import http from "node:http";

const code = "QA-REALTIME-002";
const users = [1, 2].map((id) => ({
  id, name: `QA Buyer ${id}`, email: `buyer${id}@example.test`,
  role: "buyer", status: "active", vendor_status: "approved",
}));
const end = new Date(Date.now() + 3600000).toISOString();
const auction = {
  code, title: "QA isolated bidding test", company: "QA Seller", category: "Ferrous",
  direction: "forward", status: "live", starting_price_inr: 100, reserve_price_inr: 100,
  bid_increment_inr: 5, schedule_start: new Date(Date.now() - 60000).toISOString(), schedule_end: end,
};
const bids = [];
const aliases = new Map();

http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && /^http:\/\/(127\.0\.0\.1|localhost):4810$/.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, X-Request-ID");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  }
  const send = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "OPTIONS") return send(200, {});
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  let body = {};
  if (req.method === "POST") {
    let raw = "";
    for await (const chunk of req) { raw += chunk; if (raw.length > 10000) return send(413, {}); }
    try { body = JSON.parse(raw || "{}"); } catch { return send(400, {}); }
  }
  if (path === "/api/v1/auth/login" && req.method === "POST") {
    const user = users.find((u) => u.email === body.identifier);
    return user && body.password === "test-only"
      ? send(200, { token: `qa-${user.id}`, user }) : send(401, { message: "Invalid test login" });
  }
  const user = users.find((u) => req.headers.authorization === `Bearer qa-${u.id}`);
  if (path === "/api/v1/auth/logout" && req.method === "POST") return send(200, { message: "Signed out" });
  if (path === "/api/v1/auth/me") return user ? send(200, { user }) : send(401, {});
  if (path === "/api/v1/emd") return send(200, { data: user ? [{ auction_code: code, status: "locked" }] : [] });
  const base = `/api/v1/auctions/${code}`;
  const current = bids[0]?.amount_inr ?? 100;
  if (path === base && req.method === "GET") return send(200, { data: { ...auction, current_highest_inr: current } });
  if (!user) return send(401, { message: "Test login required" });
  if (path === `${base}/live-state`) return send(200, { data: {
    status: "live", direction: "forward", current_highest_inr: current, participant_count: aliases.size,
    own_rank: bids.some((b) => b.test_user === user.id)
      ? [...bids].sort((a, b) => b.amount_inr - a.amount_inr).findIndex((b) => b.test_user === user.id) + 1
      : null,
    server_time: new Date().toISOString(), schedule_end: end, active_slot: { ends_at: end },
  } });
  const publicBid = ({ test_user, ...bid }) => ({
    ...bid, is_mine: test_user === user.id,
    bidder_display_name: test_user === user.id ? null : users.find((u) => u.id === test_user)?.name ?? null,
  });
  if (path === `${base}/bids` && req.method === "GET") return send(200, { data: bids.map(publicBid) });
  if (path === `${base}/bids` && req.method === "POST") {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < current + (bids.length ? 5 : 0)) return send(422, { message: "Invalid test bid" });
    if (!aliases.has(user.id)) aliases.set(user.id, `Bidder ${aliases.size + 1}`);
    const bid = { id: bids.length + 1, test_user: user.id, bidder_alias: aliases.get(user.id), amount_inr: amount, at: new Date().toISOString() };
    bids.unshift(bid);
    return send(201, { bid: publicBid(bid) });
  }
  return send(404, { message: "Fixture endpoint unavailable" });
}).listen(4811, "127.0.0.1", () => console.log("Local bidding fixture on 127.0.0.1:4811"));
