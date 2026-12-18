import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

type ExecutionContextLike = {
  waitUntil?: (promise: Promise<unknown>) => void;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

const PUBLIC_CACHEABLE_EXACT = new Set([
  "/",
  "/terms",
  "/privacy",
  "/refund",
  "/help",
  "/account-deletion",
  "/sitemap.xml",
]);

function isPublicCacheablePath(pathname: string): boolean {
  return PUBLIC_CACHEABLE_EXACT.has(pathname) || pathname.startsWith("/lots/");
}

function hasSessionCredentials(request: Request): boolean {
  if (request.headers.has("authorization")) return true;
  const cookie = request.headers.get("cookie") ?? "";
  return /(?:scrapify|supabase|sb-|auth|session)/i.test(cookie);
}

const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://apis.google.com https://checkout.razorpay.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://api.scrapifyauctions.com https://*.scrapifyauctions.com https://lh3.googleusercontent.com",
  "connect-src 'self' https://api.scrapifyauctions.com wss://api.scrapifyauctions.com https://*.supabase.co https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com",
  "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://*.firebaseapp.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

function applySecurityHeaders(headers: Headers): void {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Strict-Transport-Security", "max-age=31536000");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set(
    "Content-Security-Policy",
    "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; upgrade-insecure-requests;",
  );
  headers.set("Content-Security-Policy-Report-Only", CSP_REPORT_ONLY);
}

function buildEdgeCacheEntry(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "public, max-age=300, s-maxage=300");
  headers.set("X-Edge-Stored-At", String(Date.now()));
  headers.delete("X-Edge-Cache");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function finalizeResponse(response: Response, cacheable: boolean, cacheStatus?: string): Response {
  const headers = new Headers(response.headers);
  headers.delete("X-Edge-Stored-At");
  applySecurityHeaders(headers);
  if (cacheable && response.status >= 200 && response.status < 300) {
    const isXml = (headers.get("content-type") ?? "").includes("application/xml");
    headers.set(
      "Cache-Control",
      isXml
        ? "public, max-age=300, s-maxage=600, stale-while-revalidate=300"
        : "public, max-age=15, s-maxage=30, stale-while-revalidate=60",
    );
    if (cacheStatus) headers.set("X-Edge-Cache", cacheStatus);
  } else if (!headers.has("Cache-Control")) {
    headers.set("Cache-Control", "private, no-store");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function buildSitemapXml(): Promise<string> {
  const origin = "https://scrapifyauctions.com";
  const staticPaths = ["/", "/terms", "/privacy", "/refund", "/help", "/account-deletion"];
  const urls = staticPaths.map((p) => ({
    loc: `${origin}${p}`,
    changefreq: p === "/" ? "hourly" : "monthly",
    priority: p === "/" ? "1.0" : "0.5",
  }));

  try {
    const apiBase = (
      (typeof process !== "undefined" && process.env?.VITE_API_URL) ||
      "https://api.scrapifyauctions.com/api/v1"
    ).replace(/\/$/, "");
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 3000) : null;
    const res = await fetch(`${apiBase}/auctions?per_page=100`, {
      headers: { Accept: "application/json" },
      signal: ctrl?.signal,
    }).finally(() => {
      if (timer) clearTimeout(timer);
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: Array<{ code?: string; id?: string | number }> };
      const rows = Array.isArray(json?.data) ? json.data : [];
      for (const row of rows) {
        const code = String(row.code ?? row.id ?? "").trim();
        if (!code || /^QA-/i.test(code)) continue;
        urls.push({
          loc: `${origin}/lots/${encodeURIComponent(code)}`,
          changefreq: "hourly",
          priority: "0.8",
        });
      }
    }
  } catch {
    // Serve valid static sitemap entries even if upstream API times out.
  }

  const body = urls
    .map(
      (u) =>
        `  <url>\n    <loc>${escapeXml(u.loc)}</loc>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const url = new URL(request.url);
    const forwardedProto = request.headers.get("x-forwarded-proto");
    const isLocalHost =
      url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname.endsWith(".localhost");

    if (!isLocalHost && (url.protocol === "http:" || forwardedProto === "http")) {
      url.protocol = "https:";
      const headers = new Headers({ Location: url.toString() });
      applySecurityHeaders(headers);
      return new Response(null, { status: 301, headers });
    }

    const canUseEdgeCache =
      (request.method === "GET" || request.method === "HEAD") &&
      isPublicCacheablePath(url.pathname) &&
      !hasSessionCredentials(request);

    const edgeCache =
      typeof caches !== "undefined" && "default" in caches
        ? (caches as unknown as { default: Cache }).default
        : null;
    const cacheKey = canUseEdgeCache && edgeCache ? new Request(url.toString(), { method: "GET" }) : null;

    const refreshOriginResponse = async (): Promise<Response> => {
      let response: Response;
      if (url.pathname === "/sitemap.xml" && (request.method === "GET" || request.method === "HEAD")) {
        const xml = await buildSitemapXml();
        response = finalizeResponse(
          new Response(request.method === "HEAD" ? null : xml, {
            status: 200,
            headers: { "content-type": "application/xml; charset=utf-8" },
          }),
          true,
          "MISS",
        );
      } else {
        const handler = await getServerEntry();
        const rawResponse = await handler.fetch(request, env, ctx);
        const normalized = await normalizeCatastrophicSsrResponse(rawResponse);
        response = finalizeResponse(normalized, canUseEdgeCache, canUseEdgeCache ? "MISS" : undefined);
      }
      // A HEAD response has no representation body and must never populate
      // the shared GET cache (including background revalidation).
      if (request.method === "GET" && cacheKey && edgeCache && response.status === 200) {
        await edgeCache.put(cacheKey, buildEdgeCacheEntry(response.clone()));
      }
      return response;
    };

    if (cacheKey && edgeCache) {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        const storedAt = Number(cached.headers.get("X-Edge-Stored-At") || "0");
        const isStale = !storedAt || Date.now() - storedAt > 30_000;
        if (isStale) {
          const execCtx = ctx as ExecutionContextLike | undefined;
          if (typeof execCtx?.waitUntil === "function") {
            if (request.method === "GET") execCtx.waitUntil(refreshOriginResponse().catch(() => null));
          }
          const response = finalizeResponse(cached, true, "STALE");
          return request.method === "HEAD" ? new Response(null, response) : response;
        }
        const response = finalizeResponse(cached, true, "HIT");
        return request.method === "HEAD" ? new Response(null, response) : response;
      }
    }

    try {
      return await refreshOriginResponse();
    } catch (error) {
      console.error(error);
      return finalizeResponse(
        new Response(renderErrorPage(), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
        false,
      );
    }
  },
};
