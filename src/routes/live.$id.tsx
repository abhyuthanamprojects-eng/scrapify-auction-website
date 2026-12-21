import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Clock,
  Gavel,
  Users,
  ShieldCheck,
  Timer,
  TriangleAlert,
  X,
} from "lucide-react";
import { SiteHeader } from "@/components/site-header";
import { getLot, formatINR, type Lot } from "@/lib/auction-data";
import { api } from "@/lib/api-client";
import { bidderAlias } from "@/lib/bidder-alias";
import { ClientRoleGate } from "@/components/client-role-gate";
import { useTick } from "@/hooks/use-tick";
import { useRegistration } from "@/hooks/use-registration";
import {
  lotType,
  subLots,
  notify,
} from "@/lib/customer-flow";

const BUYER_ROLES = ["buyer"];

export const Route = createFileRoute("/live/$id")({
  ssr: false,
  loader: async ({ params }) => {
    const lot = await getLot(params.id);
    return { lot };
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return {
        meta: [
          { title: "Bidding room unavailable — Scrapify Live Auction" },
          { name: "robots", content: "noindex" },
        ],
      };
    }
    const { lot } = loaderData;
    const desc = `Live bidding room for ${lot.title} — masked bidders, server-synced countdown and minimum-increment validation.`;
    return {
      meta: [
        { title: `Live room · ${lot.title} — Scrapify Live Auction` },
        { name: "description", content: desc },
        { property: "og:title", content: `Live room · ${lot.title}` },
        { property: "og:description", content: desc },
        { name: "robots", content: "noindex" },
      ],
    };
  },
  component: () => (
    <ClientRoleGate allowed={BUYER_ROLES} routePrefix="/live">
      <LiveRoom />
    </ClientRoleGate>
  ),
  notFoundComponent: () => (
    <Shell>
      <h1 className="font-display text-3xl font-bold">Bidding room not found</h1>
      <BackLink />
    </Shell>
  ),
});

function LiveRoom() {
  const { lot } = Route.useLoaderData() as { lot: Lot };
  const navigate = useNavigate();
  useTick(1000);
  const { state } = useRegistration();
  const [liveState, setLiveState] = useState<any>(null);
  const [serverOffset, setServerOffset] = useState(0);
  const [liveBids, setLiveBids] = useState<any[]>([]);
  const [stateError, setStateError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [emdConfirmed, setEmdConfirmed] = useState(false);
  const [approved, setApproved] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([api.me(), api.getEmd({ auction: lot.id })])
      .then(([meResponse, emdResponse]) => {
        if (!active) return;
        const user = meResponse?.user ?? meResponse?.data?.user ?? meResponse?.data ?? {};
        const vendorStatus = String(
          user?.vendor_status ?? user?.vendor?.status ?? user?.vendor?.approval_status ?? user?.status ?? "",
        ).toLowerCase();
        setApproved(["approved", "verified", "active"].includes(vendorStatus));
        const rows = Array.isArray(emdResponse?.data?.data)
          ? emdResponse.data.data
          : Array.isArray(emdResponse?.data)
            ? emdResponse.data
            : [];
        const row = rows.find((item: any) =>
          [item.auction_id, item.auction_code, item.auction?.id, item.auction?.code]
            .filter((value) => value != null)
            .some((value) => String(value) === lot.id),
        );
        setEmdConfirmed(["confirmed", "success", "paid", "locked"].includes(
          String(row?.status ?? row?.state ?? row?.payment_status ?? "").toLowerCase(),
        ));
      })
      .catch(() => {
        if (active) setApproved(false);
      });
    return () => { active = false; };
  }, [lot.id, state.vendorStatus]);

  const refreshLiveState = async () => {
    try {
      const [stateResponse, bidsResponse] = await Promise.all([
        api.getLiveState(lot.id),
        api.getAuctionBids(lot.id),
      ]);
      const next = stateResponse?.data ?? stateResponse;
      setLiveState(next);
      setLiveBids(Array.isArray(bidsResponse?.data) ? bidsResponse.data : []);
      setStateError("");
      if (next?.server_time) setServerOffset(new Date(next.server_time).getTime() - Date.now());
    } catch (cause) {
      setStateError(cause instanceof Error ? cause.message : "Unable to load live auction state.");
    }
  };

  useEffect(() => {
    refreshLiveState();
    const timer = window.setInterval(refreshLiveState, 5000);
    return () => window.clearInterval(timer);
  }, [lot.id]);

  const endsAt = liveState?.active_slot?.ends_at
    ? Date.parse(liveState.active_slot.ends_at)
    : liveState?.schedule_end
      ? Date.parse(liveState.schedule_end)
      : lot.endsAt;
  const remaining = Math.max(0, endsAt - (Date.now() + serverOffset));
  const over = remaining === 0 || liveState?.status !== "live";

  const isReverse = lot.auctionType === "reverse";
  const currentValue =
    liveState?.direction === "reverse"
      ? liveState?.current_lowest_inr ?? liveState?.current_price_inr
      : liveState?.current_highest_inr ?? liveState?.current_price_inr;
  const current = currentValue == null ? null : Number(currentValue);

  const [subLot, setSubLot] = useState("1");
  const [amount, setAmount] = useState(
    isReverse ? lot.currentBid - lot.increment : lot.currentBid + lot.increment,
  );
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");

  const parts = subLots(lot);
  const perSubLot = lotType(lot) === "Lot-wise";

  const board = useMemo(() => {
    const rows = liveBids
      .map((b) => ({
        alias: bidderAlias(b),
        amount: Number(b.amount_inr ?? b.amount),
        at: b.at ?? "",
        mine: false,
      }))
      .filter((row) => Number.isFinite(row.amount));
    return rows.sort((a, b) => (isReverse ? a.amount - b.amount : b.amount - a.amount));
  }, [liveBids, isReverse]);

  const myRank = liveState?.own_rank ?? null;

  const validate = () => {
    if (current == null || !Number.isFinite(current)) {
      setError("Live price is not available from the auction server yet.");
      return false;
    }
    const min = isReverse ? current - lot.increment : current + lot.increment;
    if (isReverse ? amount > min : amount < min) {
      setError(
        `Minimum ${isReverse ? "reduction" : "increment"} is ${formatINR(lot.increment)} — bid ${
          isReverse ? "at or below" : "at or above"
        } ${formatINR(min)}.`,
      );
      return false;
    }
    setError("");
    return true;
  };

  if (!approved || !emdConfirmed) {
    return (
      <Shell>
        <div className="card-soft mx-auto max-w-lg p-8 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-[color:var(--auction)]" />
          <h1 className="mt-3 font-display text-2xl font-extrabold">
            Bidding room locked
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {!approved
              ? "Only approved vendors can participate. Complete registration and wait for admin approval."
              : "Only EMD-confirmed vendors enter the live room. Register for this auction and pay the EMD."}
          </p>
          <Link
            to="/lots/$id"
            params={{ id: lot.id }}
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-[color:var(--auction)] px-5 py-2.5 text-sm font-semibold text-white"
          >
            {approved ? "Register & pay EMD" : "Go to registration"}
          </Link>
        </div>
      </Shell>
    );
  }

  return (
    <div className="min-h-screen bg-background pb-32">
      <SiteHeader />

      {stateError && <div className="border-b border-red-500/40 bg-red-500/10 px-4 py-2 text-center text-sm text-red-800">Live state unavailable: {stateError}</div>}

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <Link
          to="/lots/$id"
          params={{ id: lot.id }}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Back to lot
        </Link>
      </div>

      <div className="mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 lg:grid-cols-[1.4fr_1fr]">
        <div>
          <div className="card-soft overflow-hidden">
            <div className="bg-[color:var(--navy)] p-6 text-white">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs uppercase tracking-wider text-white/70">
                    {lot.id} · {isReverse ? "Reverse auction" : "Forward auction"} ·{" "}
                    {lotType(lot)}
                  </div>
                  <h1 className="mt-1 font-display text-2xl font-extrabold">
                    {lot.title}
                  </h1>
                </div>
                <div
                  className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold ${
                    over ? "bg-white/10" : "bg-[color:var(--auction)]"
                  }`}
                >
                  <Clock className="h-4 w-4" />
                  {over ? "Closed" : fmtRemaining(remaining)}
                </div>
              </div>
              <div className="mt-6 grid grid-cols-3 gap-4 border-t border-white/10 pt-4">
                <Metric label={isReverse ? "Current L1" : "Live price"} value={current == null ? "—" : formatINR(current)} />
                <Metric label="My rank" value={myRank ? `#${myRank}` : "—"} />
                <Metric label="Bidders" value={liveState ? String(liveState.participant_count ?? liveState.bidders ?? "—") : "—"} />
              </div>
              <p className="mt-3 text-xs text-white/50">
                Countdown is synced to server time. Bidder identities are masked.
              </p>
            </div>
          </div>

          <div className="mt-6 card-soft p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Live bid board</h2>
              <span className="text-xs text-muted-foreground">Aliases only</span>
            </div>
            <ul className="mt-4 divide-y divide-border">
              {board.length === 0 && (
                <li className="py-4 text-sm text-muted-foreground">No bids yet.</li>
              )}
              {board.map((r, i) => (
                <li
                  key={i}
                  className={`flex items-center justify-between py-3 text-sm ${
                    r.mine ? "font-semibold text-[color:var(--auction)]" : ""
                  }`}
                >
                  <span className="w-10 text-muted-foreground">#{i + 1}</span>
                  <span className="flex-1">{r.alias}</span>
                  <span className="font-display font-bold">{formatINR(r.amount)}</span>
                  <span className="w-20 text-right text-xs text-muted-foreground">
                    {r.at}
                  </span>
                </li>
              ))}
            </ul>
          </div>

        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="card-soft p-6">
            {over ? (
              <div className="text-center">
                <TriangleAlert className="mx-auto h-7 w-7 text-[color:var(--auction)]" />
                <h2 className="mt-2 font-display text-xl font-extrabold">
                  Auction closed
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Bidding has ended. The result is available now.
                </p>
                <button
                  onClick={() => navigate({ to: "/results/$id", params: { id: lot.id } })}
                  className="mt-4 w-full rounded-full bg-[color:var(--auction)] px-5 py-3 font-display font-bold text-white"
                >
                  View result
                </button>
              </div>
            ) : (
              <>
                <h2 className="font-display text-lg font-bold">Place your bid</h2>
                {perSubLot && (
                  <div className="mt-3">
                    <label className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Sub-lot
                    </label>
                    <select
                      value={subLot}
                      onChange={(e) => setSubLot(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                    >
                      {parts.map((p) => (
                        <option key={p.no} value={p.no}>
                          Sub-lot {p.no} · {p.quantity} · start {formatINR(p.startPrice)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="mt-3 flex items-stretch overflow-hidden rounded-xl border border-border">
                  <button
                    onClick={() => setAmount((a) => a - lot.increment)}
                    className="px-4 text-lg font-bold text-muted-foreground hover:bg-muted"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    value={amount}
                    onChange={(e) => setAmount(Number(e.target.value))}
                    className="w-full bg-transparent text-center font-display text-xl font-bold focus:outline-none"
                  />
                  <button
                    onClick={() => setAmount((a) => a + lot.increment)}
                    className="px-4 text-lg font-bold text-muted-foreground hover:bg-muted"
                  >
                    +
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {[1, 2, 5].map((m) => (
                    <button
                      key={m}
                      onClick={() =>
                        current == null
                          ? setError("Live price is not available from the auction server yet.")
                          : setAmount(
                              isReverse
                                ? current - lot.increment * m
                                : current + lot.increment * m,
                            )
                      }
                      className="rounded-full border border-border bg-card px-3 py-1 text-xs font-semibold hover:border-[color:var(--auction)] hover:text-[color:var(--auction)]"
                    >
                      {isReverse ? "−" : "+"}
                      {formatINR(lot.increment * m)}
                    </button>
                  ))}
                </div>

                {error && <p className="mt-3 text-xs text-destructive">{error}</p>}

                <button
                  onClick={() => validate() && setConfirm(true)}
                  className="mt-4 w-full rounded-full bg-[color:var(--auction)] px-6 py-3.5 font-display text-base font-bold text-white shadow-[0_10px_30px_-10px_rgba(249,115,22,0.7)] hover:brightness-110"
                >
                  <span className="inline-flex items-center gap-2">
                    <Gavel className="h-4 w-4" /> Review bid
                  </span>
                </button>

                <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
                  <Users className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  Minimum {isReverse ? "reduction" : "increment"}{" "}
                  {formatINR(lot.increment)}. Reserve status:{" "}
                  {current != null && current >= lot.reserve ? "reserve met" : "reserve not met"}.
                </p>
              </>
            )}
          </div>
        </aside>
      </div>

      {confirm && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-background p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <h3 className="font-display text-lg font-extrabold">Confirm your bid</h3>
              <button onClick={() => setConfirm(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              You are bidding <b className="text-foreground">{formatINR(amount)}</b> on{" "}
              {lot.id}
              {perSubLot ? ` (sub-lot ${subLot})` : ""}. Bids are binding and cannot be
              withdrawn.
            </p>
            <div className="mt-5 flex gap-3">
              <button
                onClick={() => setConfirm(false)}
                className="flex-1 rounded-full border border-border py-2.5 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  setSubmitting(true);
                  try {
                    await api.placeBid(lot.id, {
                      amount,
                      idempotency_key: window.crypto.randomUUID(),
                      ...(perSubLot ? { lot: subLot } : {}),
                    });
                    notify("Bid placed", `${formatINR(amount)} on ${lot.id}.`, "success");
                    setConfirm(false);
                    await refreshLiveState();
                    await navigate({ to: "/live/$id", params: { id: lot.id }, replace: true });
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : "Bid could not be placed.");
                    setConfirm(false);
                  } finally { setSubmitting(false); }
                }}
                disabled={submitting}
                className="flex-1 rounded-full bg-[color:var(--auction)] py-2.5 text-sm font-bold text-white"
              >
                Confirm bid
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="font-display text-xl font-extrabold">{value}</div>
      <div className="text-[11px] uppercase tracking-wider text-white/60">{label}</div>
    </div>
  );
}

function fmtRemaining(ms: number) {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${String(s).padStart(2, "0")}s`;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <div className="mx-auto max-w-3xl px-4 py-20 sm:px-6">{children}</div>
    </div>
  );
}

function BackLink() {
  return (
    <Link
      to="/"
      className="mt-6 inline-flex items-center gap-2 rounded-full bg-[color:var(--auction)] px-5 py-2.5 text-sm font-semibold text-white"
    >
      <ArrowLeft className="h-4 w-4" /> Back to marketplace
    </Link>
  );
}
