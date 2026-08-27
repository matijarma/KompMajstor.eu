async function postJson(url, body, { timeoutMs = 30000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const json = await r.json().catch(() => null);
    if (!r.ok) {
      const err = new Error(json?.error || `HTTP ${r.status}`);
      err.status = r.status;
      err.body = json;
      throw err;
    }
    return json;
  } finally {
    clearTimeout(t);
  }
}

export async function clarify(painNote) {
  if (!painNote || painNote.trim().length < 4) return null;
  try {
    return await postJson("/procjena/clarify", { painNote });
  } catch {
    return null;
  }
}

export async function synthesize(summary) {
  return postJson("/procjena/synthesize", summary, { timeoutMs: 45000 });
}

export async function submit(payload, turnstileToken) {
  return postJson("/procjena/submit", { ...payload, turnstileToken });
}
