// Scrapify Auctions Web Unified API Client
// Interfaces directly with Laravel REST API (/api/v1). Production data must
// never silently fall back to demo records when the API is unavailable.

const runtimeApiUrl =
  typeof window !== "undefined"
    ? (window as Window & { ENV_API_URL?: string }).ENV_API_URL
    : typeof process !== "undefined"
      ? process.env?.VITE_API_URL || process.env?.VITE_API_BASE_URL
      : undefined;
const API_BASE_URL = (
  runtimeApiUrl ||
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  "https://api.scrapifyauctions.com/api/v1"
).replace(/\/$/, "");

export interface ApiResponse<T> {
  success: boolean;
  message?: string;
  data: T;
  meta?: {
    current_page?: number;
    last_page?: number;
    total?: number;
  };
  error?: {
    code: string;
    details?: any;
  };
}

export function getAnonymousKey(): string {
  if (typeof window === "undefined") return "";
  const storageKey = "scrapify.anonymous-key";
  const existing = window.localStorage.getItem(storageKey);
  if (existing) return existing;
  const value = window.crypto.randomUUID();
  window.localStorage.setItem(storageKey, value);
  return value;
}

class ScrapifyApiClient {
  private token: string | null = null;
  private otpRequests = new Map<string, Promise<any>>();
  private pincodeRequests = new Map<string, Promise<any>>();
  private ifscRequests = new Map<string, Promise<any>>();
  private meRequest: Promise<any> | null = null;
  private meCache: { token: string; expiresAt: number; value: any } | null = null;

  constructor() {
    if (typeof window !== "undefined") {
      this.token = localStorage.getItem("scrapify_token");
    }
  }

  setToken(token: string | null) {
    if (token !== this.token) {
      this.meRequest = null;
      this.meCache = null;
    }
    this.token = token;
    if (typeof window !== "undefined") {
      if (token) {
        localStorage.setItem("scrapify_token", token);
      } else {
        localStorage.removeItem("scrapify_token");
      }
    }
  }

  getToken(): string | null {
    return this.token;
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const url = `${API_BASE_URL}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
    const requestId = globalThis.crypto?.randomUUID?.() ?? `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Request-ID": requestId,
      ...((options.headers as Record<string, string>) || {}),
    };

    // A JSON Content-Type is not CORS-safelisted. Only send it when there is a
    // body, so ordinary GET/DELETE requests do not create avoidable preflights.
    if (options.body !== undefined && options.body !== null && !(options.body instanceof FormData)) {
      headers["Content-Type"] ??= "application/json";
    }

    if (this.token) {
      headers["Authorization"] = `Bearer ${this.token}`;
    }

    const method = (options.method || "GET").toUpperCase();
    const retrySafe = method === "GET" || method === "HEAD";
    for (let attempt = 0; ; attempt += 1) {
      try {
        const res = await fetch(url, {
          ...options,
          headers,
        });

        const responseText = await res.text();
        let json: any = {};
        if (responseText.trim()) {
          try {
            json = JSON.parse(responseText);
          } catch {
            json = { message: responseText };
          }
        }
        if (!res.ok) {
          this.handleUnauthorized(res.status);
          const error = new Error(
            json.message || json.error?.message || `API Error: ${res.status}`,
          ) as Error & {
            status?: number;
            code?: string;
            retryAfter?: number;
            requestId?: string;
          };
          error.status = res.status;
          error.code = json.error?.code ?? json.code;
          error.requestId = json.error?.request_id ?? res.headers.get("X-Request-ID") ?? requestId;
          const retryAfter = Number(res.headers.get("Retry-After"));
          if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfter = retryAfter;
          if (
            retrySafe &&
            (res.status === 408 || res.status === 425 || res.status === 429 || res.status >= 500) &&
            attempt < 2
          ) {
            const serverRetryAfter = Number(res.headers.get("Retry-After"));
            const serverDelay =
              Number.isFinite(serverRetryAfter) && serverRetryAfter > 0
                ? Math.min(serverRetryAfter * 1000, 10000)
                : 0;
            const exponentialDelay = 250 * 2 ** attempt;
            await new Promise((resolve) =>
              setTimeout(resolve, Math.max(serverDelay, exponentialDelay)),
            );
            continue;
          }
          throw error;
        }
        return json;
      } catch (err) {
        if ((err as Error & { status?: number }).status === 401) {
          throw err;
        }
        console.warn(`[ScrapifyApiClient] Network request failed for ${endpoint}:`, err);
        throw err;
      }
    }
  }

  /* ---------------- Auth ---------------- */
  async requestPasswordReset(email: string) {
    return this.request<{ message: string }>("/auth/forgot-password", {
      method: "POST", body: JSON.stringify({ email }),
    });
  }

  async resetPassword(email: string, token: string, password: string, password_confirmation: string) {
    return this.request<{ message: string }>("/auth/reset-password", {
      method: "POST", body: JSON.stringify({ email, token, password, password_confirmation }),
    });
  }

  async login(identifier: string, password: string, loginContext?: "buyer" | "seller") {
    const res = await this.request<any>("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        identifier,
        password,
        ...(loginContext ? { login_context: loginContext } : {}),
      }),
    });
    if (res.token) {
      this.setToken(res.token);
    }
    return res;
  }

  async register(data: any) {
    const res = await this.request<any>("/auth/register", {
      method: "POST",
      body: JSON.stringify(data),
    });
    if (res.token) {
      this.setToken(res.token);
    }
    return res;
  }

  async requestOtp(identifier: string, purpose = "register") {
    const key = `${purpose}:${identifier.trim().toLowerCase()}`;
    const existing = this.otpRequests.get(key);
    if (existing) return existing;

    const request = this.request<any>("/auth/request-otp", {
      method: "POST",
      body: JSON.stringify({ identifier, purpose }),
    });
    this.otpRequests.set(key, request);
    void request.then(
      () => {
        if (this.otpRequests.get(key) === request) this.otpRequests.delete(key);
      },
      () => {
        if (this.otpRequests.get(key) === request) this.otpRequests.delete(key);
      },
    );
    return request;
  }

  async verifyOtp(identifier: string, code: string, purpose = "login") {
    const response = await this.request<any>("/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify({ identifier, code, purpose }),
    });
    if (response.token) this.setToken(response.token);
    return response;
  }

  async resendOtp(identifier: string, purpose = "register") {
    return this.request<any>("/auth/resend-otp", {
      method: "POST",
      body: JSON.stringify({ identifier, purpose }),
    });
  }

  async me() {
    if (!this.token) return this.request<any>("/auth/me");
    const now = Date.now();
    if (this.meCache && this.meCache.token === this.token && this.meCache.expiresAt > now) {
      return this.meCache.value;
    }
    if (this.meRequest) return this.meRequest;
    const tokenAtStart = this.token;
    this.meRequest = this.request<any>("/auth/me")
      .then((value) => {
        if (this.token === tokenAtStart) {
          this.meCache = { token: tokenAtStart, expiresAt: Date.now() + 5000, value };
        }
        return value;
      })
      .finally(() => {
        this.meRequest = null;
      });
    return this.meRequest;
  }

  async googleSignIn(idToken: string, phone?: string, role?: string) {
    const res = await this.request<any>("/auth/google", {
      method: "POST",
      body: JSON.stringify({ id_token: idToken, phone, role }),
    });
    if (res.token) {
      this.setToken(res.token);
    }
    return res;
  }

  async logout() {
    try {
      await this.request("/auth/logout", { method: "POST" });
    } finally {
      this.setToken(null);
    }
  }

  async deletionCheck() {
    return this.request<any>("/profile/deletion-check");
  }

  async deleteAccount() {
    return this.request<any>("/profile", {
      method: "DELETE",
      body: JSON.stringify({ confirmation: "DELETE" }),
    });
  }

  /* ---------------- Vendor Documents & OCR ---------------- */
  async uploadVendorDocument(vendorCode: string, docKey: string, kind: string, file: File) {
    const formData = new FormData();
    formData.append("doc_key", docKey);
    formData.append("kind", kind);
    formData.append("file", file);

    const url = `${API_BASE_URL}/vendors/${vendorCode}/documents`;
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (this.token) {
      headers["Authorization"] = `Bearer ${this.token}`;
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: formData,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      this.handleUnauthorized(res.status);
      throw new Error(json.message || "Document upload failed");
    }
    return json;
  }

  private handleUnauthorized(status: number) {
    if (status === 401) {
      this.setToken(null);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("scrapify:auth"));
      }
    }
  }

  async getVendorDocuments(vendorCode: string) {
    return this.request<any>(`/vendors/${vendorCode}/documents`);
  }

  async downloadVendorDocument(vendorCode: string, documentId: string | number) {
    const response = await fetch(
      `${API_BASE_URL}/vendors/${vendorCode}/documents/${documentId}/download`,
      {
        headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
      },
    );
    if (!response.ok) throw new Error("Document download failed");
    return response.blob();
  }

  async saveRegistrationStep(data: Record<string, unknown>) {
    return this.request<any>("/vendors/save-step", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async submitVendorKyc(vendorCode: string) {
    return this.request<any>(`/vendors/${vendorCode}/submit-kyc`, {
      method: "POST",
    });
  }

  async resubmitVendorKyc(vendorCode: string) {
    return this.request<any>(`/vendors/${vendorCode}/resubmit-kyc`, {
      method: "POST",
    });
  }

  async getVendorKycStatus(vendorCode: string) {
    return this.request<any>(`/vendors/${vendorCode}/kyc-status`);
  }

  async getBusinessVerification() {
    return this.request<any>("/kyb/status");
  }
  async verifyGstin(gstin: string, business_name?: string) {
    return this.request<any>("/kyb/gstin/verify", {
      method: "POST",
      body: JSON.stringify({ gstin, business_name }),
    });
  }
  async requestGstinManualReview(gstin: string, reason: string) {
    return this.request<any>("/kyb/gstin/manual-review", {
      method: "POST",
      body: JSON.stringify({ gstin, reason }),
    });
  }
  async verifyPan(data: { pan: string; name?: string; date_of_birth?: string }) {
    return this.request<any>("/kyb/pan/verify", { method: "POST", body: JSON.stringify(data) });
  }
  async verifyBank(data: {
    bank_account: string;
    bank_account_confirmation: string;
    ifsc: string;
    name?: string;
    phone?: string;
  }) {
    return this.request<any>("/kyb/bank/verify", { method: "POST", body: JSON.stringify(data) });
  }
  async lookupIfsc(ifsc: string) {
    const key = ifsc.trim().toUpperCase();
    const existing = this.ifscRequests.get(key);
    if (existing) return existing;
    const request = this.request<any>(`/kyb/bank/ifsc/${encodeURIComponent(key)}`);
    this.ifscRequests.set(key, request);
    void request.then(
      () => {
        if (this.ifscRequests.get(key) === request) this.ifscRequests.delete(key);
      },
      () => {
        if (this.ifscRequests.get(key) === request) this.ifscRequests.delete(key);
      },
    );
    return request;
  }
  async requestBusinessReverification() {
    return this.request<any>("/kyb/reverify", { method: "POST" });
  }

  async getIdentityVerificationStatus() {
    return this.request<any>("/identity/digilocker/status");
  }
  async initiateDigiLocker(redirectUri: string) {
    return this.request<any>("/identity/digilocker/initiate", {
      method: "POST",
      body: JSON.stringify({ redirect_uri: redirectUri }),
    });
  }
  async handleDigiLockerCallback(state: string, code?: string, error?: string) {
    return this.request<any>("/identity/digilocker/callback", {
      method: "POST",
      body: JSON.stringify({ state, code, error }),
    });
  }
  async retryDigiLocker(redirectUri: string) {
    return this.request<any>("/identity/digilocker/retry", {
      method: "POST",
      body: JSON.stringify({ redirect_uri: redirectUri }),
    });
  }

  async registerVendor(data: Record<string, unknown>) {
    return this.request<any>("/vendors/register", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async quoteVendorPayment(vendorCode: string, promoCode?: string) {
    return this.request<any>(`/vendors/${vendorCode}/registration-payment/quote`, {
      method: "POST",
      body: JSON.stringify({ promo_code: promoCode || null }),
    });
  }

  async submitManualRegistrationPayment(vendorCode: string, proof: File, transactionId?: string, promoCode?: string) {
    const formData = new FormData();
    formData.append("proof", proof);
    if (transactionId?.trim()) formData.append("transaction_id", transactionId.trim());
    if (promoCode?.trim()) formData.append("promo_code", promoCode.trim().toUpperCase());
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const response = await fetch(`${API_BASE_URL}/vendors/${vendorCode}/registration-payment/manual`, { method: "POST", headers, body: formData });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      this.handleUnauthorized(response.status);
      throw new Error(json.message || "Payment proof upload failed.");
    }
    return json;
  }

  async verifyRegistrationPaymentReference(vendorCode: string, reference: string) {
    return this.request<any>(`/vendors/${vendorCode}/registration-payment/verify-reference`, { method: "POST", body: JSON.stringify({ verification_reference: reference.trim() }) });
  }

  /* ---------------- Pincode Lookup ---------------- */
  async lookupPincode(pincode: string) {
    const key = pincode.trim();
    const existing = this.pincodeRequests.get(key);
    if (existing) return existing;
    const request = this.request<{
      pincode: string;
      city: string;
      state: string;
      country: string;
      post_offices: Array<{ name: string; type: string; delivery: string }>;
    }>(`/pincode/${encodeURIComponent(key)}`);
    this.pincodeRequests.set(key, request);
    void request.then(
      () => {
        if (this.pincodeRequests.get(key) === request) this.pincodeRequests.delete(key);
      },
      () => {
        if (this.pincodeRequests.get(key) === request) this.pincodeRequests.delete(key);
      },
    );
    return request;
  }

  /* ---------------- Categories & Dynamic Attributes ---------------- */
  async getCategories() {
    return this.request<any>("/categories");
  }

  async getPlatformConfig() {
    return this.request<{
      vendor_registration_fee: number;
      web_registration_fee_required?: boolean;
      currency: string;
      auction_edit_lock_hours: number;
      auction_payment_details?: Record<string, string>;
    }>("/platform-config");
  }

  /* ---------------- Auctions & Lots ---------------- */
  async getAuctions(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/auctions${query ? `?${query}` : ""}`);
  }

  async getMyAuctions(signal?: AbortSignal) {
    const first = await this.request<any>("/my-auctions?per_page=100&page=1", { signal });
    const rows = new Map<string, any>();
    const add = (data: unknown) => {
      if (Array.isArray(data)) for (const row of data) rows.set(String(row.code ?? row.id), row);
    };
    add(first.data);
    const lastPage = Number(first.meta?.last_page ?? 1);
    for (let page = 2; page <= lastPage; page++) {
      const response = await this.request<any>(`/my-auctions?per_page=100&page=${page}`, { signal });
      add(response.data);
    }
    return { ...first, data: [...rows.values()] };
  }

  async getAuction(code: string, signal?: AbortSignal) {
    return this.request<any>(`/auctions/${code}`, { signal, cache: "no-store" });
  }

  async getAuctionLots(code: string) {
    return this.request<any>(`/auctions/${code}/lots`);
  }

  async getAuctionBids(code: string, signal?: AbortSignal, lot?: string) {
    const query = lot ? `?lot=${encodeURIComponent(lot)}` : "";
    return this.request<any>(`/auctions/${code}/bids${query}`, { signal, cache: "no-store" });
  }

  async markInterested(code: string, anonKey?: string) {
    return this.request<any>(`/auctions/${code}/interested`, {
      method: "POST",
      body: JSON.stringify(anonKey ? { anon_key: anonKey } : {}),
    });
  }

  async unmarkInterested(code: string, anonKey?: string) {
    const query = anonKey ? `?anon_key=${encodeURIComponent(anonKey)}` : "";
    return this.request<any>(`/auctions/${code}/interested${query}`, {
      method: "DELETE",
    });
  }

  async createAuction(data: any) {
    return this.request<any>("/auctions", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async updateAuction(code: string, data: any) {
    return this.request<any>(`/auctions/${code}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async updateAuctionConfiguration(code: string, data: Record<string, unknown>) {
    return this.request<any>(`/auctions/${code}/configuration`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async submitAuction(code: string) {
    return this.request<any>(`/auctions/${code}/submit`, {
      method: "POST",
    });
  }

  async pauseAuction(code: string, data: { reason: string; message: string; resume_at?: string }) {
    return this.request<any>(`/auctions/${encodeURIComponent(code)}/pause`, { method: "POST", body: JSON.stringify(data) });
  }

  async sellerCloseAuction(code: string, reason: string) {
    return this.request<any>(`/auctions/${encodeURIComponent(code)}/seller-close`, { method: "POST", body: JSON.stringify({ reason }) });
  }

  async resumeAuction(code: string) {
    return this.request<any>(`/auctions/${encodeURIComponent(code)}/resume`, { method: "POST" });
  }

  async publishAuction(code: string) {
    return this.request<any>(`/auctions/${code}/publish`, {
      method: "POST",
    });
  }

  /* ---------------- Auction Templates ---------------- */
  async getTemplateForCategory(categoryId: number | string, params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(
      `/categories/${categoryId}/auction-template${query ? `?${query}` : ""}`,
    );
  }

  getTemplateDownloadUrl(templateId: number | string): string {
    return `${API_BASE_URL}/auction-templates/${templateId}/download`;
  }

  async uploadAuctionTemplate(auctionCode: string, templateId: number | string, file: File) {
    const formData = new FormData();
    formData.append("template_id", String(templateId));
    formData.append("file", file);

    const url = `${API_BASE_URL}/auctions/${auctionCode}/template-upload`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.token) headers["Authorization"] = `Bearer ${this.token}`;

    const res = await fetch(url, { method: "POST", headers, body: formData });
    if (!res.ok) {
      if (res.status === 401) {
        this.setToken(null);
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("scrapify:auth"));
        throw new Error("Session expired");
      }
      const json = await res.json();
      if (res.status === 422) return json;
      throw new Error(json.message || "Upload failed");
    }
    return res.json();
  }

  async confirmTemplateImport(auctionCode: string, uploadId: number | string) {
    return this.request<any>(`/auctions/${auctionCode}/template-upload/${uploadId}/confirm`, {
      method: "POST",
    });
  }

  async getUploadResult(auctionCode: string, uploadId: number | string) {
    return this.request<any>(`/auctions/${auctionCode}/template-upload/${uploadId}`);
  }

  /* ---------------- Auction Documents (PDF) ---------------- */
  async uploadAuctionDocument(code: string, docType: string, file: File) {
    const formData = new FormData();
    formData.append("doc_type", docType);
    formData.append("file", file);

    const url = `${API_BASE_URL}/auctions/${code}/documents`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.token) headers["Authorization"] = `Bearer ${this.token}`;

    const res = await fetch(url, { method: "POST", headers, body: formData });
    if (!res.ok) {
      if (res.status === 401) {
        this.setToken(null);
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("scrapify:auth"));
        throw new Error("Session expired");
      }
      const json = await res.json();
      throw new Error(json.message || "Document upload failed");
    }
    return res.json();
  }

  async getAuctionDocuments(code: string) {
    return this.request<any>(`/auctions/${code}/documents`);
  }

  async downloadAuctionDocument(code: string, id: number) {
    const response = await fetch(`${API_BASE_URL}/auctions/${code}/documents/${id}/download`, {
      headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
    });
    if (!response.ok) throw new Error("Document download failed");
    return response.blob();
  }

  /* ---------------- Live Bidding ---------------- */
  async getLiveState(code: string, signal?: AbortSignal) {
    return this.request<any>(`/auctions/${code}/live-state`, { signal, cache: "no-store" });
  }

  async getAuctionResult(code: string) {
    return this.request<any>(`/auctions/${code}/result`);
  }

  async acceptAuctionTerms(code: string) {
    return this.request<any>(`/auctions/${code}/terms/accept`, { method: "POST" });
  }

  async getTermsConditions(categoryId?: number, role = "buyer", type?: string) {
    const params = new URLSearchParams({ role });
    if (type) params.set("type", type);
    const path = categoryId
      ? `/categories/${categoryId}/terms-conditions?${params}`
      : `/terms-conditions?${params}`;
    return this.request<any>(path);
  }

  async lockEmd(code: string, lot?: string) {
    return this.request<any>("/emd/lock", {
      method: "POST",
      body: JSON.stringify({ auction_id: code, ...(lot ? { lot } : {}) }),
    });
  }

  async placeBid(code: string, data: { amount: number; lot?: string; idempotency_key?: string }) {
    return this.request<any>(`/auctions/${code}/bids`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async setProxyBid(code: string, data: { max_amount: number; lot?: string }) {
    return this.request<any>(`/auctions/${code}/proxy-bid`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  /* ---------------- RFx Packages ---------------- */
  async getRfx(code: string) {
    return this.request<ApiResponse<any>>(`/auctions/${code}/rfx`);
  }

  async getRfqSubmissions(code: string) {
    return this.request<{ data: Array<{ id: number; version: number; status: string; review_reason?: string | null; normalized_amount?: string | null }> }>(`/auctions/${encodeURIComponent(code)}/rfq-submissions`);
  }

  async submitRfqDocument(code: string, file: File) {
    const body = new FormData();
    body.append("file", file);
    body.append("template_version", "1");
    return this.request(`/auctions/${encodeURIComponent(code)}/rfq-submissions`, { method: "POST", body });
  }

  async downloadRfqTemplate(code: string): Promise<Blob> {
    const res = await fetch(`${API_BASE_URL}/auctions/${encodeURIComponent(code)}/rfq-template`, {
      headers: { ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
    });
    if (!res.ok) throw new Error("Could not download the RFQ template.");
    return res.blob();
  }

  async submitRfxResponse(code: string, packageId: number, answers: any) {
    return this.request<ApiResponse<any>>(`/auctions/${code}/rfx/${packageId}/submit`, {
      method: "POST",
      body: JSON.stringify({ answers }),
    });
  }

  async scheduleOrderPickup(code: string, data: { window_start: string; window_end: string; warehouse?: string }) {
    return this.request<any>(`/orders/${encodeURIComponent(code)}/pickup`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  /* ---------------- Site Inspections & Gate Passes ---------------- */
  async getInspections(code: string) {
    return this.request<ApiResponse<any>>(`/auctions/${code}/inspections`);
  }

  async bookInspection(code: string, data: any) {
    return this.request<ApiResponse<any>>(`/auctions/${code}/inspections`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async verifyGatePass(qrToken: string) {
    return this.request<ApiResponse<any>>(`/gate-passes/verify/${qrToken}`);
  }

  /* ---------------- Clarifications & Addenda ---------------- */
  async getClarifications(code: string) {
    return this.request<ApiResponse<any>>(`/auctions/${code}/clarifications`);
  }

  async askClarification(
    code: string,
    data: { question: string; section?: string; is_public?: boolean },
  ) {
    return this.request<ApiResponse<any>>(`/auctions/${code}/clarifications`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async acknowledgeAddendum(code: string, addendumId: number) {
    return this.request<ApiResponse<any>>(`/auctions/${code}/addenda/${addendumId}/acknowledge`, {
      method: "POST",
    });
  }

  /* ---------------- Approvals & Governance ---------------- */
  async getApprovals(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<ApiResponse<any>>(`/approvals${query ? `?${query}` : ""}`);
  }

  async decideApproval(
    id: number,
    decision: "approved" | "rejected" | "escalated",
    comments?: string,
  ) {
    return this.request<ApiResponse<any>>(`/approvals/${id}/decide`, {
      method: "POST",
      body: JSON.stringify({ decision, comments }),
    });
  }

  /* ---------------- Awards & Fallback ---------------- */
  async getAwards(code: string) {
    return this.request<ApiResponse<any>>(`/auctions/${code}/awards`);
  }

  async acceptAward(id: number) {
    return this.request<ApiResponse<any>>(`/awards/${id}/accept`, {
      method: "POST",
    });
  }

  async declineAward(id: number, reason: string) {
    return this.request<ApiResponse<any>>(`/awards/${id}/decline`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  }

  async acceptFallback(id: number) {
    return this.request<ApiResponse<any>>(`/fallback-offers/${id}/accept`, { method: "POST" });
  }

  async declineFallback(id: number, reason: string) {
    return this.request<ApiResponse<any>>(`/fallback-offers/${id}/decline`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  }

  /* ---------------- Orders & Fulfilment ---------------- */
  async getOrders(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/orders${query ? `?${query}` : ""}`);
  }

  async getVendors(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/vendors${query ? `?${query}` : ""}`);
  }

  async inviteVendor(data: { email: string; company_name?: string; auction_code?: string }) {
    return this.request<ApiResponse<any>>("/vendors/invitations", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async getOrganizations(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/organizations${query ? `?${query}` : ""}`);
  }

  async getWallet() {
    return this.request<any>("/wallet");
  }

  async getWalletTransactions(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/wallet/transactions${query ? `?${query}` : ""}`);
  }

  async requestManualPayment(form: FormData) {
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const response = await fetch(`${API_BASE_URL}/payments/manual`, { method: "POST", headers, body: form });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      this.handleUnauthorized(response.status);
      throw new Error(json.message || "Could not submit payment proof");
    }
    return json;
  }

  async getEmd(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/emd${query ? `?${query}` : ""}`);
  }

  async getNotifications(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/notifications${query ? `?${query}` : ""}`);
  }

  async markNotificationRead(id: string | number) {
    return this.request<any>(`/notifications/${id}/read`, { method: "POST" });
  }

  async markAllNotificationsRead() {
    return this.request<any>("/notifications/read-all", { method: "POST" });
  }

  async validateToken(token: string) {
    return this.request<any>(`/tokens/validate/${encodeURIComponent(token)}`);
  }

  async getMyBids() {
    return this.request<any>("/my-bids");
  }

  async getOrder(code: string) {
    return this.request<any>(`/orders/${code}`);
  }

  async submitOrderPayment(code: string, transactionId: string, proof: File) {
    const form = new FormData();
    form.set("transaction_id", transactionId);
    form.set("proof", proof);
    return this.request<any>(`/orders/${code}/pay`, {
      method: "POST",
      body: form,
    });
  }

  async schedulePickup(code: string, data: any) {
    return this.request<ApiResponse<any>>(`/orders/${code}/pickup`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async getAdminFinanceSummary() {
    return this.request<any>("/admin/finance/summary");
  }

  async getAdminFulfilments(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/admin/fulfilments${query ? `?${query}` : ""}`);
  }

  async getAdminOrganisationUsers(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/admin/organisation/users${query ? `?${query}` : ""}`);
  }

  async createAdminOrganisationUser(data: any) {
    return this.request<ApiResponse<any>>("/admin/organisation/users", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async updateAdminOrganisationUser(id: number, data: any) {
    return this.request<ApiResponse<any>>(`/admin/organisation/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  /* ---------------- Disputes ---------------- */
  async getDisputes(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<ApiResponse<any>>(`/disputes${query ? `?${query}` : ""}`);
  }

  async getDispute(code: string) {
    return this.request<ApiResponse<any>>(`/disputes/${code}`);
  }

  async raiseDispute(data: any) {
    return this.request<ApiResponse<any>>("/disputes", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async addDisputeMessage(code: string, message: string) {
    return this.request<ApiResponse<any>>(`/disputes/${code}/messages`, {
      method: "POST",
      body: JSON.stringify({ message }),
    });
  }

  /* ---------------- Profile ---------------- */
  async updateProfile(data: { name?: string; email?: string; phone?: string }) {
    return this.request<any>("/profile", {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async getAddresses() {
    return this.request<any>("/profile/addresses");
  }

  async storeAddress(data: any) {
    return this.request<any>("/profile/addresses", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async updateAddress(id: number, data: any) {
    return this.request<any>(`/profile/addresses/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async deleteAddress(id: number) {
    return this.request<any>(`/profile/addresses/${id}`, {
      method: "DELETE",
    });
  }

  async getPaymentMethods() {
    return this.request<any>("/profile/payment-methods");
  }

  /* ---------------- Reports & Audit ---------------- */
  async getDashboardReports() {
    return this.request<any>("/reports/dashboard");
  }

  async getAdminReportSummary(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/admin/reports/summary${query ? `?${query}` : ""}`);
  }

  async getAuditLogs(params: Record<string, any> = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request<any>(`/audit-logs${query ? `?${query}` : ""}`);
  }
}

export const api = new ScrapifyApiClient();
