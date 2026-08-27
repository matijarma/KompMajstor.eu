import { onRequestPost as clarify } from "../functions/procjena/clarify";
import { onRequestPost as synthesize } from "../functions/procjena/synthesize";
import { onRequestPost as submit } from "../functions/procjena/submit";
import {
  handlePortalApi,
  handlePortalEmail,
  handlePortalQueue,
  publicBadgeResponse,
  publicStatusResponse,
  runScheduledPortalTasks,
} from "../functions/portal";
import {
  portalSecurityHeaders,
  requestHostname,
} from "../functions/portal/security";
import type { PortalEnv, PortalQueueMessage } from "../functions/portal/types";

interface Env extends PortalEnv {
  AI: { run: (model: string, options: unknown) => Promise<unknown> };
  "AZURESMTP-ENDPOINT"?: string;
  "AZURESMTP-KEY"?: string;
  RL_CLARIFY?: { limit: (options: { key: string }) => Promise<{ success: boolean }> };
  RL_SYNTH?: { limit: (options: { key: string }) => Promise<{ success: boolean }> };
  RL_SUBMIT?: { limit: (options: { key: string }) => Promise<{ success: boolean }> };
  TURNSTILE_SECRET?: string;
  TURNSTILE_EXPECTED_HOSTNAME?: string;
  TURNSTILE_EXPECTED_ACTION?: string;
  RESEND_API_KEY?: string;
  INQUIRY_TO_EMAIL?: string;
  INQUIRY_FROM_EMAIL?: string;
  INQUIRY_FROM_NAME?: string;
  DIAG_MODEL?: string;
  DIAG_CLARIFY_MAX_TOKENS?: string;
  DIAG_SYNTHESIS_MAX_TOKENS?: string;
  DIAG_CLARIFY_MAX_BODY_BYTES?: string;
  DIAG_SYNTHESIS_MAX_BODY_BYTES?: string;
  DIAG_SUBMIT_MAX_BODY_BYTES?: string;
  DIAG_CLARIFY_RATE_MAX?: string;
  DIAG_SYNTHESIS_RATE_MAX?: string;
  DIAG_SUBMIT_RATE_MAX?: string;
  DIAG_CLARIFY_RATE_WINDOW_SEC?: string;
  DIAG_SYNTHESIS_RATE_WINDOW_SEC?: string;
  DIAG_SUBMIT_RATE_WINDOW_SEC?: string;
  DIAG_ALLOWED_ORIGINS?: string;
}

type Handler = (ctx: { request: Request; env: Env }) => Promise<Response>;

const PORTAL_HOSTS = new Set(["moj.kompmajstor.eu", "moj.localhost"]);
const STATUS_HOSTS = new Set(["status.kompmajstor.eu", "status.localhost"]);

const routes: Record<string, Handler> = {
  "/procjena/clarify": clarify as unknown as Handler,
  "/procjena/synthesize": synthesize as unknown as Handler,
  "/procjena/submit": submit as unknown as Handler,
};

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000; preload",
  "permissions-policy": "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
};

function withSecurityHeaders(response: Response, dynamic = false): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  if (dynamic) headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonError(status: number, code: string, message: string, requestId: string): Response {
  return new Response(JSON.stringify({ error: message, code, requestId }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function rewrittenRequest(request: Request, pathname: string): Request {
  const url = new URL(request.url);
  url.pathname = pathname;
  url.search = "";
  return new Request(url.toString(), request);
}

function portalAssetPath(pathname: string): { pathname: string; document: boolean } {
  if (pathname === "/portal.css") {
    return { pathname: "/portal/dist/portal.css", document: false };
  }
  if (pathname === "/manifest.webmanifest") {
    return { pathname: "/portal/dist/manifest.webmanifest", document: false };
  }
  if (pathname === "/assets/app.js" || pathname === "/assets/app.js.map") {
    return { pathname: `/portal/dist${pathname}`, document: false };
  }
  if (
    pathname.startsWith("/assets/img/") ||
    pathname === "/assets/css/tokens.css"
  ) {
    return { pathname, document: false };
  }
  if (pathname === "/favicon.ico") {
    return { pathname: "/assets/img/logo-icon.png", document: false };
  }
  return { pathname: "/portal/dist/", document: true };
}

async function handlePortalHost(request: Request, env: Env): Promise<Response> {
  const apiResponse = await handlePortalApi(request, env);
  if (apiResponse) return apiResponse;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return portalSecurityHeaders(
      jsonError(
        405,
        "METHOD_NOT_ALLOWED",
        "Ova radnja nije dopuštena.",
        request.headers.get("cf-ray") || crypto.randomUUID(),
      ),
    );
  }
  const { pathname, document } = portalAssetPath(new URL(request.url).pathname);
  const response = await env.ASSETS.fetch(rewrittenRequest(request, pathname));
  return portalSecurityHeaders(response, document);
}

async function handleStatusHost(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return portalSecurityHeaders(
      new Response("Method not allowed", {
        status: 405,
        headers: { allow: "GET, HEAD" },
      }),
    );
  }
  if (
    url.pathname.startsWith("/assets/img/") ||
    url.pathname === "/assets/css/tokens.css"
  ) {
    return portalSecurityHeaders(await env.ASSETS.fetch(request), false);
  }
  if (url.pathname === "/status.css") {
    return portalSecurityHeaders(
      await env.ASSETS.fetch(rewrittenRequest(request, "/portal/dist/status.css")),
      false,
    );
  }
  if (url.pathname === "/status.js") {
    return portalSecurityHeaders(
      await env.ASSETS.fetch(rewrittenRequest(request, "/portal/dist/status.js")),
      false,
    );
  }
  return url.pathname.endsWith("/badge.svg")
    ? publicBadgeResponse(request, env)
    : publicStatusResponse(request, env);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const hostname = requestHostname(request);

    if (PORTAL_HOSTS.has(hostname)) {
      try {
        return await handlePortalHost(request, env);
      } catch (error) {
        const requestId = request.headers.get("cf-ray") || crypto.randomUUID();
        console.error("[portal.host_error]", {
          requestId,
          message: error instanceof Error ? error.message : String(error),
          path: url.pathname,
        });
        return portalSecurityHeaders(
          jsonError(
            500,
            "PORTAL_UNAVAILABLE",
            "Moj KompMajstor trenutačno nije dostupan.",
            requestId,
          ),
        );
      }
    }

    if (STATUS_HOSTS.has(hostname)) {
      try {
        return await handleStatusHost(request, env);
      } catch (error) {
        console.error("[portal.status_error]", {
          message: error instanceof Error ? error.message : String(error),
          path: url.pathname,
        });
        return portalSecurityHeaders(
          new Response("Status trenutačno nije dostupan.", { status: 503 }),
        );
      }
    }

    if (hostname === "www.kompmajstor.eu") {
      url.hostname = "kompmajstor.eu";
      return Response.redirect(url.toString(), 301);
    }

    if (request.method === "POST") {
      const handler = routes[url.pathname] ?? routes[url.pathname.replace(/\/$/, "")];
      if (handler) {
        try {
          return withSecurityHeaders(await handler({ request, env }), true);
        } catch (err) {
          const requestId = request.headers.get("cf-ray") || crypto.randomUUID();
          const message = err instanceof Error ? err.message : String(err);
          console.error("[procjena.internal_error]", { requestId, message, path: url.pathname });
          return withSecurityHeaders(
            jsonError(500, "INTERNAL_ERROR", "Unexpected server error.", requestId),
            true,
          );
        }
      }
    }

    const assetResponse = await env.ASSETS.fetch(request);
    return withSecurityHeaders(assetResponse, false);
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(
      runScheduledPortalTasks(env).catch((error) => {
        console.error("[portal.scheduled_error]", {
          message: error instanceof Error ? error.message : String(error),
        });
      }),
    );
  },

  async queue(
    batch: MessageBatch<PortalQueueMessage>,
    env: Env,
  ): Promise<void> {
    await handlePortalQueue(batch, env);
  },

  async email(
    message: ForwardableEmailMessage,
    env: Env,
  ): Promise<void> {
    await handlePortalEmail(message, env);
  },
};
