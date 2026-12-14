import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  Download,
  FileText,
  Truck,
  XCircle,
  CircleDollarSign,
} from "lucide-react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { getLot, formatINR, formatIstDateTime, type Lot } from "@/lib/auction-data";
import { api } from "@/lib/api-client";
import { EMD_LABEL } from "@/lib/customer-flow";
import { canonicalLink } from "@/lib/seo";

export const Route = createFileRoute("/results/$id")({
  loader: async ({ params }) => {
    const lot = await getLot(params.id).catch(() => null);
    if (!lot) throw notFound();
    return { lot };
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return {
        meta: [
          { title: "Result unavailable — Scrapify Auction" },
          { name: "robots", content: "noindex" },
        ],
      };
    }
    const { lot } = loaderData;
    const desc = `Auction result and order payment summary for ${lot.title}.`;
    return {
      meta: [
        { title: `Result · ${lot.title} — Scrapify Auction` },
        { name: "description", content: desc },
        { property: "og:title", content: `Result · ${lot.title}` },
        { property: "og:description", content: desc },
        { name: "robots", content: "noindex" },
      ],
      links: [canonicalLink(`/results/${lot.id}`)],
    };
  },
  component: ResultPage,
  notFoundComponent: () => (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <div className="mx-auto max-w-2xl px-4 py-24 text-center">
        <h1 className="font-display text-3xl font-bold">Result not found</h1>
        <Link to="/" className="mt-6 inline-block underline">
          Back to marketplace
        </Link>
      </div>
      <SiteFooter />
    </div>
  ),
});

type ResultLoadStatus = "loading" | "guest" | "unauthorized" | "forbidden" | "not_found" | "error" | "ready";

function ResultPage() {
  const { lot } = Route.useLoaderData() as { lot: Lot };
  const [authoritativeResult, setAuthoritativeResult] = useState<any>(null);
  const [resultStatus, setResultStatus] = useState<ResultLoadStatus>("loading");
  const [order, setOrder] = useState<any>(null);
  const [auctionOrders, setAuctionOrders] = useState<any[]>([]);
  const [actionBusy, setActionBusy] = useState(false);
  const [paymentDetails, setPaymentDetails] = useState<Record<string, string>>({});
  const [proof, setProof] = useState<File | null>(null);

  useEffect(() => {
    let active = true;
    setAuthoritativeResult(null);
    setAuctionOrders([]);
    setOrder(null);
    setProof(null);
    setRef("");
    if (!api.getToken()) {
      setResultStatus("guest");
      return () => { active = false; };
    }
    setResultStatus("loading");
    void api.getPlatformConfig().then((response) => {
      if (active) setPaymentDetails(response.auction_payment_details ?? {});
    }).catch(() => { if (active) setPaymentDetails({}); });
    void api.getAuctionResult(lot.id).then((response) => {
      if (!active) return;
      setAuthoritativeResult(response.data ?? response);
      setResultStatus("ready");
    }).catch((err: unknown) => {
      if (!active) return;
      const status = (err as { status?: number } | null)?.status;
      if (status === 401) setResultStatus("unauthorized");
      else if (status === 403) setResultStatus("forbidden");
      else if (status === 404) setResultStatus("not_found");
      else setResultStatus("error");
    });
    void api.getOrders().then((ordersResponse) => {
      if (!active) return;
      const rows = Array.isArray(ordersResponse?.data) ? ordersResponse.data : [];
      const matching = rows.filter((row: any) => String(row.auction_id) === lot.id);
      setAuctionOrders(matching);
      setOrder(matching[0] ?? null);
    }).catch(() => {});
    return () => { active = false; };
  }, [lot.id]);

  const participant = authoritativeResult?.participant;
  const myBid = participant?.amount == null ? null : Number(participant.amount);
  const resultReady = resultStatus === "ready" && Boolean(authoritativeResult || order);
  const outcome: "won" | "lost" | "reserve" | "pending" = !resultReady
    ? "pending"
    : participant?.reserve_not_met
      ? "reserve"
      : order || [1, "H1", "L1"].includes(participant?.rank)
        ? "won"
        : "lost";
  const emdRecord = authoritativeResult?.emd ?? null;
  const emdHeld = Number(order?.emd_applied_inr ?? emdRecord?.amount ?? 0);
  const sum = {
    h1: Number(order?.winning_amount_inr ?? myBid ?? 0),
    gst: Number(order?.gst_amount_inr ?? 0),
    tcs: Number(order?.tcs_amount_inr ?? 0),
  };
  const total = Number(order?.total_amount_inr ?? 0);
  const balance = Number(order?.balance_due_inr ?? 0);
  const payment = Boolean(order?.paid_at);
  const submission = order?.payment_submission;
  const hasBank = ["bank_name", "account_name", "account_number", "ifsc"].every((key) => paymentDetails[key]);
  const hasInstructions = hasBank || !!paymentDetails.upi_id || !!paymentDetails.qr_url;
  const pickup = order?.pickup ?? null;
  const participation = { emd: String(emdRecord?.status ?? "not_paid").toLowerCase() };
  const [ref, setRef] = useState("");
  const [slot, setSlot] = useState("");

  const headingText = !resultReady
    ? resultStatus === "guest"
      ? "Sign in required to view your result"
      : resultStatus === "unauthorized"
        ? "Your session expired — please sign in again"
        : resultStatus === "forbidden"
          ? "Result restricted to auction participants"
          : resultStatus === "not_found"
            ? "Auction result not published yet"
            : resultStatus === "error"
              ? "Unable to load auction result"
              : "Loading verified result…"
    : outcome === "won"
      ? "You won this auction"
      : outcome === "reserve"
        ? "Reserve not met"
        : "You did not win";

  return (
    <div className="min-h-screen bg-background pb-24">
      <SiteHeader />
      <main id="main-content" className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        <Link
          to="/lots/$id"
          params={{ id: lot.id }}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Back to lot
        </Link>

        <div
          className={`mt-6 card-soft p-6 ${
            outcome === "won" ? "border-emerald-500/40" : ""
          }`}
        >
          <div className="flex items-center gap-3">
            {outcome === "won" ? (
              <BadgeCheck className="h-8 w-8 text-emerald-600" />
            ) : (
              <XCircle className="h-8 w-8 text-muted-foreground" />
            )}
            <div>
              <h1 className="font-display text-2xl font-extrabold text-foreground">
                {headingText}
              </h1>
              <p className="text-sm text-muted-foreground">
                {lot.id} · {lot.title}
              </p>
            </div>
          </div>
          {(resultStatus === "guest" || resultStatus === "unauthorized") && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-4 text-sm">
              <p className="text-muted-foreground">
                Participant rankings, balance payables, and EMD status are private. Sign in with your bidder or seller account to view authoritative records.
              </p>
              <Link
                to="/auth"
                search={{ mode: "signin", redirect: `/results/${lot.id}` }}
                className="rounded-full bg-[color:var(--auction)] px-4 py-2 text-xs font-semibold text-white hover:brightness-110"
              >
                Sign in to view result
              </Link>
            </div>
          )}
          {resultStatus === "forbidden" && (
            <p className="mt-4 rounded-xl border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
              Only approved bidders who participated in this auction, the auction owner, or authorized administrators can access participant outcomes and financial settlement records.
            </p>
          )}
        </div>

        {authoritativeResult && (
          <section className="mt-6 card-soft p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-lg font-bold">Verified auction result</h2>
              <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {authoritativeResult.status ?? "provisional"}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              This result is calculated from the server-side close snapshot. The applied configuration and terms cannot be changed after close.
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-border p-4 text-sm sm:grid-cols-4">
              <div><dt className="text-xs text-muted-foreground">Final value</dt><dd className="font-semibold">{authoritativeResult.final_value == null ? "—" : formatINR(Number(authoritativeResult.final_value))}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Server outcome</dt><dd className="font-semibold">Authoritative</dd></div>
              <div><dt className="text-xs text-muted-foreground">Terms version</dt><dd className="font-semibold">{authoritativeResult.terms_version_id ?? "—"}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Config snapshot</dt><dd className="font-semibold">{authoritativeResult.config_snapshot_id ?? "—"}</dd></div>
            </dl>
            <div className="mt-4 rounded-xl border border-border p-4 text-sm">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div><div className="text-xs text-muted-foreground">Your rank</div><div className="font-semibold">{authoritativeResult.participant?.rank ?? "Not ranked"}</div></div>
                <div><div className="text-xs text-muted-foreground">Your bid</div><div className="font-semibold">{authoritativeResult.participant?.amount == null ? "—" : formatINR(Number(authoritativeResult.participant.amount))}</div></div>
                <div><div className="text-xs text-muted-foreground">Confirmation</div><div className="font-semibold">{authoritativeResult.participant?.confirmation_status ?? "—"}</div></div>
                <div><div className="text-xs text-muted-foreground">EMD status</div><div className="font-semibold">{authoritativeResult.emd?.status ?? "—"}</div></div>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">Only your participant and EMD details are shown here. Other bidders' financial information is private.</p>
            </div>
            {authoritativeResult.seller?.ranking && (
              <div className="mt-4 rounded-xl border border-border p-4 text-sm">
                <h3 className="font-semibold">Seller result view</h3>
                <p className="mt-1 text-xs text-muted-foreground">Bidder identities and EMD details are intentionally hidden.</p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {authoritativeResult.seller.ranking.map((row: any) => <div key={row.rank} className="rounded-lg bg-muted/40 p-2"><div className="text-xs text-muted-foreground">{row.rank}</div><div className="font-semibold">{formatINR(Number(row.amount))}</div></div>)}
                </div>
              </div>
            )}
          </section>
        )}

        {(outcome === "won" || Boolean(order)) && resultReady && (
          <>
            <section className="mt-6 card-soft p-6">
              <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold">Payable summary</h2>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-semibold hover:border-[color:var(--auction)] print:hidden"
                >
                  <Download className="h-3.5 w-3.5" /> Award letter (PDF)
                </button>
              </div>
              {auctionOrders.length > 1 && <label className="mt-4 block text-sm">Order
                <select value={order?.id ?? ""} className="ml-2 rounded border p-1" disabled={actionBusy} onChange={(event) => {
                  setOrder(auctionOrders.find((row) => row.id === event.target.value));
                  setProof(null);
                  setRef("");
                }}>
                  {auctionOrders.map((row) => <option key={row.id} value={row.id}>{row.id}{row.lot_id ? ` · ${row.lot_id}` : ""}</option>)}
                </select>
              </label>}
              {order ? <dl className="mt-4 overflow-hidden rounded-xl border border-border text-sm">
                <Money label="H1 value" value={sum.h1} />
                <Money label="GST" value={sum.gst} />
                <Money label="TCS" value={sum.tcs} />
                <Money label="Total" value={total} strong />
                <Money label="Less EMD held" value={-emdHeld} />
                <Money label="Balance payable" value={balance} strong />
              </dl> : <p className="mt-3 text-sm">Order details will appear once the order has been issued.</p>}
            </section>

            <section className="mt-6 card-soft p-6">
              <h2 className="font-display text-lg font-bold">Balance payment</h2>
              {payment ? (
                <p className="mt-2 text-sm text-emerald-700">
                  Payment verified by finance.
                </p>
              ) : submission?.status === "pending" ? (
                <p className="mt-2 text-sm">Reference {submission.transaction_id} is awaiting finance review. Check this page again for the decision.</p>
              ) : !order || order.status !== "awaiting_payment" || !hasInstructions ? (
                <p className="mt-2 text-sm">Payment instructions are currently unavailable for this order.</p>
              ) : (
                <div className="mt-3 grid gap-3 text-sm">
                  <p>Transfer {formatINR(balance)}, then upload your receipt for finance review.</p>
                  {submission?.status === "rejected" && <p role="alert">Proof rejected: {submission.rejection_reason}</p>}
                  {hasBank && <p>{paymentDetails.bank_name} · {paymentDetails.account_name}<br />Account {paymentDetails.account_number} · IFSC {paymentDetails.ifsc}</p>}
                  {paymentDetails.upi_id && <p>UPI ID: {paymentDetails.upi_id}</p>}
                  {paymentDetails.qr_url && <img className="w-40" src={paymentDetails.qr_url} alt="Auction payment QR code" />}
                  <input
                    value={ref}
                    onChange={(e) => setRef(e.target.value)}
                    aria-label="UTR or transaction ID"
                    placeholder="UTR or transaction ID"
                    maxLength={120}
                    className="flex-1 rounded-xl border border-border bg-background px-3 py-2.5 text-sm"
                  />
                  <input key={order.id} aria-label="Payment receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    if (file && file.size > 10 * 1024 * 1024) {
                      event.target.value = "";
                      setProof(null);
                      window.alert("Choose a receipt up to 10 MB.");
                      return;
                    }
                    setProof(file);
                  }} />
                  <button
                    disabled={!ref.trim() || !proof || !order || actionBusy}
                    onClick={async () => {
                      if (!order || !proof) return;
                      setActionBusy(true);
                      try {
                        const response = await api.submitOrderPayment(order.id, ref.trim(), proof);
                        const updated = { ...order, payment_submission: response.payment };
                        setOrder(updated);
                        setAuctionOrders((rows) => rows.map((row) => row.id === updated.id ? updated : row));
                        setProof(null);
                        setRef("");
                      }
                      catch (error) { window.alert(error instanceof Error ? error.message : "Payment could not be recorded."); }
                      finally { setActionBusy(false); }
                    }}
                    className="rounded-full bg-[color:var(--auction)] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {actionBusy ? "Uploading…" : "Submit payment proof"}
                  </button>
                </div>
              )}
            </section>

            <section className="mt-6 card-soft p-6">
              <h2 className="font-display text-lg font-bold">Lifting &amp; gate pass</h2>
              {pickup ? (
                <div className="mt-3 rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4 text-sm">
                  <div className="flex items-center gap-2 font-semibold text-emerald-800">
                    <Truck className="h-4 w-4" /> Pickup scheduled · {formatIstDateTime(Date.parse(pickup.window_start))}
                  </div>
                  <p className="mt-1 text-emerald-800/80">
                    Delivery status: In progress. Show the gate pass at {lot.location}.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const lines = [
                        `SCRAPIFY AUCTION - PICKUP & GATE PASS SUMMARY`,
                        `Order: ${order?.code ?? order?.id ?? lot.id}`,
                        `Auction: ${lot.title} (${lot.id})`,
                        `Location: ${lot.location}`,
                        `Pickup Window: ${formatIstDateTime(Date.parse(pickup.window_start))}`,
                        ...(pickup.gate_pass_number ? [`Gate Pass: ${pickup.gate_pass_number}`] : []),
                        ...(pickup.qr_token ? [`Verification Token: ${pickup.qr_token}`] : []),
                        `Payment Status: ${payment ? "Settled" : "Pending"}`,
                      ];
                      const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `gate-pass-${String(order?.code ?? order?.id ?? lot.id)}.txt`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      URL.revokeObjectURL(url);
                    }}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-600/40 px-3 py-1.5 text-xs font-semibold text-emerald-800 print:hidden"
                  >
                    <FileText className="h-3.5 w-3.5" /> Download gate pass
                  </button>
                </div>
              ) : (
                <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                  <input
                    type="datetime-local"
                    value={slot}
                    onChange={(e) => setSlot(e.target.value)}
                    className="flex-1 rounded-xl border border-border bg-background px-3 py-2.5 text-sm"
                  />
                  <button
                    disabled={!slot || !payment || !order || actionBusy}
                    title={!payment ? "Finance must verify the balance payment first" : undefined}
                    onClick={async () => {
                      if (!order) return;
                      const start = new Date(slot);
                      const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
                      setActionBusy(true);
                      try { const response = await api.scheduleOrderPickup(order.id, { window_start: start.toISOString(), window_end: end.toISOString(), warehouse: lot.location }); setOrder({ ...order, pickup: response.pickup ?? response.data?.pickup }); }
                      catch (error) { window.alert(error instanceof Error ? error.message : "Pickup could not be scheduled."); }
                      finally { setActionBusy(false); }
                    }}
                    className="rounded-full bg-[color:var(--navy)] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                  >
                    Schedule lifting
                  </button>
                </div>
              )}
            </section>
          </>
        )}

        {resultReady && outcome !== "won" && !order && (
          <section className="mt-6 card-soft p-6">
            <div className="flex items-center gap-2">
              <CircleDollarSign className="h-5 w-5 text-[color:var(--accent-blue)]" />
              <h2 className="font-display text-lg font-bold">EMD refund tracker</h2>
            </div>
            {!emdRecord ? (
              <p className="mt-2 text-sm text-muted-foreground">
                No EMD lock record is associated with this account for {lot.id}.
              </p>
            ) : participation.emd === "forfeited" ? (
              <p className="mt-2 text-sm text-destructive">
                EMD of {formatINR(Number(emdRecord.amount ?? 0))} has been forfeited ({formatINR(Number(emdRecord.forfeited_amount ?? emdRecord.amount ?? 0))}).
              </p>
            ) : (
              <>
                <p className="mt-1 text-sm text-muted-foreground">
                  {participation.emd === "refunded"
                    ? `Your EMD of ${formatINR(Number(emdRecord.refunded_amount ?? emdRecord.amount ?? 0))} has been released.`
                    : `Your EMD of ${formatINR(Number(emdRecord.amount ?? 0))} status is currently: ${participation.emd.replaceAll("_", " ")}.`}
                </p>
                <ol className="mt-4 space-y-3">
                  {(["confirmed", "refund_initiated", "refunded"] as const).map((s, i) => {
                    const normalized = participation.emd === "locked" ? "confirmed" : participation.emd;
                    const states = ["confirmed", "refund_initiated", "refunded"];
                    const at = states.indexOf(normalized);
                    const done = at >= i;
                    return (
                      <li key={s} className="flex items-center gap-3 text-sm">
                        <span
                          className={`grid h-6 w-6 place-items-center rounded-full text-xs font-bold ${
                            done
                              ? "bg-emerald-600 text-white"
                              : "border border-border text-muted-foreground"
                          }`}
                        >
                          {i + 1}
                        </span>
                        <span className={done ? "font-semibold text-foreground" : "text-muted-foreground"}>
                          {s === "confirmed" ? "EMD Held" : EMD_LABEL[s]}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
          </section>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

function Money({
  label,
  value,
  strong,
}: {
  label: string;
  value: number;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between border-b border-border px-4 py-2.5 last:border-0 ${
        strong ? "bg-muted font-bold" : ""
      }`}
    >
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-display text-foreground">
        {value < 0 ? "− " + formatINR(Math.abs(value)) : formatINR(value)}
      </dd>
    </div>
  );
}
