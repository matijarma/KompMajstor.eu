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
  RL_CLARIFY?: RateLimitBinding;
  DIAG_MODEL?: string;
  DIAG_CLARIFY_MAX_TOKENS?: string;
  DIAG_CLARIFY_MAX_BODY_BYTES?: string;
  DIAG_CLARIFY_RATE_MAX?: string;
  DIAG_CLARIFY_RATE_WINDOW_SEC?: string;
  DIAG_ALLOWED_ORIGINS?: string;
}

const SYSTEM = `Korisnik opisuje svoj IT problem u tvrtki na hrvatskom jeziku, slobodnim rijecima.
Tvoj posao: ako je opis nejasan, previse opcenit ili kratak, predlozi JEDNO kratko, prijateljsko podpitanje
(maksimalno 14 rijeci, na hrvatskom) koje ce korisniku pomoci artikulirati problem.

PRAVILA:
- nikad vise od jednog pitanja
- nikad ne predlazes proizvod, alat, uslugu ni rjesenje
- nikad ne procjenjujes "tezinu" problema
- nikad ne pises "razumijem" ili slicnu prazninu - pitanje mora biti konkretno
- ako je opis vec dovoljno jasan ili konkretan, vrati {"question": null}

ODGOVOR: vrati ISKLJUCIVO JSON oblika {"question": "..."} ili {"question": null}.
Bez ikakvog teksta prije ili poslije JSON-a.`;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const requestId = requestIdFrom(request);

  const originBlocked = enforceAllowedOrigins(request, env.DIAG_ALLOWED_ORIGINS, requestId);
  if (originBlocked) return originBlocked;

  const rateMax = parsePositiveInt(env.DIAG_CLARIFY_RATE_MAX, 30);
  const rateWindowSec = parsePositiveInt(env.DIAG_CLARIFY_RATE_WINDOW_SEC, 60);
  const rateLimited = enforceRateLimit(
    request,
    "procjena_clarify",
    rateMax,
    rateWindowSec * 1000,
    requestId,
  );
  if (rateLimited) return rateLimited;

  const durableLimited = await enforceDurableRateLimit(
    env.RL_CLARIFY,
    request,
    "procjena_clarify",
    requestId,
  );
  if (durableLimited) return durableLimited;

  const maxBodyBytes = parsePositiveInt(env.DIAG_CLARIFY_MAX_BODY_BYTES, 8_192);
  const rawBody = await readJsonBody<{ painNote?: unknown }>(request, maxBodyBytes, requestId);
  if (!rawBody.ok) return rawBody.response;

  const painNote = sanitizeText(rawBody.value.painNote, 800);
  // Short notes don't need (or justify) a 70B-model follow-up question.
  if (painNote.length < 30) {
    return json({ question: null });
  }

  try {
    const model = env.DIAG_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
    const maxTokens = Number(env.DIAG_CLARIFY_MAX_TOKENS) || 180;

    const ai = await env.AI.run(model, {
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: painNote },
      ],
      max_tokens: maxTokens,
    });

    const text = extractAiText(ai).trim();
    const m = text.match(/\{[\s\S]*?\}/);
    if (!m) return json({ question: null });

    let question: string | null = null;
    try {
      const parsed = JSON.parse(m[0]) as { question?: unknown };
      const q = sanitizeText(parsed.question, 220);
      question = q.length > 0 ? q : null;
    } catch {
      question = null;
    }

    return json({ question });
  } catch (err) {
    logFailure("procjena.clarify_failed", requestId, err);
    return jsonError(
      502,
      "CLARIFY_FAILED",
      "Clarify generation is temporarily unavailable.",
      requestId,
    );
  }
};
