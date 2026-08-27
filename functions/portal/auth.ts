import { audit, clientFromSession, portalDb } from "./db";
import { enqueuePortalMail } from "./mail";
import {
  addDays,
  addMinutes,
  allowedPortalOrigin,
  applyRateLimit,
  cleanLine,
  expiredPortalSessionCookie,
  id,
  isLocalRequest,
  isoNow,
  json,
  portalSessionCookie,
  problem,
  randomToken,
  readJson,
  sha256,
} from "./security";
import type { PortalEnv, PortalRequestContext, PortalUser } from "./types";

const LOGIN_LINK_MINUTES = 15;
const SESSION_DAYS = 30;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface LoginRequestBody {
  email?: unknown;
}

interface LoginConsumeBody {
  token?: unknown;
}

function portalBaseUrl(env: PortalEnv, request: Request): string {
  if (isLocalRequest(request)) {
    const url = new URL(request.url);
    const host = cleanLine(request.headers.get("host"), 255);
    return host ? `${url.protocol}//${host}` : url.origin;
  }
  return (env.PORTAL_BASE_URL || "https://moj.kompmajstor.eu").replace(/\/+$/, "");
}

function loginEmail(name: string, url: string): { subject: string; text: string; html: string } {
  const safeName = name || "Pozdrav";
  const subject = "Poveznica za Moj KompMajstor";
  const text = [
    `${safeName},`,
    "",
    "Otvorite Moj KompMajstor i zatim potvrdite prijavu:",
    url,
    "",
    `Poveznica vrijedi ${LOGIN_LINK_MINUTES} minuta i može se iskoristiti samo jednom.`,
    "Ako niste zatražili prijavu, zanemarite ovu poruku.",
  ].join("\n");
  const html = `<!doctype html>
<html lang="hr">
<body style="margin:0;background:#f4efe3;color:#0a1620;font-family:Lato,Segoe UI,Arial,sans-serif">
  <div style="max-width:620px;margin:0 auto;padding:36px 20px">
    <div style="font:800 22px/1.2 Montserrat,Segoe UI,Arial,sans-serif;color:#04395e;margin-bottom:24px">Moj KompMajstor</div>
    <div style="background:#fffdf8;border:1px solid #d9d1bf;border-radius:12px;padding:28px">
      <p style="margin:0 0 16px">${escapeHtml(safeName)},</p>
      <p style="margin:0 0 20px;line-height:1.55">Otvorite portal i potvrdite prijavu. Poveznica vrijedi ${LOGIN_LINK_MINUTES} minuta i može se iskoristiti samo jednom.</p>
      <p style="margin:0 0 22px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#04395e;color:#fffdf8;text-decoration:none;font-weight:700;border-radius:6px;padding:12px 18px">Otvori Moj KompMajstor</a></p>
      <p style="margin:0;color:#625f58;font-size:14px;line-height:1.5">Ako niste zatražili prijavu, zanemarite ovu poruku.</p>
    </div>
  </div>
</body>
</html>`;
  return { subject, text, html };
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] || character,
  );
}

export async function requestLoginLink(ctx: PortalRequestContext): Promise<Response> {
  if (!allowedPortalOrigin(ctx.request, ctx.env)) {
    return problem(403, "ORIGIN_BLOCKED", "Zahtjev nije dopušten s ove adrese.", ctx.requestId);
  }
  const parsed = await readJson<LoginRequestBody>(ctx.request, ctx.requestId, 8_192);
  if (!parsed.ok) return parsed.response;

  const email = cleanLine(parsed.value.email, 254).toLowerCase();
  if (!EMAIL_PATTERN.test(email)) {
    return problem(
      400,
      "INVALID_EMAIL",
      "Upišite ispravnu e-adresu.",
      ctx.requestId,
    );
  }

  const allowed = await applyRateLimit(
    ctx.env.RL_PORTAL_AUTH,
    `login:${ctx.request.headers.get("cf-connecting-ip") || "unknown"}`,
  );
  if (!allowed) {
    return problem(
      429,
      "RATE_LIMITED",
      "Previše pokušaja prijave. Pričekajte minutu i pokušajte ponovno.",
      ctx.requestId,
    );
  }

  const db = portalDb(ctx.env);
  if (!db) {
    return problem(
      503,
      "PORTAL_NOT_CONFIGURED",
      "Moj KompMajstor još nije povezan s bazom podataka.",
      ctx.requestId,
    );
  }

  const user = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.organization_id,
              o.name AS organization_name, o.slug AS organization_slug
       FROM portal_users u
       JOIN portal_organizations o ON o.id = u.organization_id
       WHERE lower(u.email) = ? AND u.active = 1 AND o.status = 'ACTIVE'
       LIMIT 1`,
    )
    .bind(email)
    .first<PortalUser>();

  const genericResponse = {
    ok: true,
    message: "Ako je adresa povezana s aktivnim klijentom, poveznica je poslana.",
  };
  if (!user) return json(genericResponse);

  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const tokenId = id("login");
  const now = new Date();
  const ipHash = await sha256(
    `${ctx.env.PORTAL_TOKEN_SECRET || "portal"}:${ctx.request.headers.get("cf-connecting-ip") || ""}`,
  );
  await db.batch([
    db
      .prepare(
        "DELETE FROM portal_magic_links WHERE user_id = ? AND (used_at IS NOT NULL OR datetime(expires_at) <= CURRENT_TIMESTAMP)",
      )
      .bind(user.id),
    db
      .prepare(
        `INSERT INTO portal_magic_links (
           id, user_id, token_hash, expires_at, requested_ip_hash
         ) VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(tokenId, user.id, tokenHash, addMinutes(now, LOGIN_LINK_MINUTES), ipHash),
  ]);

  const confirmationUrl = `${portalBaseUrl(ctx.env, ctx.request)}/prijava/potvrda?token=${encodeURIComponent(token)}`;
  const content = loginEmail(user.name, confirmationUrl);
  const result = await enqueuePortalMail(ctx.env, {
    to: user.email,
    subject: content.subject,
    text: content.text,
    html: content.html,
  });
  if (!result.ok) {
    console.error("[portal.auth.email_failed]", {
      requestId: ctx.requestId,
      status: result.status,
      detail: result.detail,
    });
  }

  await audit(db, {
    organizationId: user.organization_id,
    actorType: "SYSTEM",
    actorId: user.id,
    action: "AUTH_LINK_REQUESTED",
    entityType: "USER",
    entityId: user.id,
    requestId: ctx.requestId,
  });

  if (isLocalRequest(ctx.request) || String(ctx.env.PORTAL_DEMO_MODE || "") === "1") {
    return json({ ...genericResponse, debugUrl: confirmationUrl });
  }
  return json(genericResponse);
}

export async function consumeLoginLink(ctx: PortalRequestContext): Promise<Response> {
  if (!allowedPortalOrigin(ctx.request, ctx.env)) {
    return problem(403, "ORIGIN_BLOCKED", "Zahtjev nije dopušten s ove adrese.", ctx.requestId);
  }
  const parsed = await readJson<LoginConsumeBody>(ctx.request, ctx.requestId, 8_192);
  if (!parsed.ok) return parsed.response;
  const token = cleanLine(parsed.value.token, 200);
  if (!token) {
    return problem(400, "TOKEN_REQUIRED", "Poveznica za prijavu nije potpuna.", ctx.requestId);
  }

  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }

  const tokenHash = await sha256(token);
  const link = await db
    .prepare(
      `SELECT l.id, l.user_id, u.organization_id
       FROM portal_magic_links l
       JOIN portal_users u ON u.id = l.user_id
       WHERE l.token_hash = ?
         AND l.used_at IS NULL
         AND datetime(l.expires_at) > CURRENT_TIMESTAMP
         AND u.active = 1
       LIMIT 1`,
    )
    .bind(tokenHash)
    .first<{ id: string; user_id: string; organization_id: string }>();
  if (!link) {
    return problem(
      401,
      "TOKEN_INVALID",
      "Poveznica nije valjana ili je istekla. Zatražite novu.",
      ctx.requestId,
    );
  }

  const sessionToken = randomToken(40);
  const sessionHash = await sha256(sessionToken);
  const sessionId = id("session");
  const now = new Date();
  const usedAt = isoNow();
  const claimed = await db
    .prepare("UPDATE portal_magic_links SET used_at = ? WHERE id = ? AND used_at IS NULL")
    .bind(usedAt, link.id)
    .run();
  if (!Number(claimed.meta.changes || 0)) {
    return problem(
      401,
      "TOKEN_INVALID",
      "Poveznica je već iskorištena. Zatražite novu.",
      ctx.requestId,
    );
  }
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO portal_sessions (
             id, user_id, token_hash, expires_at, user_agent
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(
          sessionId,
          link.user_id,
          sessionHash,
          addDays(now, SESSION_DAYS),
          cleanLine(ctx.request.headers.get("user-agent"), 300),
        ),
      db
        .prepare("UPDATE portal_users SET last_login_at = ? WHERE id = ?")
        .bind(usedAt, link.user_id),
    ]);
  } catch (error) {
    await db
      .prepare("UPDATE portal_magic_links SET used_at = NULL WHERE id = ? AND used_at = ?")
      .bind(link.id, usedAt)
      .run();
    throw error;
  }
  await audit(db, {
    organizationId: link.organization_id,
    actorType: "CLIENT",
    actorId: link.user_id,
    action: "SIGNED_IN",
    entityType: "SESSION",
    entityId: sessionId,
    requestId: ctx.requestId,
  });

  return json(
    { ok: true },
    200,
    { "set-cookie": portalSessionCookie(sessionToken, SESSION_DAYS * 86_400) },
  );
}

export async function currentSession(ctx: PortalRequestContext): Promise<Response> {
  const user = await clientFromSession(ctx.request, ctx.env);
  if (!user) {
    return problem(401, "AUTH_REQUIRED", "Prijavite se za nastavak.", ctx.requestId);
  }
  return json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
    },
    organization: {
      id: user.organization_id,
      slug: user.organization_slug,
      name: user.organization_name,
    },
  });
}

export async function logout(ctx: PortalRequestContext): Promise<Response> {
  const db = portalDb(ctx.env);
  const token = ctx.request.headers.get("cookie")?.match(/(?:^|;\s*)km_portal_session=([^;]+)/)?.[1];
  if (db && token) {
    const hash = await sha256(token);
    await db.prepare("DELETE FROM portal_sessions WHERE token_hash = ?").bind(hash).run();
  }
  return json({ ok: true }, 200, { "set-cookie": expiredPortalSessionCookie() });
}
