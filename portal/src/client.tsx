import { useEffect, useMemo, useState } from "preact/hooks";

import { ApiError, api, formJson } from "./api";
import type { ClientSnapshot, JsonRecord, SessionPayload } from "./types";
import {
  AppShell,
  Button,
  EmptyState,
  Field,
  Icon,
  Link,
  LoadingView,
  PageHeader,
  StatusPill,
  Surface,
} from "./ui";

const healthLabels: Record<string, string> = {
  HEALTHY: "Uredno",
  DEGRADED: "Otežano",
  OUTAGE: "Prekid",
  UNKNOWN: "Nije potvrđeno",
};

const caseLabels: Record<string, string> = {
  RECEIVED: "Zaprimljeno",
  TRIAGE: "Procjena",
  SCHEDULED: "Planirano",
  ACTIVE: "U radu",
  WAITING_CLIENT: "Čeka vas",
  MONITORING: "Praćenje",
  RESOLVED: "Riješeno",
  CLOSED: "Zatvoreno",
};

const caseKindLabels: Record<string, string> = {
  INCIDENT: "Incident",
  REQUEST: "Zahtjev",
  CHANGE: "Promjena",
  ADVISORY: "Savjet",
};

const coverageLabels: Record<string, string> = {
  MANAGED: "KompMajstor upravlja",
  MONITORED: "KompMajstor nadzire",
  THIRD_PARTY: "Treća strana upravlja",
  UNOWNED: "Odgovornost nije dodijeljena",
};

const documentLabels: Record<string, string> = {
  ESTIMATE: "Procjena",
  OFFER: "Ponuda",
  INVOICE: "Račun",
  REPORT: "Izvještaj",
  AGREEMENT: "Ugovor",
  DIAGRAM: "Dijagram",
  RECOVERY: "Oporavak",
  WARRANTY: "Jamstvo",
  OTHER: "Dokument",
};

function value(record: JsonRecord | null | undefined, key: string): string {
  const current = record?.[key];
  return current === null || current === undefined ? "" : String(current);
}

function numberValue(record: JsonRecord | null | undefined, key: string): number {
  const parsed = Number(record?.[key]);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDate(input: unknown, includeTime = false): string {
  if (!input) return "Nije određeno";
  const parsed = new Date(String(input));
  if (Number.isNaN(parsed.getTime())) return String(input);
  return new Intl.DateTimeFormat("hr-HR", {
    dateStyle: "medium",
    ...(includeTime ? { timeStyle: "short" } : {}),
  }).format(parsed);
}

function formatMoney(cents: unknown, currency = "EUR"): string {
  const parsed = Number(cents);
  if (!Number.isFinite(parsed)) return "Bez procjene";
  return new Intl.NumberFormat("hr-HR", {
    style: "currency",
    currency,
  }).format(parsed / 100);
}

function formatDuration(minutes: unknown): string {
  const parsed = Math.max(0, Number(minutes) || 0);
  const hours = Math.floor(parsed / 60);
  const remainder = parsed % 60;
  if (!hours) return `${remainder} min`;
  return remainder ? `${hours} h ${remainder} min` : `${hours} h`;
}

function FormNotice({
  message,
  error,
}: {
  message?: string;
  error?: string;
}): preact.JSX.Element | null {
  if (!message && !error) return null;
  return (
    <p class={`form-message ${error ? "is-error" : "is-success"}`} role="status">
      {error || message}
    </p>
  );
}

function LoginView(): preact.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [debugUrl, setDebugUrl] = useState("");

  const submit = async (event: Event) => {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    setDebugUrl("");
    try {
      const result = await api<{ message: string; debugUrl?: string }>(
        "/api/portal/auth/request",
        {
          method: "POST",
          body: JSON.stringify(formJson(event.currentTarget as HTMLFormElement)),
        },
      );
      setMessage(result.message);
      setDebugUrl(result.debugUrl || "");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Poveznicu nije moguće poslati.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main class="auth-shell" id="main-content">
      <div class="auth-brand">
        <img src="/assets/img/logo-icon.png" alt="" width="44" height="44" />
        <div>
          <strong>Moj KompMajstor</strong>
          <span>Vaš vanjski IT odjel</span>
        </div>
      </div>
      <section class="auth-panel">
        <p class="eyebrow">privatni radni prostor</p>
        <h1>Sve što se događa s vašim IT-em, jasno i na jednom mjestu.</h1>
        <p>
          Upišite adresu povezanu s vašim KM računom. Poslat ćemo jednokratnu
          poveznicu koja vrijedi 15 minuta.
        </p>
        <form class="form-stack auth-form" onSubmit={submit}>
          <Field label="Poslovna e-adresa">
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="ime@tvrtka.hr"
            />
          </Field>
          <FormNotice message={message} error={error} />
          {debugUrl ? (
            <a class="text-link" href={debugUrl}>
              Otvori razvojnu poveznicu <Icon name="arrow" />
            </a>
          ) : null}
          <Button tone="primary" type="submit" disabled={busy}>
            {busy ? "Šaljem…" : "Pošalji poveznicu"}
          </Button>
        </form>
      </section>
      <p class="auth-footnote">
        Bez lozinke za pamtiti. Prijava je vezana uz jednu osobu odgovornu za
        odnos s KompMajstorom.
      </p>
    </main>
  );
}

function ConfirmationView({
  navigate,
  onAuthenticated,
}: {
  navigate: (href: string) => void;
  onAuthenticated: () => Promise<void>;
}): preact.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const token = new URL(location.href).searchParams.get("token") || "";

  const confirm = async () => {
    setBusy(true);
    setError("");
    try {
      await api("/api/portal/auth/consume", {
        method: "POST",
        body: JSON.stringify({ token }),
      });
      navigate("/");
      await onAuthenticated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Poveznica nije prihvaćena.");
      setBusy(false);
    }
  };

  return (
    <main class="auth-shell" id="main-content">
      <div class="auth-brand">
        <img src="/assets/img/logo-icon.png" alt="" width="44" height="44" />
        <div>
          <strong>Moj KompMajstor</strong>
          <span>Sigurna prijava</span>
        </div>
      </div>
      <section class="auth-panel">
        <p class="eyebrow">potvrda identiteta</p>
        <h1>Potvrdite da ste vi otvorili poveznicu.</h1>
        <p>
          Ovaj dodatni korak sprječava da program za pregled e-pošte potroši
          jednokratnu poveznicu prije vas.
        </p>
        <FormNotice error={error} />
        <div class="button-cluster">
          <Button tone="primary" onClick={confirm} disabled={busy || !token}>
            {busy ? "Potvrđujem…" : "Potvrdi prijavu"}
          </Button>
          <Button tone="quiet" onClick={() => navigate("/")}>
            Zatraži novu poveznicu
          </Button>
        </div>
      </section>
    </main>
  );
}

function DecisionPanel({
  decision,
  refresh,
  onClose,
}: {
  decision: JsonRecord;
  refresh: () => Promise<void>;
  onClose: () => void;
}): preact.JSX.Element {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const respond = async (response: "APPROVED" | "DECLINED", form: HTMLFormElement) => {
    setBusy(response);
    setError("");
    try {
      await api(`/api/portal/client/decisions/${value(decision, "id")}/respond`, {
        method: "POST",
        body: JSON.stringify({
          response,
          note: new FormData(form).get("note"),
          version: numberValue(decision, "version") || 1,
        }),
      });
      await refresh();
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Odluka nije spremljena.");
      setBusy("");
    }
  };

  return (
    <aside class="context-editor decision-editor">
      <div class="section-heading compact">
        <div>
          <p class="eyebrow">odluka za vas</p>
          <h2>{value(decision, "title")}</h2>
        </div>
        <Button tone="quiet" type="button" onClick={onClose}>
          Zatvori
        </Button>
      </div>
      <p class="section-intro">{value(decision, "context")}</p>
      <div class="recommendation">
        <p class="eyebrow">KM preporučuje</p>
        <p>{value(decision, "recommendation")}</p>
        {value(decision, "wait_risk") ? (
          <>
            <hr />
            <strong>Ako pričekate</strong>
            <p>{value(decision, "wait_risk")}</p>
          </>
        ) : null}
        {decision.cost_cents !== null && decision.cost_cents !== undefined ? (
          <div class="fact-line">
            <span>Procijenjeni trošak</span>
            <strong>{formatMoney(decision.cost_cents, value(decision, "currency") || "EUR")}</strong>
          </div>
        ) : null}
      </div>
      <form
        class="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          const submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null;
          const response = submitter?.value === "DECLINED" ? "DECLINED" : "APPROVED";
          void respond(response, event.currentTarget as HTMLFormElement);
        }}
      >
        <Field label="Napomena, nije obavezna">
          <textarea
            name="note"
            placeholder="Dodajte uvjet ili pitanje ako je potrebno."
          />
        </Field>
        <FormNotice error={error} />
        <div class="button-cluster">
          <Button
            tone="primary"
            type="submit"
            name="response"
            value="APPROVED"
            disabled={Boolean(busy)}
          >
            {busy === "APPROVED" ? "Odobravam…" : "Odobri preporuku"}
          </Button>
          <Button
            tone="danger"
            type="submit"
            name="response"
            value="DECLINED"
            disabled={Boolean(busy)}
          >
            {busy === "DECLINED" ? "Odbijam…" : "Odbij preporuku"}
          </Button>
        </div>
      </form>
    </aside>
  );
}

function OverviewPage({
  data,
  navigate,
  refresh,
}: {
  data: ClientSnapshot;
  navigate: (href: string) => void;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const [decision, setDecision] = useState<JsonRecord | null>(null);
  const activeCases = data.cases.filter(
    (item) => !["RESOLVED", "CLOSED"].includes(value(item, "status")),
  );
  const nextRenewal = [...data.renewals].sort(
    (left, right) =>
      Date.parse(value(left, "due_on")) - Date.parse(value(right, "due_on")),
  )[0];
  const progress = data.work.budget_minutes
    ? Math.min(100, Math.round((data.work.used_minutes / data.work.budget_minutes) * 100))
    : 0;

  const openAttention = (item: JsonRecord) => {
    if (value(item, "attention_type") === "DECISION") {
      const full = data.decisions.find((candidate) => value(candidate, "id") === value(item, "id"));
      if (full) setDecision(full);
      return;
    }
    if (value(item, "attention_type") === "CASE") {
      navigate(`/zahtjevi/${value(item, "id")}`);
      return;
    }
    navigate("/plan");
  };

  return (
    <div class="page">
      <PageHeader
        eyebrow="vaša operativa"
        title="Pregled"
        description={`Posljednja potvrda ${formatDate(data.overall.lastVerifiedAt, true)}.`}
        actions={
          <Button tone="primary" icon="plus" onClick={() => navigate("/zahtjevi?new=1")}>
            Prijavi ili zatraži
          </Button>
        }
      />
      <section class={`status-statement tone-${data.overall.status.toLowerCase()}`}>
        <span class="health-orbit large" aria-hidden="true"><i /></span>
        <div>
          <p class="eyebrow">{healthLabels[data.overall.status] || data.overall.status}</p>
          <h2>{data.overall.headline}</h2>
          <p>{data.overall.detail}</p>
        </div>
      </section>
      <div class={`client-overview-grid ${decision ? "has-editor" : ""}`}>
        <div class="content-stack">
          <section class="workspace-section">
            <div class="section-heading">
              <div>
                <p class="eyebrow">sljedeće na redu</p>
                <h2>Treba vašu pažnju</h2>
              </div>
              <span>{data.attention.length}</span>
            </div>
            {data.attention.length ? (
              <div class="work-queue">
                {data.attention.map((item) => (
                  <button
                    key={value(item, "id")}
                    class="queue-row"
                    type="button"
                    onClick={() => openAttention(item)}
                  >
                    <span class="queue-index">
                      {String(data.attention.indexOf(item) + 1).padStart(2, "0")}
                    </span>
                    <span class="queue-copy">
                      <strong>{value(item, "title")}</strong>
                      <span>{value(item, "summary")}</span>
                    </span>
                    <span class="queue-meta">
                      {value(item, "due_at") || value(item, "due_on")
                        ? formatDate(value(item, "due_at") || value(item, "due_on"))
                        : "Otvoreno"}
                    </span>
                    <Icon name="arrow" />
                  </button>
                ))}
              </div>
            ) : (
              <EmptyState
                title="Ništa vas ne čeka"
                description="Nema odluka, odgovora ni obnova koje traže vašu pažnju."
              />
            )}
          </section>
          <section class="workspace-section">
            <div class="section-heading">
              <div>
                <p class="eyebrow">u radu</p>
                <h2>Aktivni zahtjevi</h2>
              </div>
              <Link href="/zahtjevi" onNavigate={navigate} class="text-link">
                Svi zahtjevi <Icon name="arrow" />
              </Link>
            </div>
            {activeCases.length ? (
              <div class="record-table">
                {activeCases.slice(0, 5).map((item) => (
                  <Link
                    key={value(item, "id")}
                    href={`/zahtjevi/${value(item, "id")}`}
                    onNavigate={navigate}
                    class="record-table-row"
                  >
                    <span class="record-number">#{value(item, "case_number")}</span>
                    <span class="record-main">
                      <strong>{value(item, "title")}</strong>
                      <small>{value(item, "summary")}</small>
                    </span>
                    <StatusPill tone={value(item, "status")}>
                      {caseLabels[value(item, "status")] || value(item, "status")}
                    </StatusPill>
                    <span class="record-date">{formatDate(item.updated_at, true)}</span>
                    <Icon name="arrow" />
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState
                title="Nema aktivnih zahtjeva"
                description="Kada nešto prijavite ili dogovorimo promjenu, cijeli tijek bit će ovdje."
              />
            )}
          </section>
        </div>
        {decision ? (
          <DecisionPanel decision={decision} refresh={refresh} onClose={() => setDecision(null)} />
        ) : (
          <aside class="client-overview-side">
            <Surface class="operator-note">
              <p class="eyebrow">napomena KompMajstora</p>
              <h2>{value(data.brief, "title") || "Kratko i jasno"}</h2>
              <p>
                {value(data.brief, "body") ||
                  value(data.organization, "operator_note") ||
                  "Nema nove napomene. Ako se stanje promijeni, ovdje ćete prvo dobiti objašnjenje."}
              </p>
              <div class="operator-signature">
                <span>KM</span>
                <div>
                  <strong>{value(data.brief, "author") || "Matija Radeljak"}</strong>
                  <small>KompMajstor</small>
                </div>
              </div>
            </Surface>
            <Surface>
              <p class="eyebrow">sljedeće</p>
              <dl class="fact-list">
                <div>
                  <dt>Pregled odnosa</dt>
                  <dd>{formatDate(data.organization.next_review_at)}</dd>
                </div>
                {nextRenewal ? (
                  <div>
                    <dt>{value(nextRenewal, "title")}</dt>
                    <dd>{formatDate(nextRenewal.due_on)}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>Aktivni zahtjevi</dt>
                  <dd>{activeCases.length}</dd>
                </div>
              </dl>
            </Surface>
            {data.work.budget_minutes > 0 ? (
              <Surface>
                <p class="eyebrow">mjesečni angažman</p>
                <div class="budget-line">
                  <strong>{formatDuration(data.work.remaining_minutes)}</strong>
                  <span>preostalo</span>
                </div>
                <progress
                  class="progress"
                  max="100"
                  value={progress}
                  aria-label={`Iskorišteno ${progress} posto mjesečnog angažmana`}
                />
                <small>{formatDuration(data.work.used_minutes)} evidentirano</small>
              </Surface>
            ) : null}
            {numberValue(data.publicStatus, "enabled") === 1 ? (
              <a
                class="public-status-link"
                href={`https://status.kompmajstor.eu/${encodeURIComponent(value(data.publicStatus, "slug"))}`}
                target="_blank"
                rel="noreferrer"
              >
                <span>
                  <strong>Javni status usluga</strong>
                  <small>Podijelite ga s kolegama ili korisnicima.</small>
                </span>
                <Icon name="external" />
              </a>
            ) : null}
          </aside>
        )}
      </div>
    </div>
  );
}

interface CaseDetailData {
  case: JsonRecord;
  events: JsonRecord[];
  work: JsonRecord[];
  documents: JsonRecord[];
  attachments: JsonRecord[];
}

function NewCaseEditor({
  data,
  onCreated,
  onClose,
}: {
  data: ClientSnapshot;
  onCreated: (caseId: string) => Promise<void>;
  onClose: () => void;
}): preact.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: Event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<{ case: { case: JsonRecord } }>("/api/portal/client/cases", {
        method: "POST",
        body: JSON.stringify(formJson(event.currentTarget as HTMLFormElement)),
      });
      await onCreated(value(result.case.case, "id"));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Zahtjev nije otvoren.");
      setBusy(false);
    }
  };

  return (
    <aside class="context-editor">
      <div class="section-heading compact">
        <div>
          <p class="eyebrow">novi zapis</p>
          <h2>Što trebate?</h2>
        </div>
        <Button tone="quiet" type="button" onClick={onClose}>
          Zatvori
        </Button>
      </div>
      <form class="form-stack" onSubmit={submit}>
        <Field label="Vrsta">
          <select name="kind">
            <option value="INCIDENT">Nešto ne radi</option>
            <option value="REQUEST">Trebam pomoć ili informaciju</option>
            <option value="CHANGE">Trebam promjenu</option>
            <option value="ADVISORY">Trebam savjet</option>
          </select>
        </Field>
        <Field label="Sustav, ako je poznat">
          <select name="systemId">
            <option value="">Nisam siguran ili nije vezano uz jedan sustav</option>
            {data.systems.map((system) => (
              <option key={value(system, "id")} value={value(system, "id")}>
                {value(system, "name")}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kratak naslov">
          <input
            name="title"
            required
            maxLength={240}
            placeholder="Primjer: Ne mogu otvoriti poslovni program"
          />
        </Field>
        <Field label="Što se događa?">
          <textarea
            name="description"
            required
            placeholder="Opišite što ste pokušali, kada je počelo i zaustavlja li vas u radu."
          />
        </Field>
        <Field label="Utjecaj na posao">
          <select name="priority" defaultValue="NORMAL">
            <option value="CRITICAL">Rad je zaustavljen ili postoji sigurnosni rizik</option>
            <option value="HIGH">Važan dio rada je otežan</option>
            <option value="NORMAL">Možemo raditi, ali trebamo pomoć</option>
            <option value="PLANNED">Planirana promjena ili pitanje</option>
          </select>
        </Field>
        <FormNotice error={error} />
        <div class="sticky-actions">
          <span />
          <Button tone="primary" type="submit" disabled={busy}>
            {busy ? "Otvaram…" : "Otvori zahtjev"}
          </Button>
        </div>
      </form>
    </aside>
  );
}

function CaseDetail({
  caseId,
  navigate,
  refresh,
}: {
  caseId: string;
  navigate: (href: string) => void;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const [detail, setDetail] = useState<CaseDetailData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = async () => {
    setDetail(await api<CaseDetailData>(`/api/portal/client/cases/${encodeURIComponent(caseId)}`));
  };

  useEffect(() => {
    setError("");
    load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : "Zahtjev nije dostupan."),
    );
  }, [caseId]);

  const comment = async (event: Event) => {
    event.preventDefault();
    setBusy("comment");
    setError("");
    try {
      await api(`/api/portal/client/cases/${encodeURIComponent(caseId)}/events`, {
        method: "POST",
        body: JSON.stringify(formJson(event.currentTarget as HTMLFormElement)),
      });
      (event.currentTarget as HTMLFormElement).reset();
      await Promise.all([load(), refresh()]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Poruka nije poslana.");
    } finally {
      setBusy("");
    }
  };

  const upload = async (event: Event) => {
    event.preventDefault();
    setBusy("file");
    setError("");
    try {
      await api(`/api/portal/client/cases/${encodeURIComponent(caseId)}/attachments`, {
        method: "POST",
        body: new FormData(event.currentTarget as HTMLFormElement),
      });
      (event.currentTarget as HTMLFormElement).reset();
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Prilog nije spremljen.");
    } finally {
      setBusy("");
    }
  };

  if (error && !detail) {
    return (
      <EmptyState
        eyebrow="zahtjev nije dostupan"
        title="Ne možemo otvoriti ovaj zapis."
        description={error}
        action={<Button tone="quiet" onClick={() => navigate("/zahtjevi")}>Natrag na zahtjeve</Button>}
      />
    );
  }
  if (!detail) return <LoadingView label="Učitavam zahtjev…" />;
  const item = detail.case;

  return (
    <div class="page">
      <PageHeader
        eyebrow={caseKindLabels[value(item, "kind")] || value(item, "kind")}
        title={`#${value(item, "case_number")} · ${value(item, "title")}`}
        actions={<Button tone="quiet" onClick={() => navigate("/zahtjevi")}>Natrag na zahtjeve</Button>}
      />
      <div class="case-detail-grid">
        <article class="case-detail">
          <div class="case-facts">
            <StatusPill tone={value(item, "status")}>
              {caseLabels[value(item, "status")] || value(item, "status")}
            </StatusPill>
            <StatusPill tone={value(item, "priority")}>{value(item, "priority")}</StatusPill>
            {value(item, "system_name") ? (
              <StatusPill tone="MONITORED">{value(item, "system_name")}</StatusPill>
            ) : null}
          </div>
          <p class="case-summary">{value(item, "summary")}</p>
          {value(item, "impact") || value(item, "resolution") || value(item, "prevention") ? (
            <div class="resolution-grid">
              <section>
                <h3>Utjecaj</h3>
                <p>{value(item, "impact") || "Nije posebno zabilježen."}</p>
              </section>
              <section>
                <h3>Rješenje</h3>
                <p>{value(item, "resolution") || "Rad je još u tijeku."}</p>
              </section>
              <section>
                <h3>Da se ne ponovi</h3>
                <p>{value(item, "prevention") || "Preporuka slijedi nakon zatvaranja."}</p>
              </section>
            </div>
          ) : null}
          <section class="workspace-section timeline-section">
            <div class="section-heading">
              <div>
                <p class="eyebrow">cijeli trag</p>
                <h2>Vremenska crta</h2>
              </div>
            </div>
            <ol class="timeline">
              {detail.events.map((entry) => (
                <li key={value(entry, "id")}>
                  <div class="timeline__meta">
                    {formatDate(entry.occurred_at, true)} · {value(entry, "actor_name") || "Sustav"}
                  </div>
                  <strong>{value(entry, "event_type")}</strong>
                  <p>{value(entry, "body")}</p>
                </li>
              ))}
            </ol>
          </section>
        </article>
        <aside class="case-actions">
          <Surface>
            <p class="eyebrow">nova informacija</p>
            <form class="form-stack" onSubmit={comment}>
              <Field label="Poruka KompMajstoru">
                <textarea
                  name="body"
                  required
                  placeholder="Dodajte odgovor, novu okolnost ili pitanje."
                />
              </Field>
              <Button tone="primary" type="submit" disabled={Boolean(busy)}>
                {busy === "comment" ? "Šaljem…" : "Pošalji poruku"}
              </Button>
            </form>
          </Surface>
          <Surface>
            <p class="eyebrow">dokaz ili datoteka</p>
            {detail.attachments.length ? (
              <div class="compact-list">
                {detail.attachments.map((attachment) => (
                  <a
                    key={value(attachment, "id")}
                    class="compact-row"
                    href={`/api/portal/files/${encodeURIComponent(value(attachment, "id"))}`}
                  >
                    <span>
                      <strong>{value(attachment, "file_name")}</strong>
                      <small>{formatDate(attachment.created_at, true)}</small>
                    </span>
                    <Icon name="external" />
                  </a>
                ))}
              </div>
            ) : (
              <p class="quiet">Još nema priloga.</p>
            )}
            <form class="form-stack upload-form" onSubmit={upload}>
              <Field label="Dodajte PDF, sliku, XML, DOCX ili XLSX">
                <input name="file" type="file" required />
              </Field>
              <Button tone="quiet" type="submit" disabled={Boolean(busy)}>
                {busy === "file" ? "Prenosim…" : "Prenesi prilog"}
              </Button>
            </form>
          </Surface>
          <FormNotice error={error} />
        </aside>
      </div>
    </div>
  );
}

function CasesPage({
  data,
  path,
  navigate,
  refresh,
}: {
  data: ClientSnapshot;
  path: string;
  navigate: (href: string) => void;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const caseId = path.match(/^\/zahtjevi\/([^/]+)/)?.[1] || "";
  const [filter, setFilter] = useState("OPEN");
  const [creating, setCreating] = useState(
    new URLSearchParams(location.search).get("new") === "1",
  );

  if (caseId) {
    return <CaseDetail caseId={caseId} navigate={navigate} refresh={refresh} />;
  }

  const cases = data.cases.filter((item) => {
    const closed = ["RESOLVED", "CLOSED"].includes(value(item, "status"));
    if (filter === "OPEN") return !closed;
    if (filter === "CLOSED") return closed;
    return true;
  });

  return (
    <div class="page">
      <PageHeader
        eyebrow="jedan zapis kroz cijeli postupak"
        title="Zahtjevi i incidenti"
        description="Od prve prijave do rješenja, poruke, dokazi i odluke ostaju povezani."
        actions={
          <Button tone="primary" icon="plus" onClick={() => setCreating(true)}>
            Prijavi ili zatraži
          </Button>
        }
      />
      <div class={`module-layout ${creating ? "has-editor" : ""}`}>
        <section class="workspace-section">
          <div class="segmented-control" role="group" aria-label="Filtriraj zahtjeve">
            {[
              ["OPEN", "Otvoreni"],
              ["CLOSED", "Riješeni"],
              ["ALL", "Svi"],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                class={filter === key ? "is-active" : ""}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          {cases.length ? (
            <div class="record-table">
              {cases.map((item) => (
                <Link
                  key={value(item, "id")}
                  href={`/zahtjevi/${value(item, "id")}`}
                  onNavigate={navigate}
                  class="record-table-row"
                >
                  <span class="record-number">#{value(item, "case_number")}</span>
                  <span class="record-main">
                    <strong>{value(item, "title")}</strong>
                    <small>
                      {value(item, "system_name") || "Općenito"} · {value(item, "summary")}
                    </small>
                  </span>
                  <StatusPill tone={value(item, "priority")}>{value(item, "priority")}</StatusPill>
                  <StatusPill tone={value(item, "status")}>
                    {caseLabels[value(item, "status")] || value(item, "status")}
                  </StatusPill>
                  <span class="record-date">{formatDate(item.updated_at, true)}</span>
                  <Icon name="arrow" />
                </Link>
              ))}
            </div>
          ) : (
            <EmptyState
              title={filter === "OPEN" ? "Nema otvorenih zahtjeva" : "Nema zapisa u ovom prikazu"}
              description="Novi zahtjev otvara jednu jasnu vremensku crtu do rješenja."
              action={<Button tone="primary" icon="plus" onClick={() => setCreating(true)}>Otvori zahtjev</Button>}
            />
          )}
        </section>
        {creating ? (
          <NewCaseEditor
            data={data}
            onClose={() => setCreating(false)}
            onCreated={async (id) => {
              await refresh();
              navigate(`/zahtjevi/${id}`);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function SystemsPage({ data }: { data: ClientSnapshot }): preact.JSX.Element {
  const roles = ["MANAGED", "MONITORED", "THIRD_PARTY", "UNOWNED"];
  return (
    <div class="page">
      <PageHeader
        eyebrow="što je pod čijom brigom"
        title="Sustavi i odgovornost"
        description="Vidite što KompMajstor vodi, što nadzire i gdje je odgovornost kod treće strane."
      />
      <section class={`status-statement compact tone-${data.overall.status.toLowerCase()}`}>
        <span class="health-orbit large" aria-hidden="true"><i /></span>
        <div>
          <p class="eyebrow">{healthLabels[data.overall.status]}</p>
          <h2>{data.overall.headline}</h2>
          <p>{data.overall.detail}</p>
        </div>
      </section>
      <div class="coverage-map">
        {roles.map((role) => {
          const systems = data.systems.filter((item) => value(item, "coverage_role") === role);
          if (!systems.length) return null;
          return (
            <section class="coverage-group" key={role}>
              <header class="coverage-group__head">
                <div>
                  <p class="eyebrow">{String(systems.length).padStart(2, "0")}</p>
                  <h2>{coverageLabels[role]}</h2>
                </div>
                <p>
                  {role === "MANAGED"
                    ? "KompMajstor vodi promjene, dokumentaciju i redovitu brigu."
                    : role === "MONITORED"
                      ? "KompMajstor prati stanje i reagira kada se pojavi odstupanje."
                      : role === "THIRD_PARTY"
                        ? "Vanjski dobavljač upravlja uslugom, a KM pomaže u procjeni i komunikaciji."
                        : "Odgovornost još nije jasno dodijeljena i treba je razriješiti."}
                </p>
              </header>
              <div class="system-ledger">
                {systems.map((system) => (
                  <article class="system-row" key={value(system, "id")}>
                    <span class={`health-orbit tone-${value(system, "health_status").toLowerCase()}`}><i /></span>
                    <span class="record-main">
                      <strong>{value(system, "name")}</strong>
                      <small>{value(system, "status_summary") || "Nema objavljene napomene."}</small>
                    </span>
                    <span>
                      <small>Dobavljač</small>
                      <strong>{value(system, "provider") || "Nije naveden"}</strong>
                    </span>
                    <StatusPill tone={value(system, "health_status")}>
                      {healthLabels[value(system, "health_status")]}
                    </StatusPill>
                    <span class="record-date">
                      Provjereno {formatDate(system.last_verified_at, true)}
                    </span>
                  </article>
                ))}
              </div>
            </section>
          );
        })}
        {!data.systems.length ? (
          <EmptyState
            title="Sustavi još nisu evidentirani"
            description="KompMajstor će ovdje povezati domene, web, e-poštu, kopije i druge dijelove vaše IT slike."
          />
        ) : null}
      </div>
    </div>
  );
}

function WorkPage({
  data,
  refresh,
}: {
  data: ClientSnapshot;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const [decision, setDecision] = useState<JsonRecord | null>(null);
  const progress = data.work.budget_minutes
    ? Math.min(100, Math.round((data.work.used_minutes / data.work.budget_minutes) * 100))
    : 0;
  return (
    <div class="page">
      <PageHeader
        eyebrow="što je učinjeno i što slijedi"
        title="Rad i troškovi"
        description="Vrijeme, odluke i dokumenti ostaju vezani uz stvarni posao."
      />
      <div class={`module-layout ${decision ? "has-editor" : ""}`}>
        <section class="workspace-section">
          <div class="care-summary">
            <div>
              <span>Evidentirano ovaj mjesec</span>
              <strong>{formatDuration(data.work.used_minutes)}</strong>
            </div>
            <div>
              <span>Preostalo</span>
              <strong>
                {data.work.budget_minutes
                  ? formatDuration(data.work.remaining_minutes)
                  : "Po stvarnom radu"}
              </strong>
            </div>
            {data.work.budget_minutes ? (
              <progress class="progress" max="100" value={progress}>
                {progress}%
              </progress>
            ) : null}
          </div>
          <div class="section-heading">
            <div>
              <p class="eyebrow">dnevnik brige</p>
              <h2>Objavljeni rad</h2>
            </div>
          </div>
          {data.work.entries.length ? (
            <ol class="ledger">
              {data.work.entries.map((entry, index) => (
                <li class="ledger-row" key={value(entry, "id")}>
                  <span class="row-index">{String(index + 1).padStart(2, "0")}</span>
                  <span class="record-main">
                    <strong>{value(entry, "description")}</strong>
                    <small>
                      {formatDate(entry.occurred_on)} ·{" "}
                      {value(entry, "case_title") || value(entry, "project_title") || "Opći rad"}
                    </small>
                  </span>
                  <strong>{formatDuration(entry.minutes)}</strong>
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState
              title="Još nema objavljenih radnih zapisa"
              description="Kada KompMajstor evidentira intervenciju, vidjet ćete datum, opis i utrošeno vrijeme."
            />
          )}
          <div class="section-heading section-heading--spaced">
            <div>
              <p class="eyebrow">dogovor</p>
              <h2>Odluke</h2>
            </div>
          </div>
          <div class="record-table">
            {data.decisions.map((item) => (
              <button
                key={value(item, "id")}
                class="record-table-row"
                type="button"
                onClick={() => value(item, "status") === "PENDING" && setDecision(item)}
              >
                <span class="document-mark"><Icon name="check" /></span>
                <span class="record-main">
                  <strong>{value(item, "title")}</strong>
                  <small>{value(item, "recommendation")}</small>
                </span>
                <StatusPill tone={value(item, "status")}>{value(item, "status")}</StatusPill>
                <span class="record-date">{formatDate(item.due_at)}</span>
                {value(item, "status") === "PENDING" ? <Icon name="arrow" /> : <span />}
              </button>
            ))}
          </div>
        </section>
        {decision ? (
          <DecisionPanel decision={decision} refresh={refresh} onClose={() => setDecision(null)} />
        ) : null}
      </div>
    </div>
  );
}

function PlanPage({ data }: { data: ClientSnapshot }): preact.JSX.Element {
  return (
    <div class="page">
      <PageHeader
        eyebrow="sljedećih 30 · 90 · 365 dana"
        title="Plan"
        description="Projekti, etape i obnove unaprijed, bez neočekivanih rokova."
      />
      <div class="plan-columns">
        <section class="workspace-section">
          <div class="section-heading">
            <div>
              <p class="eyebrow">promjene</p>
              <h2>Projekti</h2>
            </div>
          </div>
          {data.projects.length ? (
            data.projects.map((project) => (
              <article class="project-row" key={value(project, "id")}>
                <header>
                  <div>
                    <h3>{value(project, "title")}</h3>
                    <p>{value(project, "summary")}</p>
                  </div>
                  <StatusPill tone={value(project, "status")}>{value(project, "status")}</StatusPill>
                </header>
                <ol class="milestone-list">
                  {(project.milestones || []).map((milestone: JsonRecord) => (
                    <li key={value(milestone, "id")} data-status={value(milestone, "status")}>
                      <span class="milestone-mark" aria-hidden="true" />
                      <div>
                        <strong>{value(milestone, "title")}</strong>
                        <small>{formatDate(milestone.due_on)}</small>
                      </div>
                      <StatusPill tone={value(milestone, "status")}>
                        {value(milestone, "status")}
                      </StatusPill>
                    </li>
                  ))}
                </ol>
              </article>
            ))
          ) : (
            <EmptyState
              title="Nema aktivnih projekata"
              description="Dogovorene veće promjene i njihove etape bit će prikazane ovdje."
            />
          )}
        </section>
        <aside class="renewal-ledger">
          <div class="section-heading">
            <div>
              <p class="eyebrow">kalendar bez iznenađenja</p>
              <h2>Obnove</h2>
            </div>
          </div>
          {data.renewals.length ? (
            <div class="compact-list">
              {data.renewals.map((renewal) => (
                <article class="renewal-row" key={value(renewal, "id")}>
                  <time dateTime={value(renewal, "due_on")}>
                    {formatDate(renewal.due_on)}
                  </time>
                  <strong>{value(renewal, "title")}</strong>
                  <span>{value(renewal, "system_name") || "Opća obnova"}</span>
                  <div>
                    <StatusPill tone={value(renewal, "status")}>
                      {value(renewal, "status")}
                    </StatusPill>
                    <strong>
                      {formatMoney(renewal.estimated_cents, value(renewal, "currency") || "EUR")}
                    </strong>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p class="quiet">Nema evidentiranih obnova.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

function DocumentsPage({ data }: { data: ClientSnapshot }): preact.JSX.Element {
  return (
    <div class="page">
      <PageHeader
        eyebrow="dokazi, dogovori i primopredaja"
        title="Dokumenti"
        description="Ponude, računi, izvještaji i dogovori ostaju dostupni bez traženja po e-pošti."
      />
      <section class="workspace-section">
        {data.documents.length ? (
          <div class="document-ledger">
            {data.documents.map((document) => {
              const href = value(document, "file_name")
                ? `/api/portal/files/${encodeURIComponent(value(document, "id"))}`
                : value(document, "external_url");
              return (
                <a
                  key={value(document, "id")}
                  class="document-row"
                  href={href || undefined}
                  target={value(document, "external_url") ? "_blank" : undefined}
                  rel={value(document, "external_url") ? "noreferrer" : undefined}
                >
                  <span class="document-kind">
                    {documentLabels[value(document, "kind")] || value(document, "kind")}
                  </span>
                  <span class="record-main">
                    <strong>{value(document, "title")}</strong>
                    <small>
                      {formatDate(document.issued_on || document.created_at)}
                      {document.due_on ? ` · rok ${formatDate(document.due_on)}` : ""}
                    </small>
                  </span>
                  <span>
                    <small>Iznos</small>
                    <strong>
                      {document.total_cents === null || document.total_cents === undefined
                        ? "Nije navedeno"
                        : formatMoney(document.total_cents, value(document, "currency") || "EUR")}
                    </strong>
                  </span>
                  {value(document, "payment_status") !== "NOT_APPLICABLE" ? (
                    <StatusPill tone={value(document, "payment_status")}>
                      {value(document, "payment_status")}
                    </StatusPill>
                  ) : (
                    <span />
                  )}
                  <Icon name="external" />
                </a>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="Još nema objavljenih dokumenata"
            description="Kada KM objavi ponudu, račun, izvještaj ili tehnički dokument, bit će dostupan ovdje."
          />
        )}
      </section>
    </div>
  );
}

function ClientWorkspace({
  session,
  data,
  path,
  navigate,
  refresh,
  logout,
}: {
  session: SessionPayload;
  data: ClientSnapshot;
  path: string;
  navigate: (href: string) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}): preact.JSX.Element {
  const nav = useMemo(
    () => [
      { href: "/", label: "Pregled", icon: "home" as const },
      {
        href: "/zahtjevi",
        label: "Zahtjevi",
        icon: "cases" as const,
        badge: data.attention.filter((item) => value(item, "attention_type") === "CASE").length,
      },
      { href: "/sustavi", label: "Sustavi", icon: "systems" as const },
      { href: "/rad", label: "Rad i troškovi", icon: "work" as const },
      { href: "/plan", label: "Plan", icon: "plan" as const },
      { href: "/dokumenti", label: "Dokumenti", icon: "documents" as const },
    ],
    [data],
  );

  let content: preact.JSX.Element;
  if (path.startsWith("/zahtjevi")) {
    content = <CasesPage data={data} path={path} navigate={navigate} refresh={refresh} />;
  } else if (path.startsWith("/sustavi")) {
    content = <SystemsPage data={data} />;
  } else if (path.startsWith("/rad")) {
    content = <WorkPage data={data} refresh={refresh} />;
  } else if (path.startsWith("/plan")) {
    content = <PlanPage data={data} />;
  } else if (path.startsWith("/dokumenti")) {
    content = <DocumentsPage data={data} />;
  } else {
    content = <OverviewPage data={data} navigate={navigate} refresh={refresh} />;
  }

  return (
    <AppShell
      brand="Moj KompMajstor"
      context={session.organization.name}
      nav={nav}
      currentPath={path}
      onNavigate={navigate}
      actions={
        <div class="account-actions">
          <span>
            <strong>{session.user.name}</strong>
            <small>{session.user.email}</small>
          </span>
          <Button tone="quiet" onClick={logout}>Odjava</Button>
        </div>
      }
      footer={
        <>
          <p>Vaš sadržaj ostaje vaš.</p>
          <small>KompMajstor vodi operativni trag.</small>
        </>
      }
    >
      {content}
    </AppShell>
  );
}

export function ClientApp({
  path,
  navigate,
}: {
  path: string;
  navigate: (href: string) => void;
}): preact.JSX.Element {
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [data, setData] = useState<ClientSnapshot | null>(null);
  const [loading, setLoading] = useState(path !== "/prijava/potvrda");
  const [error, setError] = useState("");

  const load = async () => {
    setError("");
    const nextSession = await api<SessionPayload>("/api/portal/session");
    const nextData = await api<ClientSnapshot>("/api/portal/client/bootstrap");
    setSession(nextSession);
    setData(nextData);
    setLoading(false);
  };

  useEffect(() => {
    if (path.startsWith("/prijava/potvrda")) {
      setLoading(false);
      return;
    }
    setLoading(true);
    load().catch((caught) => {
      if (caught instanceof ApiError && caught.status === 401) {
        setSession(null);
        setData(null);
        setLoading(false);
        return;
      }
      setError(caught instanceof Error ? caught.message : "Portal nije dostupan.");
      setLoading(false);
    });
  }, []);

  if (path.startsWith("/prijava/potvrda")) {
    return <ConfirmationView navigate={navigate} onAuthenticated={load} />;
  }
  if (loading) return <LoadingView />;
  if (error) {
    return (
      <main class="fatal-state" id="main-content">
        <p class="eyebrow">portal nije dostupan</p>
        <h1>Ovaj prikaz trenutačno nije dostupan.</h1>
        <p>{error}</p>
        <div class="button-cluster">
          <Button tone="primary" onClick={() => location.reload()}>Pokušaj ponovno</Button>
          <a class="button button--quiet" href="mailto:info@kompmajstor.eu">Pišite KompMajstoru</a>
        </div>
      </main>
    );
  }
  if (!session || !data) return <LoginView />;

  const logout = async () => {
    await api("/api/portal/logout", { method: "POST", body: "{}" }).catch(() => null);
    setSession(null);
    setData(null);
    navigate("/");
  };

  return (
    <ClientWorkspace
      session={session}
      data={data}
      path={path}
      navigate={navigate}
      refresh={load}
      logout={logout}
    />
  );
}
