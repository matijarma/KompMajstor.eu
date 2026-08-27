import { audit, organizationById, portalDb } from "./db";
import { operatorSnapshot } from "./data";
import {
  allowedPortalOrigin,
  cleanEnum,
  cleanLine,
  cleanText,
  json,
  problem,
  readJson,
} from "./security";
import type { PortalRequestContext } from "./types";

const TASKS = [
  "TRIAGE_CASE",
  "REWRITE_CLIENT_NOTE",
  "DRAFT_STATUS_UPDATE",
  "DRAFT_EMAIL",
  "SUMMARIZE_THREAD",
  "SUGGEST_SYSTEMS",
  "MONTHLY_BRIEF",
] as const;
type AssistTask = (typeof TASKS)[number];

interface AssistBody {
  task?: unknown;
  organizationId?: unknown;
  caseId?: unknown;
  threadId?: unknown;
  sourceText?: unknown;
  instruction?: unknown;
}

function systemPrompt(task: AssistTask): string {
  const shared =
    "Piši na hrvatskom. Budi precizan, miran i izravan. Ne izmišljaj činjenice. Ne koristi marketinške fraze ni tehnički žargon bez objašnjenja. Rezultat je nacrt koji čovjek mora pregledati.";
  if (task === "TRIAGE_CASE") {
    return `${shared} Vrati samo JSON s poljima title, summary, kind i priority. kind mora biti INCIDENT, REQUEST, CHANGE ili ADVISORY. priority mora biti CRITICAL, HIGH, NORMAL ili PLANNED.`;
  }
  if (task === "SUGGEST_SYSTEMS") {
    return `${shared} Vrati samo JSON polje systems koje je niz stavki s poljima name, kind, coverageRole, provider i statusSummary. coverageRole mora biti MANAGED, MONITORED, THIRD_PARTY ili UNOWNED.`;
  }
  if (task === "REWRITE_CLIENT_NOTE") {
    return `${shared} Preoblikuj bilješku u jasno objašnjenje klijentu, najviše četiri rečenice.`;
  }
  if (task === "DRAFT_STATUS_UPDATE") {
    return `${shared} Napiši javnu statusnu objavu od najviše tri kratke rečenice: što je zahvaćeno, trenutačno stanje i sljedeće očekivano ažuriranje.`;
  }
  if (task === "DRAFT_EMAIL") {
    return `${shared} Napiši profesionalnu poruku klijentu. Vrati samo JSON s poljima subject i paragraphs, gdje je paragraphs niz kratkih odlomaka.`;
  }
  if (task === "SUMMARIZE_THREAD") {
    return `${shared} Sažmi razgovor u tri odjeljka: Dogovoreno, Otvoreno i Sljedeći korak.`;
  }
  return `${shared} Napiši mjesečni pregled u najviše pet rečenica: napravljeno, spriječeno, otvoreno i sljedeći korak.`;
}

function fallback(task: AssistTask, sourceText: string): unknown {
  if (task === "TRIAGE_CASE") {
    return {
      title: cleanLine(sourceText, 120) || "Novi zahtjev",
      summary: cleanText(sourceText, 1_000),
      kind: "REQUEST",
      priority: "NORMAL",
    };
  }
  if (task === "SUGGEST_SYSTEMS") return { systems: [] };
  if (task === "DRAFT_EMAIL") {
    return {
      subject: "Dogovoreni sljedeći koraci",
      paragraphs: [cleanText(sourceText, 2_000) || "U nastavku šaljem dogovorene informacije."],
    };
  }
  return cleanText(sourceText, 6_000) || "Nacrt nije moguće pripremiti bez dodatnog sadržaja.";
}

function parseStructured(task: AssistTask, value: string): unknown {
  if (!["TRIAGE_CASE", "SUGGEST_SYSTEMS", "DRAFT_EMAIL"].includes(task)) return value;
  const candidate = value
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(candidate);
  } catch {
    return task === "DRAFT_EMAIL"
      ? { subject: "Poruka KompMajstora", paragraphs: [value] }
      : fallback(task, value);
  }
}

export async function runOperatorAssist(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  if (!allowedPortalOrigin(ctx.request, ctx.env)) {
    return problem(403, "ORIGIN_BLOCKED", "Zahtjev nije dopušten.", ctx.requestId);
  }
  const parsed = await readJson<AssistBody>(ctx.request, ctx.requestId, 96 * 1024);
  if (!parsed.ok) return parsed.response;
  const task = cleanEnum(parsed.value.task, TASKS, "REWRITE_CLIENT_NOTE");
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const sourceText = cleanText(parsed.value.sourceText, 16_000);
  const instruction = cleanText(parsed.value.instruction, 2_000);
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organization = await organizationById(db, organizationId);
  if (!organization) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }

  const snapshot = await operatorSnapshot(db, organizationId);
  let thread: Record<string, unknown> | null = null;
  const threadId = cleanLine(parsed.value.threadId, 100);
  if (threadId) {
    const messages = await db
      .prepare(
        `SELECT direction, sender_email, subject, body_text, created_at
         FROM portal_messages
         WHERE thread_id = ? AND organization_id = ? AND status <> 'DRAFT'
         ORDER BY created_at
         LIMIT 80`,
      )
      .bind(threadId, organizationId)
      .all<Record<string, unknown>>();
    thread = { id: threadId, messages: messages.results || [] };
  }
  const context = JSON.stringify({
    organization: {
      name: organization.name,
      serviceModel: organization.service_model,
    },
    task,
    sourceText,
    instruction,
    caseId: cleanLine(parsed.value.caseId, 100),
    selected: snapshot.selected,
    thread,
  }).slice(0, 28_000);

  let output = fallback(task, sourceText);
  let generatedByAi = false;
  if (ctx.env.AI) {
    try {
      const result = (await ctx.env.AI.run(
        ctx.env.PORTAL_AI_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        {
          messages: [
            { role: "system", content: systemPrompt(task) },
            { role: "user", content: context },
          ],
          max_tokens: task === "SUGGEST_SYSTEMS" ? 900 : 650,
        },
      )) as { response?: unknown };
      if (typeof result.response === "string" && result.response.trim()) {
        output = parseStructured(task, result.response.trim().slice(0, 12_000));
        generatedByAi = true;
      }
    } catch (error) {
      console.error("[portal.assist_failed]", {
        requestId: ctx.requestId,
        task,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "AI_ASSIST_REQUESTED",
    entityType: "ORGANIZATION",
    entityId: organizationId,
    requestId: ctx.requestId,
    metadata: { task, generatedByAi },
  });
  return json({ ok: true, task, output, generatedByAi });
}
