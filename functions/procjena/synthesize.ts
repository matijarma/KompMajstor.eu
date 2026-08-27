import {
  enforceAllowedOrigins,
  enforceDurableRateLimit,
  enforceRateLimit,
  extractAiText,
  json,
  jsonError,
  logFailure,
  parsePositiveInt,
  readJsonBody,
  requestIdFrom,
  sanitizeText,
  type RateLimitBinding,
} from "./security";

interface Env {
  AI: { run: (model: string, options: unknown) => Promise<unknown> };
  RL_SYNTH?: RateLimitBinding;
  DIAG_MODEL?: string;
  DIAG_SYNTHESIS_MAX_TOKENS?: string;
  DIAG_SYNTHESIS_MAX_BODY_BYTES?: string;
  DIAG_SYNTHESIS_RATE_MAX?: string;
  DIAG_SYNTHESIS_RATE_WINDOW_SEC?: string;
  DIAG_ALLOWED_ORIGINS?: string;
}

const SYSTEM = `Ti si asistent za 5-minutnu procjenu IT stanja u maloj tvrtki ili kulturnoj ustanovi u Hrvatskoj.
Korisnik je upravo prosao kroz kratak interaktivni upitnik. Na osnovi njegovih odgovora trebas sloziti tri stvari:

1. SNAPSHOT - kratak izvjestaj o trenutnom stanju (5-7 recenica ukupno, organiziran u 3 sekcije: "Sto vec radi", "Sto boli", "Sto biste mogli sami napraviti ovaj tjedan").
2. QUICKWINS - 2 do 3 konkretne stvari koje korisnik moze probati SAM, bez najma bilo kakvog vanjskog partnera, ovog tjedna.
3. INQUIRYPRIMER - kratak (5-10 recenica) tekst pripremljen u prvom licu, u korisnikovo ime, kao da on pise KompMajstoru za savjetovanje.

STROGO ZABRANJENO:
- Engleska ili druga jezicna mjesavina - ISKLJUCIVO hrvatski
- Posudjenice i anglizmi (backup, upsell, storage, deadline...) - koristi hrvatske rijeci (sigurnosna kopija, pohrana, rok...)
- Rijec "snapshot" u tekstu - taj dokument zovi "presjek stanja"
- Marketinski jezik ("revolucionarno", "premium", "ekspertiza", "izvrsno")
- Sugerirati hitnost ("morate odmah", "kasno je", "prije nego sto")
- Marke, proizvode ili alate osim onih koje je korisnik sam spomenuo
- Prodavati uslugu, paket ili produkt KompMajstora
- Vise od 3 QUICKWINS stavke
- Vise od 7 recenica u SNAPSHOT-u

Ako odgovori korisnika ne ukazuju na ozbiljan problem ili potrebu za vanjskim savjetovanjem, to reci otvoreno i jasno u snapshotu.

OUTPUT FORMAT - ISKLJUCIVO JSON, bez ikakvog teksta okolo:
{
  "snapshot": {
    "sections": [
      {"title": "Sto vec radi", "body": "..."},
      {"title": "Sto boli", "body": "..."},
      {"title": "Sto biste mogli sami", "body": "..."}
    ]
  },
  "quickWins": [
    "Konkretna akcija 1 koju korisnik moze sam.",
    "Konkretna akcija 2 koju korisnik moze sam.",
    "Konkretna akcija 3 (opcionalno) koju korisnik moze sam."
  ],
  "inquiryPrimer": "Pozdrav, situacija je sljedeca... [u prvom licu, korisnikovim rijecima]"
}`;

interface SanitizedSummary {
  context: { x: number | null; y: number | null; label: string };
  stack: { selected: string[]; dontKnow: boolean; note: string };
  pains: { ratings: Record<string, number>; note: string };
  timecost: { years: number | null; chips: string[] };
  wish: string;
  durationMs: number | null;
}

interface SynthResult {
  snapshot: { sections: Array<{ title: string; body: string }> } | string;
  quickWins: Array<string | { title: string; body: string }>;
  inquiryPrimer: string;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function clampNumber(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  if (n < min) return min;
  if (n > max) return max;
  return Math.round(n * 100) / 100;
}

function sanitizeIdList(value: unknown, maxItems: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const normalized = item.trim().toLowerCase();
    if (!/^[a-z0-9_-]{1,40}$/.test(normalized)) continue;
    out.push(normalized);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeRatings(value: unknown): Record<string, number> {
  const obj = asObject(value);
  const out: Record<string, number> = {};
  const keys = Object.keys(obj).slice(0, 12);
  for (const key of keys) {
    if (!/^[a-z0-9_-]{1,40}$/i.test(key)) continue;
    const n = clampNumber(obj[key], 0, 3);
    if (n === null) continue;
    out[key] = Math.round(n);
  }
  return out;
}

function sanitizeSummary(input: unknown): SanitizedSummary {
  const root = asObject(input);
  const context = asObject(root.context);
  const stack = asObject(root.stack);
  const pains = asObject(root.pains);
  const timecost = asObject(root.timecost);

  return {
    context: {
      x: clampNumber(context.x, 0, 1),
      y: clampNumber(context.y, 0, 1),
      label: sanitizeText(context.label, 80),
    },
    stack: {
      selected: sanitizeIdList(stack.selected, 20),
      dontKnow: Boolean(stack.dontKnow),
      note: sanitizeText(stack.note, 600),
    },
    pains: {
      ratings: sanitizeRatings(pains.ratings),
      note: sanitizeText(pains.note, 600),
    },
    timecost: {
      years: clampNumber(timecost.years, 0, 20),
      chips: sanitizeIdList(timecost.chips, 20),
    },
    wish: sanitizeText(root.wish, 600),
    durationMs: clampNumber(root.durationMs, 0, 8 * 60 * 60 * 1000),
  };
}

function userPromptFromSummary(summary: SanitizedSummary): string {
  return `KORISNIKOVI ODGOVORI (JSON):
${JSON.stringify(summary, null, 2)}

Slozi JSON odgovor prema gornjoj uputi. Vrati SAMO JSON, nista drugo.`;
}

function extractJson(text: string): unknown | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeQuickWin(value: unknown): string | { title: string; body: string } | null {
  if (typeof value === "string") {
    const text = sanitizeText(value, 280);
    return text.length > 0 ? text : null;
  }

  const obj = asObject(value);
  if (!obj.title && !obj.body) return null;
  const title = sanitizeText(obj.title, 90);
  const body = sanitizeText(obj.body, 280);
  if (!title && !body) return null;
  if (!title) return body;
  if (!body) return title;
  return { title, body };
}

function normalizeSynthResult(raw: unknown): SynthResult | null {
  const obj = asObject(raw);

  let snapshot: SynthResult["snapshot"] | null = null;
  if (typeof obj.snapshot === "string") {
    const text = sanitizeText(obj.snapshot, 1_800);
    if (text.length > 0) snapshot = text;
  } else {
    const snapshotObj = asObject(obj.snapshot);
    const sectionsRaw = Array.isArray(snapshotObj.sections) ? snapshotObj.sections : [];
    const sections = sectionsRaw
      .slice(0, 3)
      .map((sec) => {
        const section = asObject(sec);
        const title = sanitizeText(section.title, 90);
        const body = sanitizeText(section.body, 600);
        if (!title || !body) return null;
        return { title, body };
      })
      .filter((section): section is { title: string; body: string } => Boolean(section));
    if (sections.length > 0) snapshot = { sections };
  }
  if (!snapshot) return null;

  const quickWinsRaw = Array.isArray(obj.quickWins) ? obj.quickWins : [];
  const quickWins = quickWinsRaw
    .slice(0, 3)
    .map((item) => normalizeQuickWin(item))
    .filter((item): item is string | { title: string; body: string } => Boolean(item));
  if (quickWins.length < 2) return null;

  const inquiryPrimer = sanitizeText(obj.inquiryPrimer, 2_000);
  if (inquiryPrimer.length < 20) return null;

  return { snapshot, quickWins, inquiryPrimer };
}

function fallbackSynthesis(): SynthResult {
  return {
    snapshot: {
      sections: [
        {
          title: "Sto vec radi",
          body: "Iz vasih odgovora se vidi da imate operativan IT sustav. Konkretne snage cemo proci u razgovoru.",
        },
        {
          title: "Sto boli",
          body: "Imali ste odredene bolne tocke koje ste oznacili. Najvece vrijedi adresirati prvo.",
        },
        {
          title: "Sto biste mogli sami",
          body: "Detaljnu listu konkretnih koraka mozemo vam pripremiti. Pogledajte i brze pobjede u nastavku.",
        },
      ],
    },
    quickWins: [
      "Provjerite je li MFA ukljucen na svim kljucnim racunima (mail, banka, dobavljaci).",
      "Pokrenite probni restore vaseg backupa - barem za jedan vazan folder.",
      "Pregledajte pretplate i licence koje placate i otkazite ono sto nitko ne koristi.",
    ],
    inquiryPrimer:
      "Pozdrav, prosao/la sam vasu procjenu i moja situacija je sljedeca: [molim dopuni vlastitim rijecima]. Volio/la bih ukratko razgovarati i provjeriti koje korake ima smisla napraviti prvo. Hvala.",
  };
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const requestId = requestIdFrom(request);

  const originBlocked = enforceAllowedOrigins(request, env.DIAG_ALLOWED_ORIGINS, requestId);
  if (originBlocked) return originBlocked;

  const rateMax = parsePositiveInt(env.DIAG_SYNTHESIS_RATE_MAX, 20);
  const rateWindowSec = parsePositiveInt(env.DIAG_SYNTHESIS_RATE_WINDOW_SEC, 60);
  const rateLimited = enforceRateLimit(
    request,
    "procjena_synthesis",
    rateMax,
    rateWindowSec * 1000,
    requestId,
  );
  if (rateLimited) return rateLimited;

  const durableLimited = await enforceDurableRateLimit(
    env.RL_SYNTH,
    request,
    "procjena_synthesis",
    requestId,
  );
  if (durableLimited) return durableLimited;

  const maxBodyBytes = parsePositiveInt(env.DIAG_SYNTHESIS_MAX_BODY_BYTES, 32_768);
  const body = await readJsonBody<unknown>(request, maxBodyBytes, requestId);
  if (!body.ok) return body.response;

  const summary = sanitizeSummary(body.value);

  try {
    const model = env.DIAG_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
    const maxTokens = Number(env.DIAG_SYNTHESIS_MAX_TOKENS) || 1100;

    const ai = await env.AI.run(model, {
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: userPromptFromSummary(summary) },
      ],
      max_tokens: maxTokens,
      temperature: 0.3,
    });

    const normalized = normalizeSynthResult(extractJson(extractAiText(ai)));
    if (normalized) {
      return json(normalized);
    }

    return json({
      ...fallbackSynthesis(),
      _fallback: true,
    });
  } catch (err) {
    logFailure("procjena.synthesis_failed", requestId, err);
    return jsonError(
      502,
      "SYNTHESIS_FAILED",
      "Synthesis is temporarily unavailable.",
      requestId,
    );
  }
};
