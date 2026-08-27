import { verifyOperatorAccess } from "./access";
import {
  consumeLoginLink,
  currentSession,
  logout,
  requestLoginLink,
} from "./auth";
import {
  addClientCaseEvent,
  createClientCase,
  getClientBootstrap,
  getClientCase,
  respondToDecision,
  uploadClientCaseFile,
} from "./client-api";
import {
  convertMailThreadToCase,
  createMailDraft,
  getMailThread,
  listMailThreads,
  sendMailDraft,
  updateMailDraft,
  updateMailThreadStatus,
  uploadMailAsset,
} from "./correspondence";
import { clientFromSession, portalDb } from "./db";
import { downloadPortalFile } from "./files";
import { ingestSignal, runScheduledPortalTasks } from "./monitor";
import { runOperatorAssist } from "./assist";
import {
  addOperatorCaseEvent,
  createDecision,
  createOperatorCase,
  createOrganization,
  createProject,
  createRenewal,
  createSystem,
  createWorkEntry,
  generateBriefDraft,
  getOperatorBootstrap,
  getOperatorCase,
  saveBrief,
  updateOperatorCase,
  updateOrganization,
  updateSystem,
  uploadOperatorPortalDocument,
} from "./operator-api";
import {
  createMilestone,
  getOperatorDashboard,
  getPublicStatusSettings,
  updateDecision,
  updateDocumentMetadata,
  updateMilestone,
  updateProject,
  updatePublicStatusSettings,
  updateRenewal,
  updateWorkEntry,
} from "./operator-v2";
import {
  json,
  portalSecurityHeaders,
  problem,
  requestIdFrom,
} from "./security";
import type {
  AuthContext,
  PortalEnv,
  PortalRequestContext,
} from "./types";

function routeId(pathname: string, pattern: RegExp): string {
  return pathname.match(pattern)?.[1] || "";
}

async function clientAuth(
  ctx: PortalRequestContext,
): Promise<{ ok: true; auth: AuthContext & { kind: "client" } } | { ok: false; response: Response }> {
  const user = await clientFromSession(ctx.request, ctx.env);
  if (!user) {
    return {
      ok: false,
      response: problem(401, "AUTH_REQUIRED", "Prijavite se za nastavak.", ctx.requestId),
    };
  }
  return { ok: true, auth: { kind: "client", user } };
}

async function operatorAuth(
  ctx: PortalRequestContext,
): Promise<
  { ok: true; auth: AuthContext & { kind: "operator" } } | { ok: false; response: Response }
> {
  const result = await verifyOperatorAccess(ctx.request, ctx.env);
  if (!result.ok) {
    return {
      ok: false,
      response: problem(401, "OPERATOR_AUTH_REQUIRED", "Pristup nije dopušten.", ctx.requestId),
    };
  }
  return { ok: true, auth: { kind: "operator", identity: result.identity } };
}

export async function handlePortalApi(
  request: Request,
  env: PortalEnv,
): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  if (!pathname.startsWith("/api/portal")) return null;
  const requestId = requestIdFrom(request);
  const ctx: PortalRequestContext = { request, env, requestId, url };

  try {
    if (request.method === "GET" && pathname === "/api/portal/health") {
      return portalSecurityHeaders(
        json({
          ok: true,
          database: Boolean(portalDb(env)),
          files: Boolean(env.PORTAL_FILES),
          queue: Boolean(env.PORTAL_EVENTS),
          requestId,
        }),
      );
    }
    if (request.method === "POST" && pathname === "/api/portal/auth/request") {
      return portalSecurityHeaders(await requestLoginLink(ctx));
    }
    if (request.method === "POST" && pathname === "/api/portal/auth/consume") {
      return portalSecurityHeaders(await consumeLoginLink(ctx));
    }
    if (request.method === "GET" && pathname === "/api/portal/session") {
      return portalSecurityHeaders(await currentSession(ctx));
    }
    if (request.method === "POST" && pathname === "/api/portal/logout") {
      return portalSecurityHeaders(await logout(ctx));
    }
    if (
      request.method === "POST" &&
      ["/api/portal/hooks/signal", "/api/portal/hooks/cloudflare", "/api/portal/hooks/km-node"].includes(
        pathname,
      )
    ) {
      return portalSecurityHeaders(await ingestSignal(ctx));
    }

    if (pathname.startsWith("/api/portal/km")) {
      const authenticated = await operatorAuth(ctx);
      if (!authenticated.ok) return portalSecurityHeaders(authenticated.response);
      const identity = authenticated.auth.identity;

      if (request.method === "GET" && pathname === "/api/portal/km/bootstrap") {
        return portalSecurityHeaders(await getOperatorBootstrap(ctx));
      }
      if (request.method === "GET" && pathname === "/api/portal/km/dashboard") {
        return portalSecurityHeaders(await getOperatorDashboard(ctx));
      }
      if (request.method === "POST" && pathname === "/api/portal/km/assist") {
        return portalSecurityHeaders(await runOperatorAssist(ctx, identity));
      }
      if (request.method === "GET" && pathname === "/api/portal/km/mail") {
        return portalSecurityHeaders(await listMailThreads(ctx));
      }
      if (request.method === "POST" && pathname === "/api/portal/km/mail/drafts") {
        return portalSecurityHeaders(await createMailDraft(ctx, identity));
      }
      if (request.method === "POST" && pathname === "/api/portal/km/mail/assets") {
        return portalSecurityHeaders(await uploadMailAsset(ctx, identity));
      }
      const mailThreadId = routeId(
        pathname,
        /^\/api\/portal\/km\/mail\/threads\/([^/]+)$/,
      );
      if (request.method === "GET" && mailThreadId) {
        return portalSecurityHeaders(await getMailThread(ctx, mailThreadId));
      }
      if (request.method === "PATCH" && mailThreadId) {
        return portalSecurityHeaders(
          await updateMailThreadStatus(ctx, identity, mailThreadId),
        );
      }
      const mailThreadConvertId = routeId(
        pathname,
        /^\/api\/portal\/km\/mail\/threads\/([^/]+)\/convert$/,
      );
      if (request.method === "POST" && mailThreadConvertId) {
        return portalSecurityHeaders(
          await convertMailThreadToCase(ctx, identity, mailThreadConvertId),
        );
      }
      const mailMessageId = routeId(
        pathname,
        /^\/api\/portal\/km\/mail\/messages\/([^/]+)$/,
      );
      if (request.method === "PATCH" && mailMessageId) {
        return portalSecurityHeaders(
          await updateMailDraft(ctx, identity, mailMessageId),
        );
      }
      const mailSendId = routeId(
        pathname,
        /^\/api\/portal\/km\/mail\/messages\/([^/]+)\/send$/,
      );
      if (request.method === "POST" && mailSendId) {
        return portalSecurityHeaders(await sendMailDraft(ctx, identity, mailSendId));
      }
      const operatorCaseId = routeId(pathname, /^\/api\/portal\/km\/cases\/([^/]+)$/);
      if (request.method === "GET" && operatorCaseId) {
        return portalSecurityHeaders(await getOperatorCase(ctx, operatorCaseId));
      }
      if (request.method === "POST" && pathname === "/api/portal/km/organizations") {
        return portalSecurityHeaders(await createOrganization(ctx, identity));
      }
      const organizationId = routeId(
        pathname,
        /^\/api\/portal\/km\/organizations\/([^/]+)$/,
      );
      if (request.method === "PATCH" && organizationId) {
        return portalSecurityHeaders(await updateOrganization(ctx, identity, organizationId));
      }
      const publicStatusOrganizationId = routeId(
        pathname,
        /^\/api\/portal\/km\/organizations\/([^/]+)\/public-status$/,
      );
      if (request.method === "GET" && publicStatusOrganizationId) {
        return portalSecurityHeaders(
          await getPublicStatusSettings(ctx, publicStatusOrganizationId),
        );
      }
      if (request.method === "PATCH" && publicStatusOrganizationId) {
        return portalSecurityHeaders(
          await updatePublicStatusSettings(ctx, identity, publicStatusOrganizationId),
        );
      }
      if (request.method === "POST" && pathname === "/api/portal/km/cases") {
        return portalSecurityHeaders(await createOperatorCase(ctx, identity));
      }
      if (request.method === "PATCH" && operatorCaseId) {
        return portalSecurityHeaders(await updateOperatorCase(ctx, identity, operatorCaseId));
      }
      const operatorEventCaseId = routeId(
        pathname,
        /^\/api\/portal\/km\/cases\/([^/]+)\/events$/,
      );
      if (request.method === "POST" && operatorEventCaseId) {
        return portalSecurityHeaders(
          await addOperatorCaseEvent(ctx, identity, operatorEventCaseId),
        );
      }
      if (request.method === "POST" && pathname === "/api/portal/km/systems") {
        return portalSecurityHeaders(await createSystem(ctx, identity));
      }
      const systemId = routeId(pathname, /^\/api\/portal\/km\/systems\/([^/]+)$/);
      if (request.method === "PATCH" && systemId) {
        return portalSecurityHeaders(await updateSystem(ctx, identity, systemId));
      }
      if (request.method === "POST" && pathname === "/api/portal/km/decisions") {
        return portalSecurityHeaders(await createDecision(ctx, identity));
      }
      const operatorDecisionId = routeId(
        pathname,
        /^\/api\/portal\/km\/decisions\/([^/]+)$/,
      );
      if (request.method === "PATCH" && operatorDecisionId) {
        return portalSecurityHeaders(
          await updateDecision(ctx, identity, operatorDecisionId),
        );
      }
      if (request.method === "POST" && pathname === "/api/portal/km/work") {
        return portalSecurityHeaders(await createWorkEntry(ctx, identity));
      }
      const workId = routeId(pathname, /^\/api\/portal\/km\/work\/([^/]+)$/);
      if (request.method === "PATCH" && workId) {
        return portalSecurityHeaders(await updateWorkEntry(ctx, identity, workId));
      }
      if (request.method === "POST" && pathname === "/api/portal/km/projects") {
        return portalSecurityHeaders(await createProject(ctx, identity));
      }
      const projectId = routeId(pathname, /^\/api\/portal\/km\/projects\/([^/]+)$/);
      if (request.method === "PATCH" && projectId) {
        return portalSecurityHeaders(await updateProject(ctx, identity, projectId));
      }
      if (request.method === "POST" && pathname === "/api/portal/km/milestones") {
        return portalSecurityHeaders(await createMilestone(ctx, identity));
      }
      const milestoneId = routeId(
        pathname,
        /^\/api\/portal\/km\/milestones\/([^/]+)$/,
      );
      if (request.method === "PATCH" && milestoneId) {
        return portalSecurityHeaders(
          await updateMilestone(ctx, identity, milestoneId),
        );
      }
      if (request.method === "POST" && pathname === "/api/portal/km/renewals") {
        return portalSecurityHeaders(await createRenewal(ctx, identity));
      }
      const renewalId = routeId(pathname, /^\/api\/portal\/km\/renewals\/([^/]+)$/);
      if (request.method === "PATCH" && renewalId) {
        return portalSecurityHeaders(await updateRenewal(ctx, identity, renewalId));
      }
      if (request.method === "POST" && pathname === "/api/portal/km/briefs") {
        return portalSecurityHeaders(await saveBrief(ctx, identity));
      }
      if (request.method === "POST" && pathname === "/api/portal/km/briefs/generate") {
        return portalSecurityHeaders(await generateBriefDraft(ctx, identity));
      }
      if (request.method === "POST" && pathname === "/api/portal/km/documents/upload") {
        return portalSecurityHeaders(await uploadOperatorPortalDocument(ctx, identity));
      }
      const documentId = routeId(
        pathname,
        /^\/api\/portal\/km\/documents\/([^/]+)$/,
      );
      if (request.method === "PATCH" && documentId) {
        return portalSecurityHeaders(
          await updateDocumentMetadata(ctx, identity, documentId),
        );
      }
      const fileId = routeId(pathname, /^\/api\/portal\/km\/files\/([^/]+)$/);
      if (request.method === "GET" && fileId) {
        return portalSecurityHeaders(
          await downloadPortalFile(ctx, authenticated.auth, fileId),
        );
      }
      return portalSecurityHeaders(
        problem(404, "ROUTE_NOT_FOUND", "Operaterska radnja nije pronađena.", requestId),
      );
    }

    if (pathname.startsWith("/api/portal/client") || pathname.startsWith("/api/portal/files")) {
      const authenticated = await clientAuth(ctx);
      if (!authenticated.ok) return portalSecurityHeaders(authenticated.response);
      const user = authenticated.auth.user;

      if (request.method === "GET" && pathname === "/api/portal/client/bootstrap") {
        return portalSecurityHeaders(await getClientBootstrap(ctx, user));
      }
      if (request.method === "POST" && pathname === "/api/portal/client/cases") {
        return portalSecurityHeaders(await createClientCase(ctx, user));
      }
      const caseId = routeId(pathname, /^\/api\/portal\/client\/cases\/([^/]+)$/);
      if (request.method === "GET" && caseId) {
        return portalSecurityHeaders(await getClientCase(ctx, user, caseId));
      }
      const eventCaseId = routeId(
        pathname,
        /^\/api\/portal\/client\/cases\/([^/]+)\/events$/,
      );
      if (request.method === "POST" && eventCaseId) {
        return portalSecurityHeaders(await addClientCaseEvent(ctx, user, eventCaseId));
      }
      const attachmentCaseId = routeId(
        pathname,
        /^\/api\/portal\/client\/cases\/([^/]+)\/attachments$/,
      );
      if (request.method === "POST" && attachmentCaseId) {
        return portalSecurityHeaders(
          await uploadClientCaseFile(ctx, user, attachmentCaseId),
        );
      }
      const decisionId = routeId(
        pathname,
        /^\/api\/portal\/client\/decisions\/([^/]+)\/respond$/,
      );
      if (request.method === "POST" && decisionId) {
        return portalSecurityHeaders(await respondToDecision(ctx, user, decisionId));
      }
      const fileId = routeId(pathname, /^\/api\/portal\/files\/([^/]+)$/);
      if (request.method === "GET" && fileId) {
        return portalSecurityHeaders(
          await downloadPortalFile(ctx, authenticated.auth, fileId),
        );
      }
      return portalSecurityHeaders(
        problem(404, "ROUTE_NOT_FOUND", "Radnja nije pronađena.", requestId),
      );
    }

    return portalSecurityHeaders(
      problem(404, "ROUTE_NOT_FOUND", "Radnja nije pronađena.", requestId),
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("[portal.unhandled]", { requestId, pathname, detail });
    return portalSecurityHeaders(
      problem(
        500,
        "PORTAL_ERROR",
        "Dogodila se pogreška. KompMajstor je može pronaći pomoću oznake zahtjeva.",
        requestId,
      ),
    );
  }
}

export { handlePortalEmail, handlePortalQueue } from "./email";
export { publicBadgeResponse, publicStatusResponse } from "./public-status";
export { runScheduledPortalTasks };
