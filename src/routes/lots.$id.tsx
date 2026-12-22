import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ShieldCheck,
  Clock,
  Users,
  MapPin,
  Scale,
  Factory,
  Share2,
  Info,
  ArrowDownLeft,
  Heart,
  FileText,
  CalendarClock,
  Layers,
  Gavel,
} from "lucide-react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { fallbackImageForCategory, getLot, toLot, formatINR, formatIstDateTime, timeLeft, type Lot } from "@/lib/auction-data";
import { canonicalLink, jsonLdScript, SITE_ORIGIN } from "@/lib/seo";
import { useTick } from "@/hooks/use-tick";
import { useRegistration } from "@/hooks/use-registration";
import { VendorStatusBanner } from "@/components/vendor-status-banner";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/lib/api-client";
import { bidderDisplay } from "@/lib/bidder-alias";
import { createLivePoller } from "@/lib/live-polling";
import {
  EMD_LABEL,
  documents,
  emdPercent,
  inspection,
  lotType,
  startsAt,
  subLots,
  terms,
  type EmdStatus,
} from "@/lib/customer-flow";

function normalizeEmdStatus(value: unknown): EmdStatus {
  const status = String(value ?? "").toLowerCase();
  if (["confirmed", "success", "paid", "locked"].includes(status)) return "confirmed";
  if (["pending", "processing", "initiated"].includes(status)) return "pending";
  if (["refund_initiated", "refund-pending"].includes(status)) return "refund_initiated";
  if (["refunded", "released"].includes(status)) return "refunded";
  return "not_paid";
}

export const Route = createFileRoute("/lots/$id")({
  loader: async ({ params }) => {
    let lot: Lot;
    try {
      lot = await getLot(params.id);
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      if (status === 404 || status === 403 || (error instanceof Error && /not found/i.test(error.message))) {
        throw notFound();
      }
      throw error;
    }
    let emdStatus: EmdStatus = "not_paid";
    if (api.getToken()) {
      try {
        const response = await api.getEmd({ auction: params.id });
        const rows = Array.isArray(response?.data?.data)
          ? response.data.data
          : Array.isArray(response?.data)
            ? response.data
            : [];
        const row = rows.find((item: any) =>
          [item.auction_id, item.auction_code, item.auction?.id, item.auction?.code]
            .filter((value) => value != null)
            .some((value) => String(value) === params.id),
        );
        emdStatus = normalizeEmdStatus(row?.status ?? row?.state ?? row?.payment_status);
      } catch {
        // Public listing remains available when EMD state lookup fails.
      }
    }
    return { lot, emdStatus };
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return {
        meta: [
          { title: "Lot not found — Scrapify Auction" },
          { name: "robots", content: "noindex" },
        ],
      };
    }
    const { lot } = loaderData;
    const desc = `${lot.title} • ${lot.weight} • ${lot.location}. Current ${
      lot.auctionType === "reverse" ? "L1" : "highest bid"
    } ${formatINR(lot.currentBid)} on Scrapify Auction.`;
    return {
      meta: [
        { title: `${lot.title} — Scrapify Auction` },
        { name: "description", content: desc },
        { property: "og:title", content: `${lot.title} — Scrapify Auction` },
        { property: "og:description", content: desc },
      ],
      links: [canonicalLink(`/lots/${lot.id}`)],
      scripts: [
        jsonLdScript({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "Marketplace", item: `${SITE_ORIGIN}/` },
                { "@type": "ListItem", position: 2, name: lot.title, item: `${SITE_ORIGIN}/lots/${lot.id}` },
              ],
            },
            {
              "@type": "Product",
              name: lot.title,
              sku: lot.id,
              category: lot.category,
              description: lot.description || desc,
              seller: lot.seller ? { "@type": "Organization", name: lot.seller } : undefined,
            },
          ],
        }),
      ],
    };
  },
  component: LotDetail,
  notFoundComponent: () => (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main id="main-content" className="mx-auto max-w-2xl px-4 py-24 text-center">
        <h1 className="font-display text-3xl font-bold">Lot not found</h1>
        <p className="mt-2 text-muted-foreground">This auction may have ended or been withdrawn.</p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-2 rounded-full bg-[color:var(--auction)] px-5 py-2.5 text-sm font-semibold text-white"
        >
          <ArrowLeft className="h-4 w-4" /> Back to marketplace
        </Link>
      </main>
      <SiteFooter />
    </div>
  ),
  errorComponent: ({ error, reset }) => (
    <div className="flex min-h-screen flex-col bg-background">
      <main id="main-content" className="flex-1 p-12 text-center">
        <p className="text-destructive">{error instanceof Error ? error.message : String(error)}</p>
        <button onClick={reset} className="mt-4 underline">
          Retry
        </button>
      </main>
      <SiteFooter />
    </div>
  ),
});

function LotDetail() {
  const { lot: initialLot, emdStatus: initialEmdStatus } = Route.useLoaderData() as {
    lot: Lot;
    emdStatus: EmdStatus;
  };
  const [lot, setLot] = useState(initialLot);
  useEffect(() => { setLot(initialLot); }, [initialLot]);
  useEffect(() => {
    if (lot.status === "ended") return;
    const status = createLivePoller({
      load: (signal) => api.getAuction(initialLot.id, signal),
      onData: (response) => setLot(toLot(response.data ?? response)),
      onError: () => {},
      intervalMs: 5000,
    });
    void status.refresh();
    return () => status.stop();
  }, [initialLot.id, lot.status]);
  const { primaryRole, user } = useAuth();
  useTick(1000);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const t = hydrated ? timeLeft(lot.endsAt) : { label: "—", urgent: false };
  const [amount, setAmount] = useState(lot.currentBid + lot.increment);
  const fallbackImg = fallbackImageForCategory(lot.category);
  const [heroSrc, setHeroSrc] = useState(lot.image);
  const heroImgRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    setHeroSrc(lot.image);
    const el = heroImgRef.current;
    if (el && el.complete && el.naturalWidth === 0 && lot.image !== fallbackImg) {
      setHeroSrc(fallbackImg);
    }
  }, [lot.image, fallbackImg]);
  const isReverse = lot.auctionType === "reverse";
  const { state } = useRegistration();
  const approved = user?.vendor?.status === "approved";
  const pending = user?.vendor?.status === "pending" || (state.paymentSubmitted && !approved && !user);
  const part = lot.isRegistered ? { lotId: lot.id } : undefined;
  const [emdStatus, setEmdStatus] = useState<EmdStatus>(initialEmdStatus);
  const [emdBusy, setEmdBusy] = useState(false);
  const [watching, setWatching] = useState(lot.isInterested);
  const [watchBusy, setWatchBusy] = useState(false);
  const [bidHistory, setBidHistory] = useState<Array<{ bidder: string; amount: number; at: string }>>([]);
  const [historyError, setHistoryError] = useState(false);
  useEffect(() => {
    setBidHistory([]);
    setHistoryError(false);
    const history = createLivePoller({
      load: (signal) => api.getAuctionBids(lot.id, signal),
      onData: (response) => {
        const rows = Array.isArray(response?.data) ? response.data : [];
        setBidHistory(rows.map((bid: any) => ({
          bidder: bidderDisplay(bid), amount: Number(bid.amount_inr ?? bid.amount), at: String(bid.at ?? ""),
        })));
        setHistoryError(false);
      },
      onError: () => setHistoryError(true),
      intervalMs: lot.status === "live" ? 5000 : 60000,
    });
    void history.refresh();
    return () => history.stop();
  }, [lot.id, lot.status, user?.id]);
  const emdOk = !lot.emdRequired || emdStatus === "confirmed";
  const canBid = approved && lot.isRegistered && emdOk && lot.status === "live";
  const lockEmd = async () => {
    setEmdBusy(true);
    try {
      const response = await api.lockEmd(lot.id);
      const status = normalizeEmdStatus(response?.data?.status ?? response?.status ?? "pending");
      setEmdStatus(status);
    } catch (error) {
      // Keep the user on the listing and show the server's actual reason.
      window.alert(error instanceof Error ? error.message : "Unable to lock EMD.");
    } finally {
      setEmdBusy(false);
    }
  };
  const toggleWatching = async () => {
    setWatchBusy(true);
    try {
      if (watching) {
        await api.unmarkInterested(lot.id);
        setWatching(false);
      } else {
        await api.markInterested(lot.id);
        setWatching(true);
      }
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Unable to update watchlist.");
    } finally {
      setWatchBusy(false);
    }
  };
  const fmt = (ms: number) => formatIstDateTime(ms);

  return (
    <div className="min-h-screen bg-background pb-32">
      <SiteHeader />
      <VendorStatusBanner />

      <main id="main-content">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Back to marketplace
        </Link>
      </div>

      <div className="mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 lg:grid-cols-[1.4fr_1fr]">
        {/* Left: image + facts */}
        <div className="min-w-0">
          <div className="card-soft overflow-hidden">
            <div className="relative aspect-[4/3] bg-muted">
              <img
                ref={heroImgRef}
                src={heroSrc}
                alt={lot.title}
                fetchPriority="high"
                decoding="async"
                onError={() => {
                  if (heroSrc !== fallbackImg) setHeroSrc(fallbackImg);
                }}
                className="h-full w-full object-cover"
                width={1024}
                height={768}
              />
              <div className="absolute left-4 top-4 flex items-center gap-2">
                {lot.status === "live" && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-white">
                    <span className="live-dot" /> Live now
                  </span>
                )}
                {isReverse && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[color:var(--accent-blue)] px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-white">
                    <ArrowDownLeft className="h-3.5 w-3.5" /> Reverse
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="mt-6">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <span className="rounded-full bg-muted px-2 py-0.5">{lot.category}</span>
              <span>{lot.id}</span>
              <span>·</span>
              <span>{lot.condition}</span>
            </div>
            <h1 className="mt-2 font-display text-3xl font-extrabold text-foreground sm:text-4xl">
              {lot.title}
            </h1>
            <p className="mt-3 max-w-2xl text-muted-foreground">{lot.description}</p>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Fact icon={Scale} label="Weight" value={lot.weight} />
            <Fact icon={MapPin} label="Pickup" value={lot.location} />
            <Fact icon={Factory} label="Seller" value={lot.seller} />
            <Fact icon={Users} label="Bidders" value={String(lot.bidders)} />
          </div>

          {/* Schedule */}
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <Fact icon={CalendarClock} label="Starts" value={fmt(startsAt(lot))} />
            <Fact icon={CalendarClock} label="Ends" value={fmt(lot.endsAt)} />
            <Fact
              icon={Layers}
              label="Auction type"
              value={`${lotType(lot)} · ${isReverse ? "Reverse" : "Forward"}`}
            />
          </div>

          {/* Sub-lots */}
          <div className="mt-8 card-soft overflow-hidden">
            <div className="border-b border-border px-5 py-3">
              <h2 className="font-display text-lg font-bold">Lot breakdown</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead className="bg-muted text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 sm:px-5">Sub-lot</th>
                    <th className="px-4 py-2 sm:px-5">Material</th>
                    <th className="px-4 py-2 sm:px-5">Qty</th>
                    <th className="px-4 py-2 sm:px-5">Base price</th>
                  </tr>
                </thead>
                <tbody>
                  {subLots(lot).map((sl) => (
                    <tr key={sl.no} className="border-t border-border">
                      <td className="px-4 py-2.5 font-medium sm:px-5">{sl.no}</td>
                      <td className="px-4 py-2.5 sm:px-5">{sl.description}</td>
                      <td className="px-4 py-2.5 sm:px-5">{sl.quantity}</td>
                      <td className="px-4 py-2.5 font-display font-bold sm:px-5">
                        {formatINR(sl.startPrice)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Inspection */}
          <div className="mt-8 card-soft p-6">
            <h2 className="font-display text-lg font-bold">Inspection</h2>
            <dl className="mt-3 grid gap-3 sm:grid-cols-2">
              {Object.entries(inspection(lot)).map(([label, value]) => (
                <div key={label} className="min-w-0 rounded-xl border border-border p-3 text-sm">
                  <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    {label}
                  </dt>
                  <dd className="mt-0.5 break-words font-semibold text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Terms & documents */}
          <div className="mt-8 grid gap-6 sm:grid-cols-2">
            <div className="card-soft p-6">
              <h2 className="font-display text-lg font-bold">Terms &amp; conditions</h2>
              <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                {terms(lot).map((t2) => (
                  <li key={t2} className="flex gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--auction)]" />
                    {t2}
                  </li>
                ))}
              </ul>
            </div>
            <div className="card-soft p-6">
              <h2 className="font-display text-lg font-bold">Documents</h2>
              <ul className="mt-3 space-y-2">
                {documents(lot).map((d) => (
                  <li key={d.name}>
                    <button className="flex w-full items-center justify-between rounded-xl border border-border px-3 py-2.5 text-sm hover:border-[color:var(--auction)]">
                      <span className="flex items-center gap-2 font-medium">
                        <FileText className="h-4 w-4 text-[color:var(--accent-blue)]" />
                        {d.name}
                      </span>
                      <span className="text-xs text-muted-foreground">{d.size}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Bid history */}
          <div className="mt-8 card-soft p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Bid history</h2>
              <span className="text-xs text-muted-foreground">Participant history</span>
            </div>
            <ul className="mt-4 divide-y divide-border">
              {historyError && <li className="py-4 text-sm text-destructive">Bid history is temporarily unavailable.</li>}
              {!historyError && bidHistory.length === 0 && (
                <li className="py-4 text-sm text-muted-foreground">
                  No bids yet — be the first once the auction opens.
                </li>
              )}
              {bidHistory.map((h, i) => (
                <li key={i} className="flex items-center justify-between py-3 text-sm">
                  <span className="font-medium text-foreground">{h.bidder}</span>
                  <span className="font-display font-bold text-[color:var(--navy)]">
                    {formatINR(h.amount)}
                  </span>
                  <span className="text-xs text-muted-foreground">{h.at}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Right: bid panel */}
        <aside className="min-w-0 lg:sticky lg:top-24 lg:self-start">
          {primaryRole === "seller" ? (
            <div className="card-soft p-6">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <ShieldCheck className="h-4 w-4 text-[color:var(--auction)]" /> Seller view
              </div>
              <h2 className="mt-3 font-display text-xl font-extrabold">Public auction information</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Sellers cannot participate or submit bids. Manage only auctions owned by your account from the Seller workspace.
              </p>
              <Link
                to="/console"
                className="mt-5 block w-full rounded-full bg-[color:var(--navy)] py-2.5 text-center text-sm font-bold text-white"
              >
                Open Seller workspace
              </Link>
            </div>
          ) : (
            <>
          <div className="card-soft overflow-hidden">
            <div className="bg-[color:var(--navy)] p-6 text-white">
              <div className="flex items-center justify-between text-xs uppercase tracking-wider text-white/70">
                <span>{isReverse ? "Current L1" : "Highest bid"}</span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${
                    t.urgent ? "bg-[color:var(--auction)]" : "bg-white/10"
                  }`}
                >
                  <Clock className="h-3 w-3" /> {t.label}
                </span>
              </div>
              <div className="mt-2 font-display text-4xl font-extrabold">
                {formatINR(lot.currentBid)}
              </div>
              <div className="mt-1 text-sm text-white/70">
                Reserve {formatINR(lot.reserve)} · Increment {formatINR(lot.increment)}
              </div>
            </div>

            <div className="p-6">
              <label
                htmlFor="lot-bid-amount"
                className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
              >
                Your bid amount (INR)
              </label>
              <div className="mt-2 flex items-stretch overflow-hidden rounded-xl border border-border">
                <button
                  type="button"
                  aria-label="Decrease bid amount"
                  onClick={() =>
                    setAmount((a: number) => Math.max(lot.increment, a - lot.increment))
                  }
                  className="px-4 text-lg font-bold text-muted-foreground hover:bg-muted"
                >
                  −
                </button>
                <input
                  id="lot-bid-amount"
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="w-full bg-transparent text-center font-display text-xl font-bold focus:outline-none"
                />
                <button
                  type="button"
                  aria-label="Increase bid amount"
                  onClick={() => setAmount((a: number) => a + lot.increment)}
                  className="px-4 text-lg font-bold text-muted-foreground hover:bg-muted"
                >
                  +
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {[lot.increment, lot.increment * 2, lot.increment * 5].map((step) => (
                  <button
                    key={step}
                    onClick={() => setAmount((a: number) => a + step)}
                    className="rounded-full border border-border bg-card px-3 py-1 text-xs font-semibold text-foreground hover:border-[color:var(--auction)] hover:text-[color:var(--auction)]"
                  >
                    +{formatINR(step)}
                  </button>
                ))}
              </div>

              {canBid ? (
                <Link
                  to="/live/$id"
                  params={{ id: lot.id }}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[color:var(--auction)] px-6 py-3.5 font-display text-base font-bold text-white shadow-[0_10px_30px_-10px_rgba(249,115,22,0.7)] transition-transform hover:brightness-110 active:scale-[0.99]"
                >
                  <Gavel className="h-4 w-4" /> Enter bidding room
                </Link>
              ) : (
                <button
                  disabled
                  title={
                    !approved
                      ? "Complete registration and KYC approval to bid"
                      : !lot.isRegistered
                        ? lot.registrationOpen ? "Register before the auction starts to participate" : "Registration has closed; this auction is view-only"
                      : !emdOk
                        ? "Pay and get EMD confirmed to bid"
                        : "Auction is not live"
                  }
                  className="mt-4 w-full cursor-not-allowed rounded-full bg-[color:var(--auction)] px-6 py-3.5 font-display text-base font-bold text-white opacity-50"
                >
                  {!lot.isRegistered && !lot.registrationOpen ? "Registration closed" : "Bidding locked"}
                </button>
              )}

              {!approved && (
                <Link
                  to="/register"
                  className="mt-2 block w-full rounded-full border border-[color:var(--auction)]/50 bg-[color:var(--auction)]/5 px-4 py-2 text-center text-xs font-semibold text-[color:var(--auction)] hover:bg-[color:var(--auction)]/10"
                >
                  {pending ? "Verification pending — view status" : "Register to unlock bidding"}
                </Link>
              )}

              {approved && !lot.isRegistered && (
                <p className="mt-2 text-center text-xs font-semibold text-muted-foreground">
                  {lot.registrationOpen ? "Complete the EMD/terms registration before the auction starts." : "Registration has ended. You can view auction details only."}
                </p>
              )}

              {/* EMD participation */}
              <div className="mt-4 rounded-xl border border-border p-4">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <ShieldCheck className="h-3.5 w-3.5 text-[color:var(--auction)]" /> EMD
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">
                    {EMD_LABEL[emdStatus]}
                  </span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  <b className="text-foreground">{formatINR(lot.emd)}</b> ({emdPercent(lot)}% of
                  base) refundable deposit. Auto-released if you do not win.
                </p>

                {approved && lot.registrationOpen && emdStatus === "not_paid" && !part && (
                  <button
                    disabled={emdBusy}
                    onClick={() => void lockEmd()}
                    className="mt-3 w-full rounded-full bg-[color:var(--navy)] py-2.5 text-sm font-bold text-white"
                  >
                    {emdBusy ? "Joining auction…" : "Join auction and lock EMD"}
                  </button>
                )}

                {approved && !lot.registrationOpen && !lot.isRegistered && (
                  <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                    Registration ended. New participants cannot join this auction.
                  </p>
                )}

                {approved && part && emdStatus === "not_paid" && (
                  <button
                    disabled={emdBusy}
                    onClick={() => void lockEmd()}
                    className="mt-3 w-full rounded-full bg-[color:var(--auction)] py-2.5 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {emdBusy ? "Locking EMD…" : `Lock EMD ${formatINR(lot.emd)}`}
                  </button>
                )}

                {emdStatus === "pending" && (
                  <button
                    disabled={emdBusy}
                    onClick={() => void lockEmd()}
                    className="mt-3 w-full rounded-full border border-border py-2 text-xs font-semibold hover:border-emerald-600"
                  >
                    {emdBusy ? "Checking payment status…" : "Refresh payment status"}
                  </button>
                )}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  disabled={watchBusy}
                  onClick={() => void toggleWatching()}
                  className={`inline-flex items-center justify-center gap-2 rounded-full border py-2 text-sm ${
                    watching
                      ? "border-[color:var(--auction)] text-[color:var(--auction)]"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Heart className={`h-4 w-4 ${watching ? "fill-current" : ""}`} />
                  {watchBusy ? "Updating…" : watching ? "Watching" : "Watch"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof navigator !== "undefined") {
                      if (navigator.share) {
                        void navigator.share({ title: lot.title, url: window.location.href }).catch(() => {});
                      } else {
                        void navigator.clipboard?.writeText(window.location.href).catch(() => {});
                      }
                    }
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-border py-2 text-sm text-muted-foreground hover:text-foreground"
                >
                  <Share2 className="h-4 w-4" /> Share
                </button>
              </div>

              {lot.status === "ended" && (
                <Link
                  to="/results/$id"
                  params={{ id: lot.id }}
                  className="mt-3 block w-full rounded-full border border-border py-2 text-center text-sm font-semibold hover:border-[color:var(--auction)]"
                >
                  View result &amp; payment
                </Link>
              )}
            </div>
          </div>

          <div className="mt-4 card-soft flex items-start gap-3 p-4 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--accent-blue)]" />
            <span>
              Bidding is unlocked after KYC approval. Eligible participants can see company names
              in the bid history.
            </span>
          </div>
            </>
          )}
        </aside>
      </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function Fact({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div className="min-w-0 card-soft p-4">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        <Icon className="h-3.5 w-3.5 shrink-0" /> {label}
      </div>
      <div className="mt-1 break-words text-sm font-semibold text-foreground">{value}</div>
    </div>
  );
}
