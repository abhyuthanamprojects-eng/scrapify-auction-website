import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";

export function RfqDocumentCard({ code, status, registered, registrationOpen }: {
  code: string; status: string | null; registered: boolean; registrationOpen: boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [current, setCurrent] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  useEffect(() => {
    setCurrent(null);
    if (!status) { setReason(null); return; }
    let active = true;
    void api.getRfqSubmissions(code).then(result => {
      if (active) setReason(result.data[0]?.review_reason ?? null);
    }).catch(() => {});
    return () => { active = false; };
  }, [code, status]);
  const effective = current ?? status;
  const pending = !!effective && !["rejected", "resubmission_required"].includes(effective);
  async function template() {
    setError("");
    try {
      const blob = await api.downloadRfqTemplate(code);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `rfq-template-${code}.txt`; link.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(e instanceof Error ? e.message : "Template download failed."); }
  }
  async function submit() {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf") || file.size > 10 * 1024 * 1024) {
      setError("Select a PDF of up to 10 MB."); return;
    }
    setBusy(true); setError("");
    try {
      await api.submitRfqDocument(code, file);
      const result = await api.getRfqSubmissions(code);
      setCurrent(result.data[0]?.status ?? "review_required"); setFile(null);
    } catch (e) { setError(e instanceof Error ? e.message : "RFQ submission failed."); }
    finally { setBusy(false); }
  }
  return <section className="card-soft mt-6 space-y-3 p-6" aria-label="Auction RFQ">
    <h2 className="font-display text-lg font-bold">RFQ qualification</h2>
    <p className="text-sm text-muted-foreground">Download the template, complete the quotation and upload it as a PDF. Admin approval is required before bidding.</p>
    <p className="text-sm font-semibold" role="status">Status · {effective?.replaceAll("_", " ") ?? "Not submitted"}</p>
    {reason && <p className="text-sm">Review reason · {reason}</p>}
    {registered && registrationOpen && !pending && <>
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => void template()}>Download template</button>
      <label className="block text-sm">Quotation PDF
        <input className="mt-2 block" type="file" accept="application/pdf,.pdf" onChange={e => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <button type="button" disabled={!file || busy} className="rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50" onClick={() => void submit()}>
        {busy ? "Submitting…" : "Submit RFQ"}
      </button>
    </>}
    {!registered && <p className="text-sm text-muted-foreground">Complete auction registration and accept the terms first.</p>}
    {registered && !registrationOpen && !effective && <p className="text-sm">RFQ submission has closed.</p>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
  </section>;
}
