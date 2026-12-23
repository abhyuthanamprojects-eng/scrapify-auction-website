import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useState } from "react";
import {
  Check,
  X,
  Pause,
  Clock,
  Gavel,
  Scale,
  QrCode,
  FileText,
  AlertTriangle,
  Send,
  Users,
  ShieldCheck,
  Download,
  Building2,
  Calendar,
} from "lucide-react";
import {
  FORMAT_LABEL,
  approvalTriggers,
  publishChecklist,
  settlement,
  cr,
  inr,
  timeLeft,
  fmtDate,
  type AuctionEvent,
} from "@/lib/enterprise";
import { loadEvent } from "@/lib/enterprise-api";
import { api } from "@/lib/api-client";
import { Card, PageHead, StateBadge, Table, Pill, Kpi } from "@/components/console/shell";
import { toast } from "sonner";
import { useTick } from "@/hooks/use-tick";

const TABS = [
  "overview",
  "lots",
  "participants",
  "rfx",
  "clarifications",
  "inspection",
  "monitor",
  "evaluation",
  "award",
  "audit",
] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/console/events/$id")({
  loader: async ({ params }) => {
    const [event, meResponse] = await Promise.all([loadEvent(params.id), api.me()]);
    if (!event) throw notFound();
    const user = meResponse?.user ?? meResponse?.data?.user ?? meResponse?.data;
    const currentUserId = user?.database_id ?? user?.id;
    if (event.sellerWorkspaceAccess === false ||
        (event.sellerWorkspaceAccess == null && event.ownerUserId != null && String(event.ownerUserId) !== String(currentUserId))) {
      throw notFound();
    }
    return { event };
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return { meta: [{ title: "Event unavailable" }, { name: "robots", content: "noindex" }] };
    }
    const e = loaderData.event;
    const desc = `${e.direction === "forward" ? "Forward" : "Reverse"} ${FORMAT_LABEL[e.format]} for ${e.category}. Baseline ${cr(e.baseline)}, ${e.participants.length} participants.`;
    return {
      meta: [
        { title: `${e.id} · ${e.title} | Scrapify Auctions Event Workspace` },
        { name: "description", content: desc },
        { property: "og:title", content: `${e.id} — ${e.title}` },
        { property: "og:description", content: desc },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
    };
  },
  component: EventWorkspace,
});

function EventWorkspace() {
  const { event } = Route.useLoaderData();
  const [tab, setTab] = useState<Tab>(event.state === "live" ? "monitor" : "overview");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [pauseOpen, setPauseOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeReason, setCloseReason] = useState("");
  const [pauseReason, setPauseReason] = useState("");
  const [pauseMessage, setPauseMessage] = useState("");
  const [resumeAt, setResumeAt] = useState("");
  const [timingDialog, setTimingDialog] = useState<"confirm" | "change" | null>(null);
  const [timingMinutes, setTimingMinutes] = useState(event.autoExtendMins || 3);

  async function managePause(resume = false) {
    setSubmitting(true);
    try {
      if (resume) await api.resumeAuction(event.id);
      else await api.pauseAuction(event.id, { reason: pauseReason.trim(), message: pauseMessage.trim(),
        ...(resumeAt ? { resume_at: new Date(resumeAt).toISOString() } : {}) });
      window.location.reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update auction timing.");
      setSubmitting(false);
    }
  }

  async function closeAuction() {
    if (!closeReason.trim() || submitting) return;
    setSubmitting(true);
    try {
      await api.sellerCloseAuction(event.id, closeReason.trim());
      toast.success("Auction closed.");
      window.location.reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to close auction.");
      setSubmitting(false);
    }
  }

  async function resumeSubmission() {
    setSubmitting(true);
    setSubmitError("");
    try {
      if (!event.timingLocked) await api.updateAuctionConfiguration(event.id, { bid_extension_minutes: timingMinutes });
      await api.submitAuction(event.id);
      window.location.assign("/console/events");
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Unable to submit this draft.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <PageHead
        title={event.title}
        subtitle={`${event.id} · ${event.category} · ${event.direction === "forward" ? "Forward (Selling)" : "Reverse (Procuring)"} · ${FORMAT_LABEL[event.format]} · Owner ${event.owner} (${event.businessUnit})`}
        actions={
          <>
            <StateBadge state={event.state} />
            <Link
              to="/console/events"
              className="rounded-full border border-border px-4 py-2 text-sm font-semibold hover:bg-muted"
            >
              Back to events
            </Link>
          </>
        }
      />
      {["live", "extended", "paused"].includes(event.state) && (
        <div className="mb-4 rounded-xl border border-border p-4">
          {event.state === "paused" && <p role="status" className="mb-2">{event.pauseMessage || "Auction paused"}{event.resumeAt ? ` · Resumes ${new Date(event.resumeAt).toLocaleString()}` : ""}</p>}
          <div className="flex flex-wrap gap-3">
            {event.state !== "extended" && (
              <button disabled={submitting} className="rounded-full border px-4 py-2 text-sm font-semibold" onClick={() => event.state === "paused" ? void managePause(true) : setPauseOpen(true)}>
                {event.state === "paused" ? "Resume auction" : "Pause auction"}
              </button>
            )}
            <button disabled={submitting} className="rounded-full bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800" onClick={() => { setCloseReason(""); setCloseOpen(true); }}>
              Close auction
            </button>
          </div>
        </div>
      )}
      {closeOpen && <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
        <form role="dialog" aria-modal="true" aria-labelledby="close-title" className="w-full max-w-md space-y-3 rounded-2xl bg-background p-6 shadow-xl" onSubmit={(e) => { e.preventDefault(); void closeAuction(); }}>
          <h2 id="close-title" className="text-xl font-bold">Close auction?</h2>
          <p className="text-sm text-muted-foreground">Bidding will end immediately. The result and settlement process will begin. This cannot be undone.</p>
          <label className="block text-sm">Reason for audit
            <textarea required maxLength={500} value={closeReason} onChange={e => setCloseReason(e.target.value)} className="mt-1 w-full rounded-lg border bg-background p-2" />
          </label>
          <div className="flex justify-end gap-3">
            <button type="button" disabled={submitting} onClick={() => setCloseOpen(false)}>Cancel</button>
            <button disabled={submitting || !closeReason.trim()} className="rounded-full bg-red-700 px-4 py-2 font-semibold text-white disabled:opacity-50">Confirm close</button>
          </div>
        </form>
      </div>}
      {pauseOpen && <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
        <form role="dialog" aria-modal="true" aria-labelledby="pause-title" className="w-full max-w-md space-y-3 rounded-2xl bg-background p-6 shadow-xl" onSubmit={(e) => { e.preventDefault(); void managePause(); }}>
          <h2 id="pause-title" className="text-xl font-bold">Pause auction</h2>
          <label className="block text-sm">Reason for audit<input required maxLength={500} value={pauseReason} onChange={e => setPauseReason(e.target.value)} className="mt-1 w-full rounded-lg border bg-background p-2" /></label>
          <label className="block text-sm">Message to bidders<textarea required maxLength={1000} value={pauseMessage} onChange={e => setPauseMessage(e.target.value)} className="mt-1 w-full rounded-lg border bg-background p-2" /></label>
          <label className="block text-sm">Resume at (optional, local time)<input type="datetime-local" value={resumeAt} onChange={e => setResumeAt(e.target.value)} className="mt-1 w-full rounded-lg border bg-background p-2" /></label>
          <div className="flex justify-end gap-3"><button type="button" onClick={() => setPauseOpen(false)}>Cancel</button><button disabled={submitting || !pauseReason.trim() || !pauseMessage.trim()} className="rounded-full bg-primary px-4 py-2 text-primary-foreground">Confirm pause</button></div>
        </form>
      </div>}
      {event.state === "draft" && (
        <div className="mb-4 rounded-xl border p-4">
          <p className="mb-2 text-sm">This event is saved as a draft. Submit it for approval when you're ready.</p>
          {submitError && <p role="alert" className="mb-2 text-sm text-destructive">{submitError}</p>}
          <button disabled={submitting} onClick={() => setTimingDialog("confirm")} className="rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground">
            {submitting ? "Submitting…" : "Submit for Approval"}
          </button>
          <Link to="/business-verification" className="ml-4 text-sm underline">Business verification</Link>
        </div>
      )}
      {timingDialog && <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
        <div role="dialog" aria-modal="true" aria-labelledby="timing-title" className="w-full max-w-md space-y-4 rounded-2xl bg-background p-6 shadow-xl">
          <h2 id="timing-title" className="text-xl font-bold">{timingDialog === "confirm" ? "Confirm auction timing" : "Change bid extension"}</h2>
          {timingDialog === "confirm" ? <>
            <p>Each accepted bid adds {timingMinutes} minutes, up to the maximum duration. This setting is final after submission.</p>
            <div className="flex justify-end gap-3">{event.timingLocked ? <button onClick={() => setTimingDialog(null)}>Cancel</button> : <button onClick={() => setTimingDialog("change")}>Change</button>}<button disabled={submitting} onClick={() => { setTimingDialog(null); void resumeSubmission(); }}>OK</button></div>
          </> : <>
            <label>Time added after each bid <select value={timingMinutes} onChange={e => setTimingMinutes(Number(e.target.value))} className="rounded-lg border bg-background p-2">{[3, 5, 10].map(m => <option key={m} value={m}>{m} minutes</option>)}</select></label>
            <button onClick={() => setTimingDialog("confirm")}>Continue</button>
          </>}
        </div>
      </div>}

      {/* Tabs Bar */}
      <div className="mb-4 flex flex-wrap gap-1.5 border-b border-border pb-3">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider capitalize transition-colors ${
              tab === t ? "bg-[color:var(--navy)] text-white shadow-sm" : "text-muted-foreground hover:bg-muted"
            }`}
          >
            {t.replace("rfx", "RFx Builder")}
          </button>
        ))}
      </div>

      {tab === "overview" && <Overview event={event} />}
      {tab === "lots" && <Lots event={event} />}
      {tab === "participants" && <Participants event={event} />}
      {tab === "rfx" && <RFxBuilder event={event} />}
      {tab === "clarifications" && <Clarifications event={event} />}
      {tab === "inspection" && <Inspection event={event} />}
      {tab === "monitor" && <Monitor event={event} />}
      {tab === "evaluation" && <Evaluation event={event} />}
      {tab === "award" && <Award event={event} />}
      {tab === "audit" && <Audit event={event} />}
    </>
  );
}

function Overview({ event }: { event: AuctionEvent }) {
  const isReverse = event.direction === "reverse";
  const checks = publishChecklist(event);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label={isReverse ? "Current L1 Best Offer" : "Current Highest H1 Bid"}
          value={event.bids.length ? inr(event.value) : "No bids"}
          delta={bidVariance(event)}
          hint={event.bids.length ? "Current accepted bid" : "Starting price shown below"}
        />
        <Kpi label={isReverse ? "Target / Budget Ceiling" : "Reserve Baseline"} value={inr(event.baseline)} hint={`Starting price ${inr(event.startingPrice ?? event.baseline)}`} />
        <Kpi label="Active Bidders" value={`${event.participants.filter((p) => p.accepted).length} of ${event.participants.length}`} hint="EMD qualified" />
        <Kpi label="Closes In" value={timeLeft(event.endAt)} hint="Scheduled end" />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Executive Commercial Summary" desc="Core contractual parameters and event governance">
            <div className="grid gap-4 sm:grid-cols-2 text-sm">
              <div>
                <span className="text-xs text-muted-foreground">Event Direction & Format</span>
                <p className="font-bold text-foreground capitalize">{event.direction} • {FORMAT_LABEL[event.format]}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Security Deposit / EMD</span>
                <p className="font-bold text-foreground">{event.emdRequired ? inr(event.emdAmount) : "Exempted"}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Minimum Bid Step (Tick Size)</span>
                <p className="font-bold text-foreground">{inr(event.incrementValue)}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Bid extension</span>
                <p className="font-bold text-foreground">{event.autoExtendMins ? `${event.autoExtendMins} minutes after each accepted bid` : "See auction terms"}</p>
              </div>
            </div>
          </Card>

          <Card title="Contract Terms & Integrity Undertakings" desc="Standard legal clauses applicable to all participants">
            <ul className="space-y-2 text-xs text-muted-foreground">
              {event.terms.map((t, i) => (
                <li key={i} className="flex items-start gap-2 bg-muted/40 p-2.5 rounded-lg text-foreground">
                  <Check className="h-4 w-4 text-[color:var(--success)] shrink-0 mt-0.5" />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div>
          <Card title="Publish Governance Checklist" desc="Mandatory pre-bid validation checks">
            <div className="space-y-2.5">
              {checks.map((c: any, i: number) => (
                <div key={i} className="flex items-center justify-between text-xs p-2 rounded-lg bg-muted/30">
                  <span className="text-foreground font-medium">{c.label}</span>
                  {c.ok ? (
                    <span className="inline-flex items-center gap-1 text-[color:var(--success)] font-bold">
                      <Check className="h-3.5 w-3.5" /> Pass
                    </span>
                  ) : (
                    <span className="text-destructive font-bold">Pending</span>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Lots({ event }: { event: AuctionEvent }) {
  return (
    <Card title={`Line Items & BOQ (${event.lots.length} Lots)`} desc="Specifications, quantities, and category attributes">
      <Table head={["Lot #", "Description & Specifications", "Quantity", "Start / Ceiling", "Attributes"]}>
        {event.lots.map((l) => (
          <tr key={l.no}>
            <td className="py-3 font-mono font-bold">#{l.no}</td>
            <td className="py-3 max-w-sm">
              <div className="font-semibold text-foreground">{l.description}</div>
            </td>
            <td className="py-3 font-bold">{l.quantity} {l.unit}</td>
            <td className="py-3 font-mono font-bold text-foreground">{inr(l.startPrice)}</td>
            <td className="py-3">
              <div className="flex flex-wrap gap-1">
                {Object.entries(l.attributes ?? {}).map(([k, v]) => (
                  <span key={k} className="rounded bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    {k}: <strong className="text-foreground">{String(v)}</strong>
                  </span>
                ))}
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

function Participants({ event }: { event: AuctionEvent }) {
  return (
    <Card title={`Invited Participants (${event.participants.length})`} desc="KYB verification, EMD status and technical compliance score">
      <Table head={["Vendor Name", "Location", "Tech Score", "EMD Status", "Terms Acceptance", "Risk Tier", "Status"]}>
        {event.participants.map((p) => (
          <tr key={p.id}>
            <td className="py-3">
              <div className="font-bold text-foreground">{p.name}</div>
              <div className="text-[11px] font-mono text-muted-foreground">{p.id}</div>
            </td>
            <td className="py-3 text-xs">{p.city}</td>
            <td className="py-3 font-bold text-[color:var(--navy)]">{p.score} / 100</td>
            <td className="py-3">
              <Pill tone={p.emd === "confirmed" ? "good" : p.emd === "pending" ? "warn" : "bad"}>
                {p.emd.toUpperCase()}
              </Pill>
            </td>
            <td className="py-3">
              {p.termsAccepted ? (
                <span className="text-xs text-[color:var(--success)] font-semibold flex items-center gap-1">
                  <Check className="h-3.5 w-3.5" /> Accepted v2.1
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">Pending</span>
              )}
            </td>
            <td className="py-3">
              <Pill tone={p.risk === "low" ? "good" : p.risk === "medium" ? "warn" : "bad"}>
                {p.risk.toUpperCase()}
              </Pill>
            </td>
            <td className="py-3">
              <span className="text-xs font-semibold text-foreground capitalize">{p.qualification}</span>
            </td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

function RFxBuilder({ event }: { event: AuctionEvent }) {
  const questions = event.rfxQuestions ?? [
    { id: "Q1", section: "Statutory & Tax", title: "Active GSTIN and zero-litigation certificate attached?", type: "boolean", mandatory: true, weight: 30 },
    { id: "Q2", section: "Technical Capabilities", title: "Certified technicians & lifting equipment count", type: "number", mandatory: true, weight: 40 },
    { id: "Q3", section: "Safety & ISO", title: "ISO 9001 / ISO 14001 certificates", type: "file", mandatory: true, weight: 30 },
  ];

  return (
    <div className="space-y-6">
      <Card title="Technical RFx Questionnaire & Weighting" desc="Technical pre-qualification questions scored by evaluation committee">
        <div className="space-y-3">
          {questions.map((q: any) => (
            <div key={q.id} className="flex items-center justify-between rounded-xl border border-border p-4 bg-muted/20">
              <div>
                <span className="rounded bg-[color:var(--navy)]/10 px-2 py-0.5 text-[10px] font-bold text-[color:var(--navy)] mr-2">
                  {q.section}
                </span>
                <span className="font-semibold text-foreground text-sm">{q.title}</span>
                <div className="mt-1 text-xs text-muted-foreground">
                  Type: <strong className="capitalize">{q.type}</strong> • {q.mandatory ? "Mandatory" : "Optional"}
                </div>
              </div>
              <div className="text-right">
                <span className="font-mono text-sm font-bold text-[color:var(--navy)]">{q.weight}% Weight</span>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {event.rfxResponses && (
        <Card title="Committee Technical Scoring Matrix" desc="Evaluator responses and qualification outcomes">
          <Table head={["Participant", "Technical Score", "Outcome", "Evaluator Note"]}>
            {event.rfxResponses.map((res: any) => (
              <tr key={res.participantId}>
                <td className="py-3 font-bold text-foreground">{res.participantName}</td>
                <td className="py-3 font-mono font-bold text-base text-[color:var(--navy)]">{res.totalScore} / 100</td>
                <td className="py-3">
                  <Pill tone={res.status === "shortlisted" ? "good" : "bad"}>
                    {res.status.toUpperCase()}
                  </Pill>
                </td>
                <td className="py-3 text-xs text-muted-foreground max-w-xs">{res.evaluatorNote}</td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </div>
  );
}

function Clarifications({ event }: { event: AuctionEvent }) {
  const [newQuestion, setNewQuestion] = useState("");
  const clarifications = event.clarifications ?? [];

  return (
    <div className="space-y-6">
      <Card title="Pre-Bid Clarifications & Official Addenda" desc="All price-impacting clarifications are published as public addenda">
        <div className="space-y-4">
          {clarifications.map((c: any) => (
            <div key={c.id} className="rounded-xl border border-border p-4 bg-muted/20">
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-bold text-[color:var(--navy)]">{c.category} • Asked by {c.askedBy}</span>
                <Pill tone={c.status === "published_addendum" ? "good" : "warn"}>
                  {c.status.replace("_", " ").toUpperCase()}
                </Pill>
              </div>
              <p className="font-semibold text-foreground text-sm">{c.question}</p>
              {c.answer && (
                <div className="mt-2.5 rounded-lg bg-card p-3 border border-border text-xs">
                  <span className="font-bold text-[color:var(--success)]">Official Response ({c.answeredBy}):</span>
                  <p className="mt-1 text-muted-foreground">{c.answer}</p>
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function Inspection({ event }: { event: AuctionEvent }) {
  const slots = event.inspectionSlots ?? [];

  return (
    <div className="space-y-6">
      <Card title="Physical Site Inspection Schedule & Visitor Pass Logs" desc="Plant yard visit windows and security gate passes">
        {slots.length > 0 ? (
          <div className="space-y-4">
            {slots.map((s: any) => (
              <div key={s.id} className="rounded-xl border border-border p-4 bg-card">
                <div className="flex items-center justify-between pb-2 border-b border-border">
                  <div>
                    <span className="font-display font-bold text-foreground">{s.facility}</span>
                    <p className="text-xs text-muted-foreground">{s.date} • {s.slot}</p>
                  </div>
                  <span className="rounded bg-muted px-2.5 py-1 text-xs font-bold">
                    {s.bookedCount} / {s.capacity} Slots Booked
                  </span>
                </div>

                <div className="mt-3 space-y-2">
                  {s.visitors.map((v: any, idx: number) => (
                    <div key={idx} className="flex items-center justify-between text-xs bg-muted/40 p-2.5 rounded-lg">
                      <div>
                        <strong className="text-foreground">{v.participant}</strong> — Visitor: {v.visitorName} (Vehicle: {v.vehicleNo})
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] bg-background px-2 py-0.5 rounded border">{v.gatePassId}</span>
                        <Pill tone="good">CHECKED IN</Pill>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No physical inspection slots requested for this lot.</p>
        )}
      </Card>
    </div>
  );
}

function bidVariance(event: AuctionEvent) {
  if (!event.bids.length || !Number.isFinite(event.baseline) || event.baseline <= 0) return undefined;
  const best = (event.direction === "reverse" ? Math.min : Math.max)(...event.bids.map(b => b.amount));
  const percent = (best - event.baseline) / event.baseline * 100;
  return `${percent > 0 ? "+" : ""}${percent.toFixed(2)}% vs ${event.direction === "reverse" ? "target" : "reserve"}`;
}

function Monitor({ event }: { event: AuctionEvent }) {
  useTick(1000);
  const isReverse = event.direction === "reverse";

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label={isReverse ? "Current L1 Price" : "Current Highest H1 Bid"}
          value={event.bids.length ? inr(event.value) : "No bids"}
          delta={bidVariance(event)}
          hint="Accepted bids"
        />
        <Kpi label="Total Bids Logged" value={String(event.bids.length)} />
        <Kpi label="Registered Participants" value={String(event.participants.length)} />
        <Kpi label="Time Left" value={timeLeft(event.endAt)} hint="Scheduled end" />
      </div>

      {isReverse && event.landedCost && (
        <Card title="Reverse Landed Cost Breakdown (L1 Bidder)" desc="Evaluated landed total including logistics, handling and taxes">
          <div className="grid gap-3 sm:grid-cols-4 text-xs">
            <div className="bg-muted/40 p-3 rounded-lg">
              <span className="text-muted-foreground">Base Unit Price</span>
              <p className="font-bold text-sm text-foreground">{inr(event.landedCost.basePrice)}</p>
            </div>
            <div className="bg-muted/40 p-3 rounded-lg">
              <span className="text-muted-foreground">Freight & Fleet Lane</span>
              <p className="font-bold text-sm text-foreground">₹{event.landedCost.freightPerUnit} / unit</p>
            </div>
            <div className="bg-muted/40 p-3 rounded-lg">
              <span className="text-muted-foreground">Applicable GST (18%)</span>
              <p className="font-bold text-sm text-foreground">{inr(Math.round(event.landedCost.basePrice * 0.18))}</p>
            </div>
            <div className="bg-[color:var(--navy)]/10 p-3 rounded-lg border border-[color:var(--navy)]/20">
              <span className="text-[color:var(--navy)] font-semibold">Total Landed Cost</span>
              <p className="font-bold text-base text-[color:var(--navy)]">{inr(event.landedCost.totalLandedCost)}</p>
            </div>
          </div>
        </Card>
      )}

      <Card title="Live Stream Bidding Activity Log" desc="Masked audit trail of real-time incoming bids">
        <Table head={["Rank", "Masked Participant Alias", "Bid Value (INR)", "Timestamp", "Delta vs Baseline"]}>
          {event.bids.map((b) => (
            <tr key={b.at} className="hover:bg-muted/20">
              <td className="py-3 font-bold font-mono">
                <span className={`inline-block px-2 py-0.5 rounded text-xs ${b.rank === 1 ? "bg-[color:var(--success)] text-white" : "bg-muted"}`}>
                  #{b.rank}
                </span>
              </td>
              <td className="py-3 font-semibold">{b.alias}</td>
              <td className="py-3 font-mono font-bold text-base text-foreground">{inr(b.amount)}</td>
              <td className="py-3 text-xs text-muted-foreground">{fmtDate(b.at)}</td>
              <td className="py-3 text-xs font-semibold text-[color:var(--success)]">
                {isReverse ? `-${inr(event.baseline - b.amount)} below budget` : `+${inr(b.amount - event.baseline)} above reserve`}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

function Evaluation({ event }: { event: AuctionEvent }) {
  return (
    <div className="space-y-6">
      <Card title="Post-Auction Decision Pack" desc="Commercial evaluation ready for multi-tier executive approval">
        <div className="grid gap-4 sm:grid-cols-3 rounded-xl bg-muted/40 p-4 mb-4">
          <div>
            <span className="text-xs text-muted-foreground">Winning Bidder</span>
            <p className="font-bold text-base text-foreground">{event.participants[0]?.name ?? "Not available"}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Winning Award Value</span>
            <p className="font-bold text-base text-[color:var(--navy)]">{inr(event.value)}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Commercial Benefit</span>
            <p className="font-bold text-base text-[color:var(--success)]">
              Backend settlement calculation
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-border p-4 bg-card">
          <h4 className="font-display text-sm font-bold mb-2">Committee Recommendations:</h4>
          <p className="text-xs text-muted-foreground leading-relaxed">
            The server returned {event.participants.length} verified participants and {event.bids.length} bids for this event.
            Qualification and award recommendations are shown only when returned by the authoritative workflow.
          </p>
        </div>
      </Card>
    </div>
  );
}

function Award({ event }: { event: AuctionEvent }) {
  const s = settlement(event);

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Award Contract & Settlement Ledger" desc="Commercial breakdown including GST, TCS and EMD credit">
          <div className="space-y-3 text-sm">
            <div className="flex justify-between py-1.5 border-b border-border">
              <span className="text-muted-foreground">Winning Contract Value (H1/L1)</span>
              <span className="font-mono font-bold">{inr(s.winningAmount)}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-border">
              <span className="text-muted-foreground">GST (18%)</span>
              <span className="font-mono font-bold">{inr(s.gst)}</span>
            </div>
            {s.tcs > 0 && (
              <div className="flex justify-between py-1.5 border-b border-border">
                <span className="text-muted-foreground">TCS (1%)</span>
                <span className="font-mono font-bold">{inr(s.tcs)}</span>
              </div>
            )}
            <div className="flex justify-between py-1.5 border-b border-border font-bold">
              <span>Gross Contract Total</span>
              <span className="font-mono text-base text-[color:var(--navy)]">{inr(s.grandTotal)}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-border text-[color:var(--success)]">
              <span>Less: EMD Adjusted</span>
              <span className="font-mono font-bold">- {inr(s.emdAdjusted)}</span>
            </div>
            <div className="flex justify-between py-2 text-base font-bold bg-muted/40 p-3 rounded-lg">
              <span>Net Balance Payable</span>
              <span className="font-mono text-[color:var(--auction)]">{inr(s.balancePayable)}</span>
            </div>
          </div>
        </Card>

      </div>
    </div>
  );
}

function Audit({ event }: { event: AuctionEvent }) {
  return (
    <Card title="Immutable Audit Trail" desc="SOC2 compliant chronological ledger of all platform actions">
      <div className="space-y-3">
        {event.audit.map((a, i) => (
          <div key={i} className="flex items-center justify-between text-xs p-3 rounded-lg bg-muted/30 border border-border">
            <div className="flex items-center gap-3">
              <div className="h-2 w-2 rounded-full bg-[color:var(--success)]" />
              <div>
                <span className="font-bold text-foreground">{a.action}</span>
                <span className="text-muted-foreground ml-2">by {a.actor}</span>
              </div>
            </div>
            <span className="font-mono text-muted-foreground">{fmtDate(a.at)}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
