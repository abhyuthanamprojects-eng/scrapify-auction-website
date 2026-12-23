import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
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
import { bidderDisplay } from "@/lib/bidder-alias";
import { createLivePoller } from "@/lib/live-polling";
import { bidLimit, validBid, formatBidTime } from "@/lib/bid-limit";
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
    const desc = `Live bidding room for ${lot.title} — bidder history, server-synced countdown and minimum-increment validation.`;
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
  const poller = useRef<ReturnType<typeof createLivePoller> | null>(null);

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
        setEmdConfirmed(!lot.emdRequired || ["confirmed", "success", "paid", "locked"].includes(
          String(row?.status ?? row?.state ?? row?.payment_status ?? "").toLowerCase(),
        ));
      })
      .catch(() => {
        if (active) setApproved(false);
      });
    return () => { active = false; };
  }, [lot.id, lot.emdRequired, state.vendorStatus]);

  useEffect(() => {
    setLiveState(null);
    setLiveBids([]);
    setStateError("");
    if (!approved || !emdConfirmed || (lot.rfqRequired && lot.myRfqStatus !== "approved")) return;

    const current = createLivePoller({
      load: (signal) => Promise.all([api.getLiveState(lot.id, signal), api.getAuctionBids(lot.id, signal)]),
      onData: ([stateResponse, bidsResponse]) => {
        const next = stateResponse?.data ?? stateResponse;
        setLiveState(next);
        setLiveBids(Array.isArray(bidsResponse?.data) ? bidsResponse.data : []);
        setStateError("");
        if (next?.server_time) setServerOffset(new Date(next.server_time).getTime() - Date.now());
      },
      onError: (cause) => {
        setStateError(cause instanceof Error && cause.name !== "AbortError"
          ? cause.message : "Live updates timed out. Reconnecting.");
      },
    });
    poller.current = current;
    void current.refresh();
    return () => {
      current.stop();
      if (poller.current === current) poller.current = null;
    };
  }, [lot.id, lot.rfqRequired, lot.myRfqStatus, approved, emdConfirmed]);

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
  const startingValue = liveState?.starting_price_inr;
  const current = currentValue == null ? (startingValue == null ? null : Number(startingValue)) : Number(currentValue);

  const [subLot, setSubLot] = useState("1");
  const [editedAmount, setAmount] = useState<number | null>(null);
  const selectedPart = lot.subLots.find((part) => part.no === subLot);
  const selectedBids = liveBids.filter((bid) => bid.sub_lot_id === subLot);
  const selectedPrice = selectedBids.length
    ? (isReverse ? Math.min : Math.max)(...selectedBids.map((bid) => Number(bid.amount_inr ?? bid.amount)))
    : null;
  const limit = bidLimit(isReverse, selectedPart?.startPrice ?? startingValue ?? lot.currentBid,
    lotType(lot) === "Lot-wise" ? selectedPrice : currentValue == null ? null : Number(currentValue), lot.increment);
  const amount = editedAmount ?? limit;
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");

  const parts = subLots(lot);
  const perSubLot = lotType(lot) === "Lot-wise";

  const board = useMemo(() => {
    const rows = liveBids
      .map((b) => ({
        alias: bidderDisplay(b),
        amount: Number(b.amount_inr ?? b.amount),
        at: b.at ?? "",
        mine: b.is_mine === true,
      }))
      .filter((row) => Number.isFinite(row.amount));
    return rows.sort((a, b) => (isReverse ? a.amount - b.amount : b.amount - a.amount));
  }, [liveBids, isReverse]);

  const myRank = liveState?.own_rank ?? null;

  const validate = () => {
    if (over || liveState?.status !== "live") {
      setError("Bidding is closed or paused.");
      return false;
    }
    if (stateError) {
      setError("Live updates are unavailable. Wait for the room to reconnect before bidding.");
      return false;
    }
    if (current == null || !Number.isFinite(current)) {
      setError("Live price is not available from the auction server yet.");
      return false;
    }
    const min = limit;
    if (!validBid(amount, min, isReverse)) {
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

  if (!approved || !emdConfirmed || (lot.rfqRequired && lot.myRfqStatus !== "approved")) {
    return (
      <Shell>
        <div className="card-soft mx-auto max-w-lg p-8 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-[color:var(--auction)]" />
          <h1 className="mt-3 font-display text-2xl font-extrabold">
            Bidding room locked
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {lot.rfqRequired && lot.myRfqStatus !== "approved"
              ? "Your RFQ must be approved before entering the bidding room. Check the auction details."
              : !approved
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
    <div className="live-room-surface min-h-screen pb-24">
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
          <div className="mb-5 text-white">
            <div className="text-xs font-semibold uppercase tracking-widest text-orange-300">
              {lot.id} · {isReverse ? "Reverse auction" : "Forward auction"} · {lotType(lot)}
            </div>
            <h1 className="mt-1 font-display text-2xl font-extrabold">{lot.title}</h1>
          </div>
          <section className="live-flow-card" aria-label="Current auction status">
            <div className="live-flow-card-inner">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wide text-orange-300">
                    {isReverse ? "Current lowest bid" : "Current highest bid"}
                  </p>
                  <p className="mt-1 font-display text-3xl font-extrabold text-white sm:text-4xl">
                    {current == null ? "—" : formatINR(current)}
                  </p>
                </div>
                <span className={`rounded-full px-3 py-2 text-xs font-bold uppercase ${myRank === 1 ? "bg-emerald-600 text-white" : myRank ? "bg-red-500 text-white" : "bg-white/10 text-white"}`}>
                  {!liveState ? "Connecting" : liveState.status === "paused" ? "Paused" : over ? "Closed" : myRank ? `Rank #${myRank} ${myRank === 1 ? "Leading" : "Outbid"}` : "Live room"}
                </span>
              </div>
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="inline-flex items-center gap-2 text-slate-300">
                  <Users className="h-4 w-4 text-orange-300" />
                  {liveState?.participant_count ?? liveState?.bidders ?? "—"} active bidders
                </span>
                <span className="inline-flex items-center gap-2 font-semibold text-orange-300">
                  <Timer className="h-4 w-4" />
                  {!liveState ? "Connecting" : liveState.status === "paused" ? "Paused" : over ? "Ended" : fmtRemaining(remaining)}
                </span>
              </div>
              {lot.bidExtensionMinutes && <p className="mt-3 text-xs text-slate-400">Each accepted bid adds {lot.bidExtensionMinutes} minutes, up to the maximum auction duration.</p>}
              {liveState?.status === "paused" && <p role="status" className="mt-3 rounded-lg bg-white/10 p-3 text-sm">{liveState.pause_message || "Auction paused"}{liveState.resume_at ? ` · Resumes ${new Date(liveState.resume_at).toLocaleString()}` : ""}</p>}
            </div>
          </section>

          <div className="live-room-panel mt-6 p-5 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Live bid board</h2>
              <span className="text-xs text-slate-400">Your bids are marked You</span>
            </div>
            <ul className="mt-4 divide-y divide-white/10">
              {board.length === 0 && (
                <li className="py-4 text-sm text-muted-foreground">No bids yet.</li>
              )}
              {board.map((r, i) => (
                <li
                  key={i}
                  className={`flex flex-wrap items-center justify-between gap-2 py-3 text-sm ${
                    r.mine ? "font-semibold text-emerald-400" : "text-slate-100"
                  }`}
                >
                  <span className="w-10 text-slate-400">#{i + 1}</span>
                  <span className="min-w-0 flex-1 break-words pr-2">{r.alias}</span>
                  <span className="font-display font-bold">{formatINR(r.amount)}</span>
                  <span className="text-right text-xs text-slate-400">
                    {formatBidTime(r.at)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="live-room-panel p-5 sm:p-6">
            {!liveState ? (
              <div className="text-sm text-muted-foreground" role="status">
                {stateError ? "Waiting for live updates to reconnect." : "Loading live auction state…"}
              </div>
            ) : liveState.status === "paused" ? (
              <div role="status" className="text-center"><h2 className="text-xl font-bold">Bidding paused</h2><p className="mt-2 text-sm">{liveState.pause_message || "Waiting for the seller to resume."}</p></div>
            ) : over ? (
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
                      onChange={(e) => { setSubLot(e.target.value); setAmount(null); }}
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
                    onClick={() => setAmount(amount - lot.increment)}
                    className="px-4 text-lg font-bold text-muted-foreground hover:bg-muted"
                  >
                    −
                  </button>
                  <input
                    aria-label="Bid amount"
                    type="number"
                    value={amount}
                    onChange={(e) => setAmount(Number(e.target.value))}
                    className="w-full bg-transparent text-center font-display text-xl font-bold focus:outline-none"
                  />
                  <button
                    onClick={() => setAmount(amount + lot.increment)}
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
                  onClick={() => { if (validate()) { setAmount(amount); setConfirm(true); } }}
                  disabled={over || !!stateError || current == null}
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
                <p className="mt-2 text-sm" aria-live="polite">
                  {isReverse ? "Maximum valid bid" : "Minimum valid bid"} {formatINR(limit)}
                </p>
              </>
            )}
          </div>
        </aside>
      </div>

      {confirm && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-background p-6 text-foreground shadow-2xl">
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
                  if (!validate()) { setConfirm(false); return; }
                  setSubmitting(true);
                  try {
                    const response = await api.getLiveState(lot.id);
                    const fresh = response?.data ?? response;
                    let price = fresh.current_highest_inr == null ? null : Number(fresh.current_highest_inr);
                    if (perSubLot) {
                      const history = await api.getAuctionBids(lot.id, undefined, subLot);
                      const prices = (history?.data ?? []).map((bid: any) => Number(bid.amount_inr ?? bid.amount));
                      price = prices.length ? (isReverse ? Math.min : Math.max)(...prices) : null;
                    }
                    const freshLimit = bidLimit(isReverse, selectedPart?.startPrice ?? Number(fresh.starting_price_inr),
                      price, Number(fresh.bid_increment_inr));
                    if (fresh.status !== "live" || !validBid(amount, freshLimit, isReverse)) {
                      setError(fresh.status !== "live" ? "Bidding has ended or paused."
                        : `The valid bid limit changed to ${formatINR(freshLimit)}. Review your bid again.`);
                      setConfirm(false);
                      await poller.current?.refresh();
                      return;
                    }
                    await api.placeBid(lot.id, {
                      amount,
                      idempotency_key: window.crypto.randomUUID(),
                      ...(perSubLot ? { lot: subLot } : {}),
                    });
                    setAmount(null);
                    notify("Bid placed", `${formatINR(amount)} on ${lot.id}.`, "success");
                    setConfirm(false);
                    await poller.current?.refresh();
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : "Bid could not be placed.");
                    setConfirm(false);
                  } finally { setSubmitting(false); }
                }}
                disabled={submitting || !!stateError}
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
