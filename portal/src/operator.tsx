import { useEffect, useMemo, useState } from "preact/hooks";

import { ApiError, api, formJson } from "./api";
import type {
  ClientSnapshot,
  EmailBlock,
  JsonRecord,
  MailThreadDetail,
  OperatorDashboard,
  OperatorSnapshot,
} from "./types";
import {
  AppShell,
  Button,
  EmptyState,
  Field,
  Icon,
  Link,
  PageHeader,
  StatusPill,
  Surface,
} from "./ui";

const caseLabels: Record<string, string> = {
  RECEIVED: "Zaprimljeno",
  TRIAGE: "Procjena",
  SCHEDULED: "Planirano",
  ACTIVE: "U radu",
  WAITING_CLIENT: "Čeka klijenta",
  MONITORING: "Praćenje",
  RESOLVED: "Riješeno",
  CLOSED: "Zatvoreno",
};

const healthLabels: Record<string, string> = {
  HEALTHY: "Uredno",
  DEGRADED: "Otežano",
  OUTAGE: "Prekid",
  UNKNOWN: "Nije potvrđeno",
};

const coverageLabels: Record<string, string> = {
  MANAGED: "KompMajstor upravlja",
  MONITORED: "KompMajstor nadzire",
  THIRD_PARTY: "Treća strana",
  UNOWNED: "Bez vlasnika",
};

const threadLabels: Record<string, string> = {
  OPEN: "Otvoreno",
  WAITING_CLIENT: "Čeka klijenta",
  WAITING_KM: "Čeka KM",
  CLOSED: "Zatvoreno",
};

function value(record: JsonRecord | null | undefined, key: string): string {
  const current = record?.[key];
  return current === null || current === undefined ? "" : String(current);
}

function numberValue(record: JsonRecord | null | undefined, key: string): number {
  const parsed = Number(record?.[key]);
  return Number.isFinite(parsed) ? parsed : 0;
}

function date(valueToFormat: unknown, includeTime = false): string {
  if (!valueToFormat) return "Nije određeno";
  const parsed = new Date(String(valueToFormat));
  if (Number.isNaN(parsed.getTime())) return String(valueToFormat);
  return new Intl.DateTimeFormat("hr-HR", {
    dateStyle: "medium",
    ...(includeTime ? { timeStyle: "short" } : {}),
  }).format(parsed);
}

function money(cents: unknown, currency = "EUR"): string {
  const amount = Number(cents);
  if (!Number.isFinite(amount)) return "";
  return new Intl.NumberFormat("hr-HR", {
    style: "currency",
    currency,
  }).format(amount / 100);
}

function uid(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function blocksFromDraft(draft?: JsonRecord): EmailBlock[] {
  if (!draft) return [{ id: uid("block"), type: "paragraph", text: "" }];
  try {
    const parsed = JSON.parse(value(draft, "blocks_json"));
    if (!Array.isArray(parsed) || !parsed.length) {
      return [{ id: uid("block"), type: "paragraph", text: "" }];
    }
    return parsed.map((block) => ({
      ...block,
      id: typeof block?.id === "string" && block.id ? block.id : uid("block"),
    })) as EmailBlock[];
  } catch {
    return [{ id: uid("block"), type: "paragraph", text: value(draft, "body_text") }];
  }
}

function FormMessage({ message, error }: { message?: string; error?: string }): preact.JSX.Element | null {
  if (!message && !error) return null;
  return (
    <p class={`form-message ${error ? "is-error" : "is-success"}`} role="status">
      {error || message}
    </p>
  );
}

function MetricStrip({ dashboard }: { dashboard: OperatorDashboard }): preact.JSX.Element {
  const metrics = [
    ["Klijenti", dashboard.summary.clients, "clients"],
    ["Aktivni zahtjevi", dashboard.summary.activeCases, "cases"],
    ["Sustavi za provjeru", dashboard.summary.systemsAttention, "systems"],
    ["Poruke za odgovor", dashboard.summary.awaitingReply, "mail"],
  ] as const;
  return (
    <div class="metric-strip" aria-label="Operativni sažetak">
      {metrics.map(([label, count, icon]) => (
        <div class="metric">
          <Icon name={icon} />
          <span>{label}</span>
          <strong>{count}</strong>
        </div>
      ))}
    </div>
  );
}

function DashboardPage({
  dashboard,
  navigate,
}: {
  dashboard: OperatorDashboard;
  navigate: (href: string) => void;
}): preact.JSX.Element {
  const attentionCases = dashboard.cases
    .filter((item) => !["RESOLVED", "CLOSED"].includes(value(item, "status")))
    .slice(0, 7);
  const attentionSystems = dashboard.systems
    .filter((item) => value(item, "health_status") !== "HEALTHY")
    .slice(0, 6);
  const awaiting = dashboard.threads
    .filter((item) => value(item, "status") === "WAITING_KM")
    .slice(0, 5);
  return (
    <div class="page">
      <PageHeader
        eyebrow="KM operativa"
        title="Operativni pregled"
        description="Sve što traži odluku, odgovor ili provjeru, bez prolaska kroz svakog klijenta."
        actions={
          <>
            <Button tone="secondary" icon="mail" onClick={() => navigate("/km/korespondencija?compose=1")}>
              Nova poruka
            </Button>
            <Button tone="primary" icon="plus" onClick={() => navigate("/km/klijenti?new=1")}>
              Novi klijent
            </Button>
          </>
        }
      />
      <MetricStrip dashboard={dashboard} />
      <div class="dashboard-grid">
        <section class="workspace-section dashboard-main">
          <div class="section-heading">
            <div>
              <p class="eyebrow">prioriteti</p>
              <h2>Treba vašu pažnju</h2>
            </div>
            <span>{attentionCases.length + awaiting.length}</span>
          </div>
          {!attentionCases.length && !awaiting.length ? (
            <EmptyState
              title="Ništa vas ne čeka"
              description="Nema aktivnih zahtjeva ni neodgovorenih poruka."
            />
          ) : (
            <div class="work-queue">
              {awaiting.map((thread) => (
                <button
                  class="queue-row"
                  type="button"
                  onClick={() => navigate(`/km/korespondencija/${value(thread, "id")}`)}
                >
                  <span class="queue-icon tone-warning"><Icon name="mail" /></span>
                  <span class="queue-copy">
                    <strong>{value(thread, "subject")}</strong>
                    <span>{value(thread, "organization_name")} · čeka odgovor</span>
                  </span>
                  <Icon name="arrow" />
                </button>
              ))}
              {attentionCases.map((item) => (
                <button
                  class="queue-row"
                  type="button"
                  onClick={() =>
                    navigate(
                      `/km/klijenti/${value(item, "organization_id")}/zahtjevi?case=${value(item, "id")}`,
                    )
                  }
                >
                  <span class={`queue-icon tone-${value(item, "priority").toLowerCase()}`}>
                    <Icon name={value(item, "priority") === "CRITICAL" ? "alert" : "cases"} />
                  </span>
                  <span class="queue-copy">
                    <strong>#{value(item, "case_number")} · {value(item, "title")}</strong>
                    <span>{value(item, "organization_name")} · {caseLabels[value(item, "status")]}</span>
                  </span>
                  <Icon name="arrow" />
                </button>
              ))}
            </div>
          )}
        </section>
        <aside class="dashboard-side">
          <Surface>
            <div class="section-heading compact">
              <div><p class="eyebrow">nadzor</p><h2>Sustavi za provjeru</h2></div>
            </div>
            <div class="compact-list">
              {attentionSystems.length ? attentionSystems.map((system) => (
                <Link
                  href={`/km/klijenti/${value(system, "organization_id")}/sustavi`}
                  onNavigate={navigate}
                  class="compact-row"
                >
                  <span class={`health-dot tone-${value(system, "health_status").toLowerCase()}`} />
                  <span><strong>{value(system, "name")}</strong><small>{value(system, "organization_name")}</small></span>
                  <StatusPill tone={value(system, "health_status")}>
                    {healthLabels[value(system, "health_status")]}
                  </StatusPill>
                </Link>
              )) : <p class="quiet">Svi objavljeni sustavi su potvrđeni.</p>}
            </div>
          </Surface>
          <Surface>
            <div class="section-heading compact">
              <div><p class="eyebrow">rokovi</p><h2>Sljedeće obnove</h2></div>
            </div>
            <div class="compact-list">
              {dashboard.renewals.slice(0, 5).map((renewal) => (
                <Link
                  href={`/km/klijenti/${value(renewal, "organization_id")}/plan`}
                  onNavigate={navigate}
                  class="compact-row"
                >
                  <span class="date-tile"><strong>{new Date(value(renewal, "due_on")).getDate()}</strong><small>{date(value(renewal, "due_on")).split(".")[1] || ""}</small></span>
                  <span><strong>{value(renewal, "title")}</strong><small>{value(renewal, "organization_name")}</small></span>
                </Link>
              ))}
            </div>
          </Surface>
        </aside>
      </div>
      <section class="workspace-section">
        <div class="section-heading">
          <div><p class="eyebrow">portfelj</p><h2>Klijenti</h2></div>
          <Link href="/km/klijenti" onNavigate={navigate} class="text-link">Svi klijenti <Icon name="arrow" /></Link>
        </div>
        <div class="client-ledger">
          {dashboard.organizations.slice(0, 8).map((organization) => (
            <Link
              href={`/km/klijenti/${value(organization, "id")}`}
              onNavigate={navigate}
              class="client-ledger-row"
            >
              <span class="client-monogram">{value(organization, "name").slice(0, 2).toUpperCase()}</span>
              <span class="client-ledger-copy">
                <strong>{value(organization, "name")}</strong>
                <small>{value(organization, "primary_contact_name")} · {value(organization, "primary_contact_email")}</small>
              </span>
              <span class="client-ledger-facts">
                <span>{numberValue(organization, "open_cases")} aktivno</span>
                <span>{numberValue(organization, "systems_attention")} za provjeru</span>
              </span>
              <Icon name="arrow" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

function ClientOnboarding({
  onCreated,
}: {
  onCreated: (organizationId: string) => Promise<void>;
}): preact.JSX.Element {
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [values, setValues] = useState<Record<string, string | boolean>>({
    name: "",
    slug: "",
    legalName: "",
    primaryContactName: "",
    primaryContactEmail: "",
    serviceModel: "HOURLY",
    monthlyBudgetMinutes: "0",
    rolloverMinutes: "0",
    nextReviewAt: "",
    operatorNote: "",
    publicStatusEnabled: false,
    systemName: "",
    systemKind: "WEBSITE",
    systemCoverageRole: "MANAGED",
    systemProvider: "",
    systemPublicVisible: false,
  });
  const update = (key: string, next: string | boolean) => {
    setValues((current) => ({ ...current, [key]: next }));
  };
  const generateSlug = (name: string) =>
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/đ/g, "d")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

  const submit = async (event: Event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const created = await api<{ organizationId: string }>(
        "/api/portal/km/organizations",
        {
          method: "POST",
          body: JSON.stringify({
            name: values.name,
            slug: values.slug,
            legalName: values.legalName,
            primaryContactName: values.primaryContactName,
            primaryContactEmail: values.primaryContactEmail,
            serviceModel: values.serviceModel,
            monthlyBudgetMinutes: values.monthlyBudgetMinutes,
            rolloverMinutes: values.rolloverMinutes,
            nextReviewAt: values.nextReviewAt,
            operatorNote: values.operatorNote,
            publicStatusEnabled: values.publicStatusEnabled,
          }),
        },
      );
      if (values.systemName) {
        await api("/api/portal/km/systems", {
          method: "POST",
          body: JSON.stringify({
            organizationId: created.organizationId,
            name: values.systemName,
            kind: values.systemKind,
            coverageRole: values.systemCoverageRole,
            provider: values.systemProvider,
            publicVisible: values.systemPublicVisible,
            clientVisible: true,
          }),
        });
      }
      await onCreated(created.organizationId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Klijent nije dodan.");
      setBusy(false);
    }
  };
  return (
    <form class="guided-form" onSubmit={submit}>
      <ol class="form-steps" aria-label="Koraci">
        {["Klijent", "Suradnja", "Prvi sustav"].map((label, index) => (
          <li class={step === index + 1 ? "is-current" : step > index + 1 ? "is-done" : ""}>
            <span>{step > index + 1 ? "✓" : index + 1}</span>{label}
          </li>
        ))}
      </ol>
      {step === 1 ? (
        <div class="form-section">
          <div class="form-section__head"><h2>Osnovni podaci</h2><p>Kontaktna adresa postaje siguran korisnički račun bez lozinke.</p></div>
          <div class="form-grid">
            <Field label="Naziv klijenta">
              <input
                required
                value={String(values.name)}
                onInput={(event) => {
                  const name = (event.currentTarget as HTMLInputElement).value;
                  update("name", name);
                  if (!slugEdited) update("slug", generateSlug(name));
                }}
              />
            </Field>
            <Field label="Oznaka u URL-u" hint="Ostaje trajna nakon stvaranja.">
              <input
                required
                pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                value={String(values.slug)}
                onInput={(event) => {
                  setSlugEdited(true);
                  update("slug", (event.currentTarget as HTMLInputElement).value);
                }}
              />
            </Field>
            <Field label="Puni pravni naziv"><input value={String(values.legalName)} onInput={(event) => update("legalName", (event.currentTarget as HTMLInputElement).value)} /></Field>
            <Field label="Kontakt osoba"><input required value={String(values.primaryContactName)} onInput={(event) => update("primaryContactName", (event.currentTarget as HTMLInputElement).value)} /></Field>
            <Field label="Kontaktna e-adresa"><input type="email" required value={String(values.primaryContactEmail)} onInput={(event) => update("primaryContactEmail", (event.currentTarget as HTMLInputElement).value)} /></Field>
          </div>
        </div>
      ) : null}
      {step === 2 ? (
        <div class="form-section">
          <div class="form-section__head"><h2>Model suradnje</h2><p>Postavite okvir koji će klijent vidjeti u radu i troškovima.</p></div>
          <div class="form-grid">
            <Field label="Model suradnje">
              <select value={String(values.serviceModel)} onChange={(event) => update("serviceModel", (event.currentTarget as HTMLSelectElement).value)}>
                <option value="HOURLY">Po satu</option>
                <option value="MONTHLY">Mjesečno održavanje</option>
                <option value="PROJECT">Projekt</option>
              </select>
            </Field>
            <Field label="Mjesečni fond, minute"><input type="number" min="0" step="15" value={String(values.monthlyBudgetMinutes)} onInput={(event) => update("monthlyBudgetMinutes", (event.currentTarget as HTMLInputElement).value)} /></Field>
            <Field label="Prenesene minute"><input type="number" min="0" step="15" value={String(values.rolloverMinutes)} onInput={(event) => update("rolloverMinutes", (event.currentTarget as HTMLInputElement).value)} /></Field>
            <Field label="Sljedeći pregled"><input type="date" value={String(values.nextReviewAt)} onInput={(event) => update("nextReviewAt", (event.currentTarget as HTMLInputElement).value)} /></Field>
            <Field label="Interna napomena"><textarea value={String(values.operatorNote)} onInput={(event) => update("operatorNote", (event.currentTarget as HTMLTextAreaElement).value)} /></Field>
            <label class="toggle-row"><input type="checkbox" checked={Boolean(values.publicStatusEnabled)} onChange={(event) => update("publicStatusEnabled", (event.currentTarget as HTMLInputElement).checked)} /><span><strong>Pripremi javni status</strong><small>Ostaje prazan dok ne odaberete javne sustave.</small></span></label>
          </div>
        </div>
      ) : null}
      {step === 3 ? (
        <div class="form-section">
          <div class="form-section__head"><h2>Prvi sustav</h2><p>Neobavezno. Sustave kasnije možete dodavati iz klijentova radnog prostora.</p></div>
          <div class="form-grid">
            <Field label="Naziv sustava"><input value={String(values.systemName)} onInput={(event) => update("systemName", (event.currentTarget as HTMLInputElement).value)} placeholder="npr. primjer.hr" /></Field>
            <Field label="Vrsta">
              <select value={String(values.systemKind)} onChange={(event) => update("systemKind", (event.currentTarget as HTMLSelectElement).value)}>
                <option value="WEBSITE">Web stranica</option>
                <option value="DOMAIN">Domena i DNS</option>
                <option value="EMAIL">Poslovna e-pošta</option>
                <option value="BACKUP">Sigurnosne kopije</option>
                <option value="NETWORK">Mreža</option>
                <option value="DEVICE">Uređaji</option>
                <option value="SAAS">Vanjska aplikacija</option>
                <option value="OTHER">Ostalo</option>
              </select>
            </Field>
            <Field label="Odgovornost">
              <select value={String(values.systemCoverageRole)} onChange={(event) => update("systemCoverageRole", (event.currentTarget as HTMLSelectElement).value)}>
                {Object.entries(coverageLabels).map(([key, label]) => <option value={key}>{label}</option>)}
              </select>
            </Field>
            <Field label="Dobavljač"><input value={String(values.systemProvider)} onInput={(event) => update("systemProvider", (event.currentTarget as HTMLInputElement).value)} /></Field>
            <label class="toggle-row"><input type="checkbox" checked={Boolean(values.systemPublicVisible)} onChange={(event) => update("systemPublicVisible", (event.currentTarget as HTMLInputElement).checked)} /><span><strong>Prikaži na javnom statusu</strong><small>Samo ako je javna statusna stranica uključena.</small></span></label>
          </div>
        </div>
      ) : null}
      <FormMessage error={error} />
      <div class="sticky-actions">
        {step > 1 ? <Button type="button" tone="quiet" onClick={() => setStep(step - 1)}>Natrag</Button> : <span />}
        {step < 3 ? (
          <Button type="button" tone="primary" onClick={() => setStep(step + 1)}>Nastavi</Button>
        ) : (
          <Button type="submit" tone="primary" disabled={busy}>{busy ? "Dodajem…" : "Dodaj klijenta"}</Button>
        )}
      </div>
    </form>
  );
}

function ClientsPage({
  dashboard,
  navigate,
  refresh,
}: {
  dashboard: OperatorDashboard;
  navigate: (href: string) => void;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const [search, setSearch] = useState("");
  const creating = new URLSearchParams(location.search).get("new") === "1";
  const [showCreate, setShowCreate] = useState(creating || dashboard.organizations.length === 0);
  const filtered = dashboard.organizations.filter((organization) =>
    [value(organization, "name"), value(organization, "primary_contact_email")]
      .join(" ")
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  return (
    <div class="page">
      <PageHeader
        eyebrow="odnosi"
        title="Klijenti"
        description="Jedno mjesto za stanje, odgovornosti, komunikaciju, dokumente i odluke svakog klijenta."
        actions={<Button tone="primary" icon="plus" onClick={() => setShowCreate((current) => !current)}>Novi klijent</Button>}
      />
      {showCreate ? (
        <Surface class="onboarding-surface">
          <div class="section-heading">
            <div><p class="eyebrow">novi odnos</p><h2>Dodajte klijenta</h2></div>
            {dashboard.organizations.length ? <Button tone="quiet" type="button" onClick={() => setShowCreate(false)}>Zatvori</Button> : null}
          </div>
          <ClientOnboarding
            onCreated={async (id) => {
              await refresh();
              navigate(`/km/klijenti/${id}`);
            }}
          />
        </Surface>
      ) : null}
      {dashboard.organizations.length ? (
        <section class="workspace-section">
          <div class="toolbar">
            <label class="search-field"><Icon name="search" /><span class="sr-only">Pretraži klijente</span><input value={search} onInput={(event) => setSearch((event.currentTarget as HTMLInputElement).value)} placeholder="Naziv ili e-adresa" /></label>
            <span class="toolbar-count">{filtered.length} klijenata</span>
          </div>
          <div class="client-table" role="table" aria-label="Klijenti">
            {filtered.map((organization) => (
              <Link
                href={`/km/klijenti/${value(organization, "id")}`}
                onNavigate={navigate}
                class="client-table-row"
                role="row"
              >
                <span class="client-monogram">{value(organization, "name").slice(0, 2).toUpperCase()}</span>
                <span class="client-table-main"><strong>{value(organization, "name")}</strong><small>{value(organization, "primary_contact_name")} · {value(organization, "primary_contact_email")}</small></span>
                <span><small>Model</small><strong>{value(organization, "service_model")}</strong></span>
                <span><small>Aktivno</small><strong>{numberValue(organization, "open_cases")}</strong></span>
                <span><small>Sustavi</small><strong>{numberValue(organization, "systems_attention")} za provjeru</strong></span>
                <Icon name="arrow" />
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function GlobalCasesPage({
  dashboard,
  navigate,
}: {
  dashboard: OperatorDashboard;
  navigate: (href: string) => void;
}): preact.JSX.Element {
  const [filter, setFilter] = useState("ACTIVE");
  const items = dashboard.cases.filter((item) =>
    filter === "ALL"
      ? true
      : filter === "ACTIVE"
        ? !["RESOLVED", "CLOSED"].includes(value(item, "status"))
        : value(item, "status") === filter,
  );
  return (
    <div class="page">
      <PageHeader eyebrow="radni red" title="Zahtjevi" description="Svi incidenti, promjene i zahtjevi preko klijenata." />
      <div class="segmented-control" role="group" aria-label="Filtriraj zahtjeve">
        {[["ACTIVE", "Aktivni"], ["WAITING_CLIENT", "Čekaju klijenta"], ["RESOLVED", "Riješeni"], ["ALL", "Svi"]].map(([key, label]) => (
          <button type="button" class={filter === key ? "is-active" : ""} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </div>
      <section class="workspace-section">
        <div class="record-table">
          {items.map((item) => (
            <button class="record-table-row" type="button" onClick={() => navigate(`/km/klijenti/${value(item, "organization_id")}/zahtjevi?case=${value(item, "id")}`)}>
              <span class="record-number">#{value(item, "case_number")}</span>
              <span class="record-main"><strong>{value(item, "title")}</strong><small>{value(item, "organization_name")} · {value(item, "system_name") || "Općenito"}</small></span>
              <StatusPill tone={value(item, "priority")}>{value(item, "priority")}</StatusPill>
              <StatusPill tone={value(item, "status")}>{caseLabels[value(item, "status")]}</StatusPill>
              <span class="record-date">{date(item.updated_at, true)}</span>
              <Icon name="arrow" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function GlobalSystemsPage({
  dashboard,
  navigate,
}: {
  dashboard: OperatorDashboard;
  navigate: (href: string) => void;
}): preact.JSX.Element {
  const [filter, setFilter] = useState("ALL");
  const items = dashboard.systems.filter((item) =>
    filter === "ALL" ? true : value(item, "health_status") === filter,
  );
  return (
    <div class="page">
      <PageHeader eyebrow="pokrivenost" title="Sustavi" description="Odgovornost, provjera i javna vidljivost svih klijentskih sustava." />
      <div class="segmented-control" role="group" aria-label="Filtriraj sustave">
        {[["ALL", "Svi"], ["OUTAGE", "Prekid"], ["DEGRADED", "Otežano"], ["UNKNOWN", "Nepotvrđeno"], ["HEALTHY", "Uredno"]].map(([key, label]) => (
          <button type="button" class={filter === key ? "is-active" : ""} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </div>
      <section class="workspace-section">
        <div class="record-table">
          {items.map((item) => (
            <button class="record-table-row" type="button" onClick={() => navigate(`/km/klijenti/${value(item, "organization_id")}/sustavi?system=${value(item, "id")}`)}>
              <span class={`health-orbit tone-${value(item, "health_status").toLowerCase()}`}><i /></span>
              <span class="record-main"><strong>{value(item, "name")}</strong><small>{value(item, "organization_name")} · {coverageLabels[value(item, "coverage_role")]}</small></span>
              <span><small>Dobavljač</small><strong>{value(item, "provider") || "Nije naveden"}</strong></span>
              <StatusPill tone={value(item, "health_status")}>{healthLabels[value(item, "health_status")]}</StatusPill>
              <span class="record-date">{date(item.last_verified_at, true)}</span>
              <Icon name="arrow" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function GlobalDocumentsPage({
  dashboard,
  navigate,
}: {
  dashboard: OperatorDashboard;
  navigate: (href: string) => void;
}): preact.JSX.Element {
  return (
    <div class="page">
      <PageHeader eyebrow="evidencija" title="Dokumenti" description="Ponude, računi, izvještaji i ugovori povezani s klijentima." />
      <section class="workspace-section">
        <div class="record-table">
          {dashboard.documents.map((item) => (
            <Link href={`/km/klijenti/${value(item, "organization_id")}/dokumenti`} onNavigate={navigate} class="record-table-row">
              <span class="document-mark"><Icon name="documents" /></span>
              <span class="record-main"><strong>{value(item, "title")}</strong><small>{value(item, "organization_name")} · {value(item, "kind")}</small></span>
              <span><small>Iznos</small><strong>{money(item.total_cents, value(item, "currency") || "EUR") || "—"}</strong></span>
              <StatusPill tone={value(item, "payment_status")}>{value(item, "payment_status")}</StatusPill>
              <span class="record-date">{date(item.issued_on || item.created_at)}</span>
              <Icon name="arrow" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

function ClientOverview({ data, navigate }: { data: ClientSnapshot; navigate: (href: string) => void }): preact.JSX.Element {
  const activeCases = data.cases.filter((item) => !["RESOLVED", "CLOSED"].includes(value(item, "status")));
  return (
    <div class="client-overview-grid">
      <section class="workspace-section">
        <div class={`client-status-line tone-${data.overall.status.toLowerCase()}`}>
          <span class="health-orbit"><i /></span>
          <div><p class="eyebrow">{healthLabels[data.overall.status] || data.overall.status}</p><h2>{data.overall.headline}</h2><p>{data.overall.detail}</p></div>
          <small>Posljednja potvrda {date(data.overall.lastVerifiedAt, true)}</small>
        </div>
        <div class="section-heading"><div><p class="eyebrow">prioriteti</p><h2>Pažnja</h2></div><span>{data.attention.length}</span></div>
        <div class="work-queue">
          {data.attention.slice(0, 6).map((item) => (
            <button class="queue-row" type="button" onClick={() => navigate(`/km/klijenti/${value(data.organization, "id")}/${value(item, "attention_type") === "CASE" ? "zahtjevi" : "plan"}`)}>
              <span class="queue-icon tone-warning"><Icon name={value(item, "attention_type") === "DECISION" ? "check" : "alert"} /></span>
              <span class="queue-copy"><strong>{value(item, "title")}</strong><span>{value(item, "summary")}</span></span>
              <Icon name="arrow" />
            </button>
          ))}
          {!data.attention.length ? <p class="quiet">Ništa ne čeka klijenta.</p> : null}
        </div>
      </section>
      <aside class="client-overview-side">
        <Surface>
          <p class="eyebrow">odnos</p>
          <dl class="fact-list">
            <div><dt>Model</dt><dd>{value(data.organization, "service_model")}</dd></div>
            <div><dt>Kontakt</dt><dd>{value(data.organization, "primary_contact_name")}</dd></div>
            <div><dt>Mjesečno</dt><dd>{Math.round(numberValue(data.work, "remaining_minutes") / 60 * 10) / 10} h preostalo</dd></div>
            <div><dt>Sljedeći pregled</dt><dd>{date(data.organization.next_review_at)}</dd></div>
          </dl>
        </Surface>
        <Surface>
          <div class="section-heading compact"><div><p class="eyebrow">u radu</p><h2>{activeCases.length} aktivno</h2></div></div>
          <div class="compact-list">
            {activeCases.slice(0, 4).map((item) => (
              <button class="compact-row" type="button" onClick={() => navigate(`/km/klijenti/${value(data.organization, "id")}/zahtjevi?case=${value(item, "id")}`)}>
                <span><strong>#{value(item, "case_number")} {value(item, "title")}</strong><small>{caseLabels[value(item, "status")]}</small></span>
                <Icon name="arrow" />
              </button>
            ))}
          </div>
        </Surface>
      </aside>
    </div>
  );
}

function ClientSettings({
  data,
  refresh,
}: {
  data: ClientSnapshot;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const organization = data.organization;
  const submit = async (event: Event) => {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const form = event.currentTarget as HTMLFormElement;
      await api(`/api/portal/km/organizations/${value(organization, "id")}`, {
        method: "PATCH",
        body: JSON.stringify(formJson(form)),
      });
      await refresh();
      setMessage("Podaci o klijentu su spremljeni.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Promjene nisu spremljene.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Surface class="editor-surface">
      <div class="section-heading"><div><p class="eyebrow">postavke</p><h2>Podaci o klijentu</h2></div></div>
      <form class="form-stack" onSubmit={submit}>
        <div class="form-grid">
          <Field label="Naziv klijenta"><input name="name" required value={value(organization, "name")} /></Field>
          <Field label="Trajna URL oznaka" hint="Promjena nije dopuštena jer bi prekinula postojeće poveznice."><input value={value(organization, "slug")} disabled /></Field>
          <Field label="Puni pravni naziv"><input name="legalName" value={value(organization, "legal_name")} /></Field>
          <Field label="Kontakt osoba"><input name="primaryContactName" required value={value(organization, "primary_contact_name")} /></Field>
          <Field label="Kontaktna e-adresa"><input name="primaryContactEmail" type="email" required value={value(organization, "primary_contact_email")} /></Field>
          <Field label="Status odnosa">
            <select name="status" value={value(organization, "status")}>
              <option value="ACTIVE">Aktivan</option>
              <option value="PAUSED">Pauziran</option>
              <option value="ARCHIVED">Arhiviran</option>
            </select>
          </Field>
          <Field label="Model suradnje">
            <select name="serviceModel" value={value(organization, "service_model")}>
              <option value="HOURLY">Po satu</option>
              <option value="MONTHLY">Mjesečno održavanje</option>
              <option value="PROJECT">Projekt</option>
            </select>
          </Field>
          <Field label="Mjesečni fond, minute"><input name="monthlyBudgetMinutes" type="number" min="0" step="15" value={value(organization, "monthly_budget_minutes")} /></Field>
          <Field label="Prenesene minute"><input name="rolloverMinutes" type="number" min="0" step="15" value={value(organization, "rollover_minutes")} /></Field>
          <Field label="Sljedeći pregled"><input name="nextReviewAt" type="date" value={value(organization, "next_review_at").slice(0, 10)} /></Field>
        </div>
        <Field label="Interna napomena"><textarea name="operatorNote" value={value(organization, "operator_note")} /></Field>
        <FormMessage message={message} error={error} />
        <div class="sticky-actions"><span /><Button type="submit" tone="primary" disabled={busy}>{busy ? "Spremam…" : "Spremi promjene"}</Button></div>
      </form>
    </Surface>
  );
}

function SystemEditor({
  organizationId,
  system,
  onDone,
}: {
  organizationId: string;
  system?: JsonRecord;
  onDone: () => Promise<void>;
}): preact.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: Event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = event.currentTarget as HTMLFormElement;
    try {
      await api(
        system ? `/api/portal/km/systems/${value(system, "id")}` : "/api/portal/km/systems",
        {
          method: system ? "PATCH" : "POST",
          body: JSON.stringify({ organizationId, ...formJson(form) }),
        },
      );
      await onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Sustav nije spremljen.");
      setBusy(false);
    }
  };
  return (
    <form class="form-stack" onSubmit={submit}>
      <div class="form-grid">
        <Field label="Naziv"><input name="name" required value={value(system, "name")} /></Field>
        <Field label="Vrsta">
          <select name="kind" value={value(system, "kind") || "WEBSITE"}>
            <option value="WEBSITE">Web stranica</option><option value="DOMAIN">Domena i DNS</option><option value="EMAIL">Poslovna e-pošta</option><option value="BACKUP">Sigurnosne kopije</option><option value="NETWORK">Mreža</option><option value="DEVICE">Uređaji</option><option value="SAAS">Vanjska aplikacija</option><option value="OTHER">Ostalo</option>
          </select>
        </Field>
        <Field label="Odgovornost"><select name="coverageRole" value={value(system, "coverage_role") || "MANAGED"}>{Object.entries(coverageLabels).map(([key, label]) => <option value={key}>{label}</option>)}</select></Field>
        <Field label="Stanje"><select name="healthStatus" value={value(system, "health_status") || "UNKNOWN"}>{Object.entries(healthLabels).map(([key, label]) => <option value={key}>{label}</option>)}</select></Field>
        <Field label="Dobavljač"><input name="provider" value={value(system, "provider")} /></Field>
        <Field label="Vanjska oznaka ili URL"><input name="externalRef" value={value(system, "external_ref")} /></Field>
        <Field label="Sljedeća provjera"><input name="nextReviewAt" type="date" value={value(system, "next_review_at").slice(0, 10)} /></Field>
        <Field label="Obnova"><input name="renewalAt" type="date" value={value(system, "renewal_at").slice(0, 10)} /></Field>
      </div>
      <Field label="Objašnjenje klijentu"><textarea name="statusSummary" value={value(system, "status_summary")} /></Field>
      <div class="toggle-grid">
        <label class="toggle-row"><input type="checkbox" name="clientVisible" value="1" checked={system ? numberValue(system, "client_visible") === 1 : true} /><span><strong>Vidljivo klijentu</strong><small>Prikazuje se u privatnom portalu.</small></span></label>
        <label class="toggle-row"><input type="checkbox" name="publicVisible" value="1" checked={numberValue(system, "public_visible") === 1} /><span><strong>Javno vidljivo</strong><small>Prikazuje se na vanjskoj statusnoj stranici.</small></span></label>
      </div>
      <FormMessage error={error} />
      <div class="sticky-actions"><span /><Button tone="primary" type="submit" disabled={busy}>{busy ? "Spremam…" : system ? "Spremi sustav" : "Dodaj sustav"}</Button></div>
    </form>
  );
}

function SystemsTab({
  data,
  refresh,
}: {
  data: ClientSnapshot;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const queryId = new URLSearchParams(location.search).get("system");
  const initial = data.systems.find((item) => value(item, "id") === queryId);
  const [editing, setEditing] = useState<JsonRecord | "new" | null>(initial || null);
  return (
    <div class="module-layout">
      <section class="workspace-section">
        <div class="section-heading">
          <div><p class="eyebrow">inventar i odgovornost</p><h2>Sustavi</h2></div>
          <Button tone="primary" icon="plus" onClick={() => setEditing("new")}>Dodaj sustav</Button>
        </div>
        {!data.systems.length ? (
          <EmptyState title="Nema evidentiranih sustava" description="Dodajte domene, web, e-poštu, sigurnosne kopije, mrežu i vanjske usluge koje čine klijentovu IT sliku." action={<Button tone="primary" icon="plus" onClick={() => setEditing("new")}>Dodaj prvi sustav</Button>} />
        ) : (
          <div class="system-ledger">
            {data.systems.map((system) => (
              <button class="system-row" type="button" onClick={() => setEditing(system)}>
                <span class={`health-orbit tone-${value(system, "health_status").toLowerCase()}`}><i /></span>
                <span class="record-main"><strong>{value(system, "name")}</strong><small>{coverageLabels[value(system, "coverage_role")]} · {value(system, "provider") || "Bez dobavljača"}</small></span>
                <span class="visibility-stack">{numberValue(system, "client_visible") ? <small>Klijent</small> : null}{numberValue(system, "public_visible") ? <small>Javno</small> : null}</span>
                <StatusPill tone={value(system, "health_status")}>{healthLabels[value(system, "health_status")]}</StatusPill>
                <span class="record-date">{date(system.last_verified_at, true)}</span>
                <Icon name="edit" />
              </button>
            ))}
          </div>
        )}
      </section>
      {editing ? (
        <aside class="context-editor">
          <div class="section-heading compact"><div><p class="eyebrow">{editing === "new" ? "novi zapis" : "uređivanje"}</p><h2>{editing === "new" ? "Dodaj sustav" : value(editing, "name")}</h2></div><Button tone="quiet" onClick={() => setEditing(null)}>Zatvori</Button></div>
          <SystemEditor organizationId={value(data.organization, "id")} system={editing === "new" ? undefined : editing} onDone={async () => { await refresh(); setEditing(null); }} />
        </aside>
      ) : null}
    </div>
  );
}

function CaseEditor({
  data,
  item,
  onDone,
}: {
  data: ClientSnapshot;
  item?: JsonRecord;
  onDone: () => Promise<void>;
}): preact.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState(value(item, "summary"));
  const [aiBusy, setAiBusy] = useState(false);
  const submit = async (event: Event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = { organizationId: value(data.organization, "id"), ...formJson(event.currentTarget as HTMLFormElement) };
      await api(item ? `/api/portal/km/cases/${value(item, "id")}` : "/api/portal/km/cases", {
        method: item ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
      await onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Zahtjev nije spremljen.");
      setBusy(false);
    }
  };
  const triage = async () => {
    setAiBusy(true);
    setError("");
    try {
      const result = await api<{ output: JsonRecord }>("/api/portal/km/assist", {
        method: "POST",
        body: JSON.stringify({
          task: "TRIAGE_CASE",
          organizationId: value(data.organization, "id"),
          sourceText: source,
        }),
      });
      const form = document.querySelector<HTMLFormElement>("[data-case-editor]");
      if (form && result.output) {
        const title = form.elements.namedItem("title") as HTMLInputElement | null;
        const summary = form.elements.namedItem("summary") as HTMLTextAreaElement | null;
        const kind = form.elements.namedItem("kind") as HTMLSelectElement | null;
        const priority = form.elements.namedItem("priority") as HTMLSelectElement | null;
        if (title && result.output.title) title.value = String(result.output.title);
        if (summary && result.output.summary) {
          summary.value = String(result.output.summary);
          setSource(String(result.output.summary));
        }
        if (kind && result.output.kind) kind.value = String(result.output.kind);
        if (priority && result.output.priority) priority.value = String(result.output.priority);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "AI pomoć nije dostupna.");
    } finally {
      setAiBusy(false);
    }
  };
  return (
    <form class="form-stack" data-case-editor onSubmit={submit}>
      <div class="form-grid">
        <Field label="Vrsta"><select name="kind" value={value(item, "kind") || "REQUEST"}><option value="INCIDENT">Incident</option><option value="REQUEST">Zahtjev</option><option value="CHANGE">Promjena</option><option value="ADVISORY">Savjet</option></select></Field>
        <Field label="Prioritet"><select name="priority" value={value(item, "priority") || "NORMAL"}><option value="CRITICAL">Kritično</option><option value="HIGH">Visoko</option><option value="NORMAL">Normalno</option><option value="PLANNED">Planirano</option></select></Field>
        <Field label="Status"><select name="status" value={value(item, "status") || "RECEIVED"}>{Object.entries(caseLabels).map(([key, label]) => <option value={key}>{label}</option>)}</select></Field>
        <Field label="Sustav"><select name="systemId" value={value(item, "system_id")}><option value="">Općenito</option>{data.systems.map((system) => <option value={value(system, "id")}>{value(system, "name")}</option>)}</select></Field>
      </div>
      <Field label="Naslov"><input name="title" required value={value(item, "title")} /></Field>
      <Field label="Sažetak"><textarea name="summary" value={source} onInput={(event) => setSource((event.currentTarget as HTMLTextAreaElement).value)} /></Field>
      <div class="ai-inline"><Button type="button" tone="quiet" onClick={triage} disabled={aiBusy}>{aiBusy ? "Analiziram…" : "AI: složi naslov i prioritet"}</Button><span>Prijedlog se ne sprema bez vaše potvrde.</span></div>
      {item ? (
        <>
          <Field label="Utjecaj"><textarea name="impact" value={value(item, "impact")} /></Field>
          <Field label="Uzrok"><textarea name="cause" value={value(item, "cause")} /></Field>
          <Field label="Rješenje"><textarea name="resolution" value={value(item, "resolution")} /></Field>
          <Field label="Prevencija"><textarea name="prevention" value={value(item, "prevention")} /></Field>
        </>
      ) : null}
      <FormMessage error={error} />
      <div class="sticky-actions"><span /><Button tone="primary" type="submit" disabled={busy}>{busy ? "Spremam…" : item ? "Spremi zahtjev" : "Otvori zahtjev"}</Button></div>
    </form>
  );
}

function CaseNoteForm({
  item,
  refresh,
}: {
  item: JsonRecord;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const submit = async (event: Event) => {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    const form = event.currentTarget as HTMLFormElement;
    try {
      await api(`/api/portal/km/cases/${value(item, "id")}/events`, {
        method: "POST",
        body: JSON.stringify(formJson(form)),
      });
      form.reset();
      await refresh();
      setMessage("Bilješka je dodana u vremensku crtu.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Bilješka nije spremljena.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="form-stack case-note-form" onSubmit={submit}>
      <div class="section-heading compact">
        <div><p class="eyebrow">vremenska crta</p><h2>Dodaj bilješku</h2></div>
      </div>
      <Field label="Što se dogodilo?">
        <textarea
          name="body"
          required
          placeholder="Zapišite provjeru, dogovor, nalaz ili sljedeći korak."
        />
      </Field>
      <Field label="Vidljivost">
        <select name="visibility" defaultValue="CLIENT">
          <option value="CLIENT">Klijent i KM</option>
          <option value="OPERATOR">Samo KM</option>
          <option value="PUBLIC">Javna statusna objava</option>
        </select>
      </Field>
      <label class="toggle-row">
        <input type="checkbox" name="notifyClient" value="1" />
        <span>
          <strong>Obavijesti klijenta e-poštom</strong>
          <small>Koristite kada bilješka traži pažnju ili mijenja očekivanje.</small>
        </span>
      </label>
      <FormMessage message={message} error={error} />
      <Button tone="secondary" type="submit" disabled={busy}>
        {busy ? "Dodajem…" : "Dodaj bilješku"}
      </Button>
    </form>
  );
}

function CasesTab({
  data,
  refresh,
}: {
  data: ClientSnapshot;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const queryId = new URLSearchParams(location.search).get("case");
  const initial = data.cases.find((item) => value(item, "id") === queryId);
  const [editing, setEditing] = useState<JsonRecord | "new" | null>(initial || null);
  return (
    <div class="module-layout">
      <section class="workspace-section">
        <div class="section-heading"><div><p class="eyebrow">evidencija rada</p><h2>Zahtjevi i incidenti</h2></div><Button tone="primary" icon="plus" onClick={() => setEditing("new")}>Novi zahtjev</Button></div>
        <div class="record-table">
          {data.cases.map((item) => (
            <button class="record-table-row" type="button" onClick={() => setEditing(item)}>
              <span class="record-number">#{value(item, "case_number")}</span>
              <span class="record-main"><strong>{value(item, "title")}</strong><small>{value(item, "summary") || "Bez sažetka"}</small></span>
              <StatusPill tone={value(item, "priority")}>{value(item, "priority")}</StatusPill>
              <StatusPill tone={value(item, "status")}>{caseLabels[value(item, "status")]}</StatusPill>
              <span class="record-date">{date(item.updated_at, true)}</span>
              <Icon name="edit" />
            </button>
          ))}
        </div>
      </section>
      {editing ? (
        <aside class="context-editor">
          <div class="section-heading compact"><div><p class="eyebrow">{editing === "new" ? "novi zapis" : `zahtjev #${value(editing, "case_number")}`}</p><h2>{editing === "new" ? "Novi zahtjev" : value(editing, "title")}</h2></div><Button tone="quiet" onClick={() => setEditing(null)}>Zatvori</Button></div>
          <CaseEditor data={data} item={editing === "new" ? undefined : editing} onDone={async () => { await refresh(); setEditing(null); }} />
          {editing !== "new" ? <CaseNoteForm item={editing} refresh={refresh} /> : null}
        </aside>
      ) : null}
    </div>
  );
}

function WorkTab({ data, refresh }: { data: ClientSnapshot; refresh: () => Promise<void> }): preact.JSX.Element {
  const [editing, setEditing] = useState<JsonRecord | "new" | null>(null);
  const submit = async (event: Event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const body = { organizationId: value(data.organization, "id"), ...formJson(form) };
    await api(editing && editing !== "new" ? `/api/portal/km/work/${value(editing, "id")}` : "/api/portal/km/work", {
      method: editing && editing !== "new" ? "PATCH" : "POST",
      body: JSON.stringify(body),
    });
    await refresh();
    setEditing(null);
  };
  return (
    <div class="module-layout">
      <section class="workspace-section">
        <div class="section-heading"><div><p class="eyebrow">vrijeme i vrijednost</p><h2>Rad</h2></div><Button tone="primary" icon="plus" onClick={() => setEditing("new")}>Zabilježi rad</Button></div>
        <div class="care-summary"><strong>{Math.round(data.work.used_minutes / 6) / 10} h</strong><span>evidentirano ovaj mjesec</span><span>{Math.round(data.work.remaining_minutes / 6) / 10} h preostalo</span></div>
        <div class="record-table">
          {data.work.entries.map((item) => (
            <button class="record-table-row" type="button" onClick={() => setEditing(item)}>
              <span class="document-mark"><Icon name="work" /></span>
              <span class="record-main"><strong>{value(item, "description")}</strong><small>{value(item, "case_title") || value(item, "project_title") || "Opći rad"}</small></span>
              <strong>{numberValue(item, "minutes")} min</strong>
              <span class="record-date">{date(item.occurred_on)}</span>
              <Icon name="edit" />
            </button>
          ))}
        </div>
      </section>
      {editing ? (
        <aside class="context-editor">
          <div class="section-heading compact"><div><p class="eyebrow">evidencija</p><h2>{editing === "new" ? "Novi zapis rada" : "Uredi zapis rada"}</h2></div><Button tone="quiet" onClick={() => setEditing(null)}>Zatvori</Button></div>
          <form class="form-stack" onSubmit={submit}>
            <Field label="Opis rada"><input name="description" required value={editing === "new" ? "" : value(editing, "description")} /></Field>
            <div class="form-grid">
              <Field label="Minute"><input name="minutes" type="number" min="0" step="5" required value={editing === "new" ? "" : value(editing, "minutes")} /></Field>
              <Field label="Datum"><input name="occurredOn" type="date" required value={editing === "new" ? new Date().toISOString().slice(0, 10) : value(editing, "occurred_on").slice(0, 10)} /></Field>
              <Field label="Zahtjev"><select name="caseId" value={editing === "new" ? "" : value(editing, "case_id")}><option value="">Nije vezano</option>{data.cases.map((item) => <option value={value(item, "id")}>#{value(item, "case_number")} {value(item, "title")}</option>)}</select></Field>
              <Field label="Projekt"><select name="projectId" value={editing === "new" ? "" : value(editing, "project_id")}><option value="">Nije vezano</option>{data.projects.map((item) => <option value={value(item, "id")}>{value(item, "title")}</option>)}</select></Field>
            </div>
            <div class="toggle-grid">
              <label class="toggle-row"><input name="billable" type="checkbox" value="1" checked={editing === "new" ? true : numberValue(editing, "billable") === 1} /><span><strong>Naplativo</strong></span></label>
              <label class="toggle-row"><input name="clientVisible" type="checkbox" value="1" checked={editing === "new" ? true : numberValue(editing, "client_visible") === 1} /><span><strong>Vidljivo klijentu</strong></span></label>
            </div>
            <div class="sticky-actions"><span /><Button tone="primary" type="submit">Spremi rad</Button></div>
          </form>
        </aside>
      ) : null}
    </div>
  );
}

function BriefStudio({
  data,
  refresh,
}: {
  data: ClientSnapshot;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const currentPeriod = new Date().toISOString().slice(0, 7);
  const [period, setPeriod] = useState(value(data.brief, "period") || currentPeriod);
  const [title, setTitle] = useState(value(data.brief, "title") || "Mjesečni pregled");
  const [body, setBody] = useState(value(data.brief, "body"));
  const [status, setStatus] = useState(value(data.brief, "period") ? "PUBLISHED" : "DRAFT");
  const [generatedByAi, setGeneratedByAi] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const generate = async () => {
    setBusy("ai");
    setMessage("");
    setError("");
    try {
      const result = await api<{ draft: string; generatedByAi: boolean }>(
        "/api/portal/km/briefs/generate",
        {
          method: "POST",
          body: JSON.stringify({
            organizationId: value(data.organization, "id"),
            period,
          }),
        },
      );
      setBody(result.draft);
      setGeneratedByAi(result.generatedByAi);
      setMessage(
        result.generatedByAi
          ? "AI nacrt je spreman za vaš pregled."
          : "Radni nacrt je pripremljen iz postojećih podataka.",
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Nacrt nije pripremljen.");
    } finally {
      setBusy("");
    }
  };

  const save = async (event: Event) => {
    event.preventDefault();
    setBusy("save");
    setMessage("");
    setError("");
    try {
      await api("/api/portal/km/briefs", {
        method: "POST",
        body: JSON.stringify({
          organizationId: value(data.organization, "id"),
          period,
          title,
          body,
          status,
          generatedByAi,
        }),
      });
      await refresh();
      setMessage(status === "PUBLISHED" ? "Pregled je objavljen klijentu." : "Nacrt je spremljen.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Pregled nije spremljen.");
    } finally {
      setBusy("");
    }
  };

  return (
    <Surface class="brief-studio">
      <div class="section-heading">
        <div><p class="eyebrow">ljudsko tumačenje</p><h2>Mjesečni pregled</h2></div>
        <Button tone="quiet" type="button" onClick={generate} disabled={Boolean(busy)}>
          {busy === "ai" ? "Pripremam…" : "AI: pripremi nacrt"}
        </Button>
      </div>
      <p class="section-intro">
        Klijent vidi samo objavljenu verziju, potpisanu imenom KompMajstora.
      </p>
      <form class="form-stack" onSubmit={save}>
        <div class="form-grid">
          <Field label="Mjesec">
            <input type="month" value={period} onInput={(event) => setPeriod((event.currentTarget as HTMLInputElement).value)} required />
          </Field>
          <Field label="Status">
            <select value={status} onChange={(event) => setStatus((event.currentTarget as HTMLSelectElement).value)}>
              <option value="DRAFT">Nacrt</option>
              <option value="PUBLISHED">Objavljeno klijentu</option>
            </select>
          </Field>
        </div>
        <Field label="Naslov">
          <input value={title} onInput={(event) => setTitle((event.currentTarget as HTMLInputElement).value)} required />
        </Field>
        <Field label="Tekst pregleda">
          <textarea value={body} onInput={(event) => setBody((event.currentTarget as HTMLTextAreaElement).value)} required />
        </Field>
        <FormMessage message={message} error={error} />
        <div class="sticky-actions">
          <span>Nijedan AI nacrt ne objavljuje se automatski.</span>
          <Button tone="primary" type="submit" disabled={Boolean(busy)}>
            {busy === "save" ? "Spremam…" : status === "PUBLISHED" ? "Objavi pregled" : "Spremi nacrt"}
          </Button>
        </div>
      </form>
    </Surface>
  );
}

function PlanTab({ data, refresh }: { data: ClientSnapshot; refresh: () => Promise<void> }): preact.JSX.Element {
  const [editor, setEditor] = useState<{ type: "project" | "renewal" | "milestone" | "decision"; item?: JsonRecord; projectId?: string } | null>(null);
  const [error, setError] = useState("");
  const submit = async (event: Event) => {
    event.preventDefault();
    if (!editor) return;
    setError("");
    const formValues = formJson(event.currentTarget as HTMLFormElement);
    if (editor.type === "project") {
      formValues.budgetCents = formValues.budgetEuros
        ? Math.round(Number(formValues.budgetEuros) * 100)
        : null;
      delete formValues.budgetEuros;
    }
    if (editor.type === "renewal") {
      formValues.estimatedCents = formValues.estimatedEuros
        ? Math.round(Number(formValues.estimatedEuros) * 100)
        : null;
      delete formValues.estimatedEuros;
    }
    if (editor.type === "decision") {
      formValues.costCents = formValues.costEuros
        ? Math.round(Number(formValues.costEuros) * 100)
        : null;
      delete formValues.costEuros;
    }
    const payload = {
      organizationId: value(data.organization, "id"),
      ...formValues,
    };
    let path = "";
    let method = "POST";
    if (editor.type === "project") {
      path = editor.item ? `/api/portal/km/projects/${value(editor.item, "id")}` : "/api/portal/km/projects";
      method = editor.item ? "PATCH" : "POST";
    } else if (editor.type === "renewal") {
      path = editor.item ? `/api/portal/km/renewals/${value(editor.item, "id")}` : "/api/portal/km/renewals";
      method = editor.item ? "PATCH" : "POST";
    } else if (editor.type === "decision") {
      path = editor.item ? `/api/portal/km/decisions/${value(editor.item, "id")}` : "/api/portal/km/decisions";
      method = editor.item ? "PATCH" : "POST";
    } else {
      path = editor.item ? `/api/portal/km/milestones/${value(editor.item, "id")}` : "/api/portal/km/milestones";
      method = editor.item ? "PATCH" : "POST";
    }
    try {
      await api(path, { method, body: JSON.stringify(payload) });
      await refresh();
      setEditor(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Zapis nije spremljen.");
    }
  };
  return (
    <div class="module-layout">
      <section class="workspace-section">
        <div class="section-heading"><div><p class="eyebrow">projekti, odluke i rokovi</p><h2>Plan</h2></div><div class="button-cluster"><Button tone="quiet" icon="plus" onClick={() => setEditor({ type: "decision" })}>Odluka</Button><Button tone="secondary" icon="plus" onClick={() => setEditor({ type: "renewal" })}>Obnova</Button><Button tone="primary" icon="plus" onClick={() => setEditor({ type: "project" })}>Projekt</Button></div></div>
        <div class="plan-columns">
          <div>
            <h3>Projekti</h3>
            {data.projects.map((project) => (
              <article class="project-row">
                <button type="button" class="row-button" onClick={() => setEditor({ type: "project", item: project })}>
                  <span><strong>{value(project, "title")}</strong><small>{value(project, "summary")}</small></span><StatusPill tone={value(project, "status")}>{value(project, "status")}</StatusPill>
                </button>
                <ol class="milestone-list">
                  {(project.milestones || []).map((milestone: JsonRecord) => (
                    <li><button type="button" onClick={() => setEditor({ type: "milestone", item: milestone, projectId: value(project, "id") })}><span>{value(milestone, "title")}</span><small>{value(milestone, "status")} · {date(milestone.due_on)}</small></button></li>
                  ))}
                  <li><button type="button" class="add-inline" onClick={() => setEditor({ type: "milestone", projectId: value(project, "id") })}>+ Dodaj etapu</button></li>
                </ol>
              </article>
            ))}
          </div>
          <div>
            <h3>Obnove</h3>
            <div class="compact-list">
              {data.renewals.map((renewal) => (
                <button type="button" class="compact-row" onClick={() => setEditor({ type: "renewal", item: renewal })}>
                  <span><strong>{value(renewal, "title")}</strong><small>{date(renewal.due_on)} · {money(renewal.estimated_cents, value(renewal, "currency") || "EUR")}</small></span>
                  <StatusPill tone={value(renewal, "status")}>{value(renewal, "status")}</StatusPill>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div class="section-heading section-heading--spaced">
          <div><p class="eyebrow">potvrde klijenta</p><h2>Odluke</h2></div>
          <span>{data.decisions.filter((item) => value(item, "status") === "PENDING").length} otvoreno</span>
        </div>
        {data.decisions.length ? (
          <div class="record-table">
            {data.decisions.map((decision) => (
              <button class="record-table-row" type="button" onClick={() => setEditor({ type: "decision", item: decision })}>
                <span class="document-mark"><Icon name="check" /></span>
                <span class="record-main"><strong>{value(decision, "title")}</strong><small>{value(decision, "recommendation")}</small></span>
                <span><small>Procjena</small><strong>{decision.cost_cents === null || decision.cost_cents === undefined ? "—" : money(decision.cost_cents, value(decision, "currency") || "EUR")}</strong></span>
                <StatusPill tone={value(decision, "status")}>{value(decision, "status")}</StatusPill>
                <span class="record-date">{date(decision.due_at)}</span>
                <Icon name="edit" />
              </button>
            ))}
          </div>
        ) : <EmptyState title="Nema zabilježenih odluka" description="Kada klijent treba odobriti trošak, smjer ili promjenu, zabilježite je ovdje." />}
        <BriefStudio data={data} refresh={refresh} />
      </section>
      {editor ? (
        <aside class="context-editor">
          <div class="section-heading compact"><div><p class="eyebrow">planiranje</p><h2>{editor.item ? "Uredi zapis" : editor.type === "project" ? "Novi projekt" : editor.type === "renewal" ? "Nova obnova" : editor.type === "decision" ? "Nova odluka" : "Nova etapa"}</h2></div><Button tone="quiet" onClick={() => setEditor(null)}>Zatvori</Button></div>
          <form class="form-stack" onSubmit={submit}>
            {editor.type === "milestone" ? <input type="hidden" name="projectId" value={editor.projectId || value(editor.item, "project_id")} /> : null}
            <Field label="Naslov"><input name="title" required value={value(editor.item, "title")} /></Field>
            {editor.type === "project" ? <Field label="Sažetak"><textarea name="summary" value={value(editor.item, "summary")} /></Field> : null}
            {editor.type === "renewal" ? <Field label="Napomena"><textarea name="notes" value={value(editor.item, "notes")} /></Field> : null}
            {editor.type === "decision" ? <>
              <Field label="Kontekst"><textarea name="context" value={value(editor.item, "context")} /></Field>
              <Field label="KM preporučuje"><textarea name="recommendation" required value={value(editor.item, "recommendation")} /></Field>
              <Field label="Rizik čekanja"><textarea name="waitRisk" value={value(editor.item, "wait_risk")} /></Field>
            </> : null}
            <div class="form-grid">
              {editor.type === "project" ? <>
                <Field label="Status"><select name="status" value={value(editor.item, "status") || "PLANNED"}><option value="PLANNED">Planirano</option><option value="ACTIVE">Aktivno</option><option value="WAITING_CLIENT">Čeka klijenta</option><option value="COMPLETED">Završeno</option><option value="CANCELLED">Otkazano</option></select></Field>
                <Field label="Početak"><input name="startsOn" type="date" value={value(editor.item, "starts_on")} /></Field>
                <Field label="Rok"><input name="dueOn" type="date" value={value(editor.item, "due_on")} /></Field>
                <Field label="Budžet, €"><input name="budgetEuros" type="number" min="0" step="0.01" value={numberValue(editor.item, "budget_cents") ? numberValue(editor.item, "budget_cents") / 100 : ""} /></Field>
              </> : null}
              {editor.type === "renewal" ? <>
                <Field label="Sustav"><select name="systemId" value={value(editor.item, "system_id")}><option value="">Nije vezano</option>{data.systems.map((system) => <option value={value(system, "id")}>{value(system, "name")}</option>)}</select></Field>
                <Field label="Rok"><input name="dueOn" type="date" required value={value(editor.item, "due_on")} /></Field>
                <Field label="Procjena, €"><input name="estimatedEuros" type="number" min="0" step="0.01" value={numberValue(editor.item, "estimated_cents") ? numberValue(editor.item, "estimated_cents") / 100 : ""} /></Field>
                <Field label="Status"><select name="status" value={value(editor.item, "status") || "UPCOMING"}><option value="UPCOMING">Nadolazi</option><option value="DECISION_REQUIRED">Treba odluku</option><option value="APPROVED">Odobreno</option><option value="COMPLETED">Završeno</option><option value="CANCELLED">Otkazano</option></select></Field>
              </> : null}
              {editor.type === "milestone" ? <>
                <Field label="Status"><select name="status" value={value(editor.item, "status") || "UPCOMING"}><option value="UPCOMING">Nadolazi</option><option value="ACTIVE">Aktivno</option><option value="BLOCKED">Blokirano</option><option value="COMPLETED">Završeno</option></select></Field>
                <Field label="Rok"><input name="dueOn" type="date" value={value(editor.item, "due_on")} /></Field>
              </> : null}
              {editor.type === "decision" ? <>
                <Field label="Povezani zahtjev"><select name="caseId" value={value(editor.item, "case_id")}><option value="">Samostalna odluka</option>{data.cases.map((item) => <option value={value(item, "id")}>#{value(item, "case_number")} {value(item, "title")}</option>)}</select></Field>
                <Field label="Procjena, €"><input name="costEuros" type="number" min="0" step="0.01" value={numberValue(editor.item, "cost_cents") ? numberValue(editor.item, "cost_cents") / 100 : ""} /></Field>
                <Field label="Rok"><input name="dueAt" type="datetime-local" value={value(editor.item, "due_at").slice(0, 16)} /></Field>
                {editor.item ? <Field label="Status"><select name="status" value={value(editor.item, "status") || "PENDING"}><option value="PENDING">Čeka odluku</option><option value="APPROVED">Odobreno</option><option value="DECLINED">Odbijeno</option><option value="EXPIRED">Isteklo</option><option value="SUPERSEDED">Zamijenjeno</option></select></Field> : null}
              </> : null}
            </div>
            <FormMessage error={error} />
            <div class="sticky-actions"><span /><Button tone="primary" type="submit">Spremi</Button></div>
          </form>
        </aside>
      ) : null}
    </div>
  );
}

function DocumentsTab({ data, refresh }: { data: ClientSnapshot; refresh: () => Promise<void> }): preact.JSX.Element {
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState<JsonRecord | null>(null);
  const upload = async (event: Event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const payload = new FormData(form);
    payload.set("organizationId", value(data.organization, "id"));
    if (payload.get("totalEuros")) {
      payload.set("totalCents", String(Math.round(Number(payload.get("totalEuros")) * 100)));
    }
    await api("/api/portal/km/documents/upload", { method: "POST", body: payload });
    await refresh();
    setUploading(false);
  };
  const update = async (event: Event) => {
    event.preventDefault();
    if (!editing) return;
    const body = formJson(event.currentTarget as HTMLFormElement);
    body.totalCents = body.totalEuros ? Math.round(Number(body.totalEuros) * 100) : null;
    await api(`/api/portal/km/documents/${value(editing, "id")}`, { method: "PATCH", body: JSON.stringify(body) });
    await refresh();
    setEditing(null);
  };
  return (
    <div class="module-layout">
      <section class="workspace-section">
        <div class="section-heading"><div><p class="eyebrow">datoteke i financije</p><h2>Dokumenti</h2></div><Button tone="primary" icon="plus" onClick={() => setUploading(true)}>Dodaj dokument</Button></div>
        <div class="record-table">
          {data.documents.map((item) => (
            <button type="button" class="record-table-row" onClick={() => setEditing(item)}>
              <span class="document-mark"><Icon name="documents" /></span>
              <span class="record-main"><strong>{value(item, "title")}</strong><small>{value(item, "file_name") || value(item, "external_url") || value(item, "kind")}</small></span>
              <span><small>Iznos</small><strong>{money(item.total_cents, value(item, "currency") || "EUR") || "—"}</strong></span>
              <StatusPill tone={value(item, "payment_status")}>{value(item, "payment_status")}</StatusPill>
              <span class="record-date">{date(item.issued_on || item.created_at)}</span>
              <Icon name="edit" />
            </button>
          ))}
        </div>
      </section>
      {uploading || editing ? (
        <aside class="context-editor">
          <div class="section-heading compact"><div><p class="eyebrow">dokument</p><h2>{editing ? "Uredi dokument" : "Dodaj dokument"}</h2></div><Button tone="quiet" onClick={() => { setUploading(false); setEditing(null); }}>Zatvori</Button></div>
          <form class="form-stack" onSubmit={editing ? update : upload}>
            <div class="form-grid">
              <Field label="Vrsta"><select name="kind" value={value(editing, "kind") || "REPORT"}><option value="ESTIMATE">Procjena</option><option value="OFFER">Ponuda</option><option value="INVOICE">Račun</option><option value="REPORT">Izvještaj</option><option value="AGREEMENT">Ugovor</option><option value="DIAGRAM">Dijagram</option><option value="RECOVERY">Oporavak</option><option value="WARRANTY">Jamstvo</option><option value="OTHER">Ostalo</option></select></Field>
              <Field label="Naslov"><input name="title" required value={value(editing, "title")} /></Field>
              <Field label="Datum izdavanja"><input name="issuedOn" type="date" value={value(editing, "issued_on")} /></Field>
              <Field label="Rok"><input name="dueOn" type="date" value={value(editing, "due_on")} /></Field>
              <Field label="Iznos, €"><input name="totalEuros" type="number" min="0" step="0.01" value={numberValue(editing, "total_cents") ? numberValue(editing, "total_cents") / 100 : ""} /></Field>
              <Field label="Plaćanje"><select name="paymentStatus" value={value(editing, "payment_status") || "NOT_APPLICABLE"}><option value="NOT_APPLICABLE">Nije primjenjivo</option><option value="OPEN">Otvoreno</option><option value="PAID">Plaćeno</option><option value="OVERDUE">Dospjelo</option><option value="VOID">Stornirano</option></select></Field>
            </div>
            {!editing ? <>
              <Field label="Datoteka"><input name="file" type="file" /></Field>
              <Field label="Ili HTTPS poveznica"><input name="externalUrl" type="url" /></Field>
            </> : null}
            <label class="toggle-row"><input type="checkbox" name="clientVisible" value="1" checked={editing ? numberValue(editing, "client_visible") === 1 : true} /><span><strong>Vidljivo klijentu</strong></span></label>
            <div class="sticky-actions"><span /><Button tone="primary" type="submit">{editing ? "Spremi dokument" : "Dodaj dokument"}</Button></div>
          </form>
        </aside>
      ) : null}
    </div>
  );
}

function PublicStatusTab({ data, refresh }: { data: ClientSnapshot; refresh: () => Promise<void> }): preact.JSX.Element {
  const organizationId = value(data.organization, "id");
  const [settings, setSettings] = useState<JsonRecord | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    api<JsonRecord>(`/api/portal/km/organizations/${organizationId}/public-status`).then(setSettings);
  }, [organizationId]);
  if (!settings) return <p class="quiet">Učitavam javni status…</p>;
  const save = async (event: Event) => {
    event.preventDefault();
    const next = await api<JsonRecord>(`/api/portal/km/organizations/${organizationId}/public-status`, {
      method: "PATCH",
      body: JSON.stringify(formJson(event.currentTarget as HTMLFormElement)),
    });
    setSettings(next);
    setMessage("Postavke javnog statusa su spremljene.");
    await refresh();
  };
  const toggleSystem = async (system: JsonRecord) => {
    await api(`/api/portal/km/systems/${value(system, "id")}`, {
      method: "PATCH",
      body: JSON.stringify({ publicVisible: numberValue(system, "public_visible") !== 1 }),
    });
    await refresh();
    setSettings(await api(`/api/portal/km/organizations/${organizationId}/public-status`));
  };
  return (
    <div class="status-admin-grid">
      <Surface class="editor-surface">
        <div class="section-heading"><div><p class="eyebrow">vanjska transparentnost</p><h2>Javni status</h2></div><StatusPill tone={settings.enabled ? "HEALTHY" : "UNKNOWN"}>{settings.enabled ? "Objavljeno" : "Isključeno"}</StatusPill></div>
        <p class="section-intro">Ovo nije client portal. Stranica prikazuje samo sustave i incidentne objave koje izričito označite javnima.</p>
        <form class="form-stack" onSubmit={save}>
          <label class="toggle-row"><input type="checkbox" name="enabled" value="1" checked={Boolean(settings.enabled)} /><span><strong>Objavi javnu statusnu stranicu</strong><small>Stranica ostaje izvan tražilica.</small></span></label>
          <Field label="Naslov"><input name="headline" value={value(settings, "headline")} placeholder="Sustavi rade uredno" /></Field>
          <Field label="Sažetak"><textarea name="summary" value={value(settings, "summary")} placeholder="Nema poznatih prekida javno objavljenih usluga." /></Field>
          <FormMessage message={message} />
          <div class="sticky-actions"><span /><Button tone="primary" type="submit">Spremi javni status</Button></div>
        </form>
      </Surface>
      <aside class="status-preview-tools">
        <Surface>
          <p class="eyebrow">poveznica</p>
          <div class="copy-field"><code>{value(settings, "url")}</code><Button tone="quiet" onClick={() => { navigator.clipboard.writeText(value(settings, "url")); setMessage("Poveznica je kopirana."); }}>Kopiraj</Button></div>
          <a class="button button--secondary" href={value(settings, "url")} target="_blank" rel="noreferrer"><Icon name="external" /><span>Otvori pregled</span></a>
        </Surface>
        <Surface>
          <p class="eyebrow">javno vidljivi sustavi</p>
          <div class="compact-list">
            {(settings.systems || []).map((system: JsonRecord) => (
              <label class="compact-toggle"><span><strong>{value(system, "name")}</strong><small>{healthLabels[value(system, "health_status")]}</small></span><input type="checkbox" checked={numberValue(system, "public_visible") === 1} onChange={() => toggleSystem(system)} /></label>
            ))}
          </div>
        </Surface>
        <Surface>
          <p class="eyebrow">značka</p>
          <img class="status-badge-preview" src={value(settings, "badgeUrl")} alt="Pregled javne statusne značke" />
          <code class="embed-code">{`<img src="${value(settings, "badgeUrl")}" alt="Stanje usluga">`}</code>
        </Surface>
      </aside>
    </div>
  );
}

function MailComposer({
  organizations,
  organization,
  documents,
  threadId,
  initialDraft,
  initialSubject,
  onSent,
}: {
  organizations: JsonRecord[];
  organization?: JsonRecord;
  documents: JsonRecord[];
  threadId?: string;
  initialDraft?: JsonRecord;
  initialSubject?: string;
  onSent: () => Promise<void>;
}): preact.JSX.Element {
  const [organizationId, setOrganizationId] = useState(value(organization, "id"));
  const [subject, setSubject] = useState(value(initialDraft, "subject") || initialSubject || "");
  const [blocks, setBlocks] = useState<EmailBlock[]>(() => blocksFromDraft(initialDraft));
  const [draftId, setDraftId] = useState(value(initialDraft, "id"));
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const selectedOrganization = organizations.find((item) => value(item, "id") === organizationId) || organization;
  const availableDocuments = documents.filter((item) => value(item, "organization_id") === organizationId || value(dataOrganization(item), "id") === organizationId);

  function dataOrganization(item: JsonRecord): JsonRecord {
    return item.organization || {};
  }

  useEffect(() => {
    if (initialDraft && value(initialDraft, "id") !== draftId) {
      setDraftId(value(initialDraft, "id"));
      setSubject(value(initialDraft, "subject") || initialSubject || "");
      setBlocks(blocksFromDraft(initialDraft));
      return;
    }
    if (!subject && initialSubject) setSubject(initialSubject);
  }, [initialDraft, initialSubject]);

  const updateBlock = (id: string, patch: Partial<EmailBlock>) => {
    setBlocks((current) => current.map((block) => block.id === id ? ({ ...block, ...patch } as EmailBlock) : block));
  };
  const moveBlock = (index: number, offset: number) => {
    setBlocks((current) => {
      const next = [...current];
      const target = index + offset;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };
  const addBlock = (type: EmailBlock["type"]) => {
    if (type === "heading") setBlocks((current) => [...current, { id: uid("block"), type, text: "" }]);
    else if (type === "paragraph") setBlocks((current) => [...current, { id: uid("block"), type, text: "" }]);
    else if (type === "callout") setBlocks((current) => [...current, { id: uid("block"), type, text: "" }]);
    else if (type === "button") setBlocks((current) => [...current, { id: uid("block"), type, label: "Otvori Moj KompMajstor", url: "https://moj.kompmajstor.eu/" }]);
    else if (type === "document") {
      const document = availableDocuments[0];
      if (document) setBlocks((current) => [...current, { id: uid("block"), type, documentId: value(document, "id"), label: value(document, "title"), fileName: value(document, "file_name") }]);
    } else if (type === "divider") setBlocks((current) => [...current, { id: uid("block"), type }]);
  };
  const uploadImage = async (file: File) => {
    if (!organizationId) {
      setError("Najprije odaberite klijenta.");
      return;
    }
    setBusy("image");
    const payload = new FormData();
    payload.set("organizationId", organizationId);
    payload.set("file", file);
    try {
      const result = await api<{ assetId: string; fileName: string }>("/api/portal/km/mail/assets", { method: "POST", body: payload });
      setBlocks((current) => [...current, {
        id: uid("block"),
        type: "image",
        assetId: result.assetId,
        fileName: result.fileName,
        alt: "",
        previewUrl: URL.createObjectURL(file),
      }]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Slika nije dodana.");
    } finally {
      setBusy("");
    }
  };
  const save = async (): Promise<string> => {
    if (!organizationId) throw new Error("Odaberite klijenta.");
    const payload = {
      organizationId,
      threadId,
      subject,
      blocks,
      documentIds: blocks.filter((block) => block.type === "document").map((block) => (block as Extract<EmailBlock, { type: "document" }>).documentId),
      assetIds: blocks.filter((block) => block.type === "image").map((block) => (block as Extract<EmailBlock, { type: "image" }>).assetId),
    };
    if (draftId) {
      await api(`/api/portal/km/mail/messages/${draftId}`, { method: "PATCH", body: JSON.stringify(payload) });
      return draftId;
    }
    const result = await api<{ messageId: string }>("/api/portal/km/mail/drafts", { method: "POST", body: JSON.stringify(payload) });
    setDraftId(result.messageId);
    return result.messageId;
  };
  const saveDraft = async () => {
    setBusy("save");
    setError("");
    try {
      await save();
      setMessage("Nacrt je spremljen.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Nacrt nije spremljen.");
    } finally {
      setBusy("");
    }
  };
  const send = async () => {
    setBusy("send");
    setError("");
    try {
      const id = await save();
      await api(`/api/portal/km/mail/messages/${id}/send`, { method: "POST" });
      setMessage("Poruka je predana na slanje.");
      await onSent();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Poruka nije poslana.");
    } finally {
      setBusy("");
    }
  };
  const draftWithAi = async () => {
    if (!organizationId) {
      setError("Odaberite klijenta.");
      return;
    }
    setBusy("ai");
    setError("");
    try {
      const sourceText = blocks.map((block) => "text" in block ? block.text : "").filter(Boolean).join("\n");
      const result = await api<{ output: { subject?: string; paragraphs?: string[] } }>("/api/portal/km/assist", {
        method: "POST",
        body: JSON.stringify({ task: "DRAFT_EMAIL", organizationId, sourceText, threadId }),
      });
      if (result.output.subject) setSubject(result.output.subject);
      if (Array.isArray(result.output.paragraphs)) {
        setBlocks(result.output.paragraphs.map((text) => ({ id: uid("block"), type: "paragraph", text })));
      }
      setMessage("AI nacrt je spreman za vaš pregled.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "AI nacrt nije dostupan.");
    } finally {
      setBusy("");
    }
  };
  return (
    <div class="composer-layout">
      <section class="composer">
        <div class="composer-address">
          <Field label="Klijent">
            <select value={organizationId} disabled={Boolean(organization)} onChange={(event) => setOrganizationId((event.currentTarget as HTMLSelectElement).value)}>
              <option value="">Odaberite klijenta</option>
              {organizations.map((item) => <option value={value(item, "id")}>{value(item, "name")}</option>)}
            </select>
          </Field>
          <Field label="Primatelj"><input disabled value={value(selectedOrganization, "primary_contact_email")} /></Field>
        </div>
        <Field label="Predmet"><input value={subject} onInput={(event) => setSubject((event.currentTarget as HTMLInputElement).value)} required /></Field>
        <div class="block-toolbar" aria-label="Dodaj sadržaj">
          <button type="button" onClick={() => addBlock("heading")}>Naslov</button>
          <button type="button" onClick={() => addBlock("paragraph")}>Tekst</button>
          <button type="button" onClick={() => addBlock("callout")}>Istaknuto</button>
          <button type="button" onClick={() => addBlock("button")}>Gumb</button>
          <button type="button" onClick={() => addBlock("document")} disabled={!availableDocuments.length}>Dokument</button>
          <label class="upload-inline">Slika<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => { const file = (event.currentTarget as HTMLInputElement).files?.[0]; if (file) uploadImage(file); }} /></label>
          <button type="button" onClick={() => addBlock("divider")}>Razdjelnik</button>
        </div>
        <div class="block-editor">
          {blocks.map((block, index) => (
            <div class="email-block-editor">
              <div class="block-handle">
                <span>{block.type}</span>
                <div><button type="button" aria-label="Pomakni gore" onClick={() => moveBlock(index, -1)}>↑</button><button type="button" aria-label="Pomakni dolje" onClick={() => moveBlock(index, 1)}>↓</button><button type="button" aria-label="Ukloni blok" onClick={() => setBlocks((current) => current.filter((item) => item.id !== block.id))}>×</button></div>
              </div>
              {block.type === "heading" ? <input aria-label="Naslov bloka" value={block.text} onInput={(event) => updateBlock(block.id, { text: (event.currentTarget as HTMLInputElement).value })} /> : null}
              {block.type === "paragraph" || block.type === "callout" ? <textarea aria-label="Tekst bloka" value={block.text} onInput={(event) => updateBlock(block.id, { text: (event.currentTarget as HTMLTextAreaElement).value })} /> : null}
              {block.type === "button" ? <div class="form-grid"><input aria-label="Tekst gumba" value={block.label} onInput={(event) => updateBlock(block.id, { label: (event.currentTarget as HTMLInputElement).value })} /><input aria-label="Poveznica gumba" type="url" value={block.url} onInput={(event) => updateBlock(block.id, { url: (event.currentTarget as HTMLInputElement).value })} /></div> : null}
              {block.type === "image" ? <div class="inline-asset"><span>{block.fileName}</span><input aria-label="Opis slike" placeholder="Opis slike" value={block.alt} onInput={(event) => updateBlock(block.id, { alt: (event.currentTarget as HTMLInputElement).value })} /></div> : null}
              {block.type === "document" ? <select aria-label="Dokument" value={block.documentId} onChange={(event) => { const document = availableDocuments.find((item) => value(item, "id") === (event.currentTarget as HTMLSelectElement).value); if (document) updateBlock(block.id, { documentId: value(document, "id"), label: value(document, "title"), fileName: value(document, "file_name") }); }}>{availableDocuments.map((item) => <option value={value(item, "id")}>{value(item, "title")}</option>)}</select> : null}
              {block.type === "divider" ? <hr /> : null}
            </div>
          ))}
        </div>
        <div class="ai-inline"><Button tone="quiet" type="button" onClick={draftWithAi} disabled={Boolean(busy)}>{busy === "ai" ? "Pišem nacrt…" : "AI: pripremi nacrt"}</Button><span>Nacrt se ne šalje bez vaše potvrde.</span></div>
        <FormMessage message={message} error={error} />
        <div class="sticky-actions">
          <Button tone="quiet" type="button" onClick={saveDraft} disabled={Boolean(busy)}>{busy === "save" ? "Spremam…" : "Spremi nacrt"}</Button>
          <Button tone="primary" icon="send" type="button" onClick={send} disabled={Boolean(busy)}>{busy === "send" ? "Predajem…" : "Pošalji poruku"}</Button>
        </div>
      </section>
      <aside class="email-preview">
        <p class="eyebrow">pregled poruke</p>
        <div class="email-preview__frame">
          <header>KOMPMAJSTOR</header>
          <small>{value(selectedOrganization, "name")}</small>
          <p>Poštovani {value(selectedOrganization, "primary_contact_name") || "klijente"},</p>
          {blocks.map((block) => {
            if (block.type === "heading") return <h3>{block.text || "Naslov"}</h3>;
            if (block.type === "paragraph") return <p>{block.text || "Tekst poruke…"}</p>;
            if (block.type === "callout") return <blockquote>{block.text || "Istaknuta informacija…"}</blockquote>;
            if (block.type === "button") return <span class="email-preview__button">{block.label}</span>;
            if (block.type === "image") {
              return block.previewUrl
                ? <img class="email-preview__uploaded-image" src={block.previewUrl} alt={block.alt || ""} />
                : <div class="email-preview__image"><Icon name="documents" /><span>{block.fileName}</span></div>;
            }
            if (block.type === "document") return <div class="email-preview__document"><Icon name="documents" /><strong>{block.label}</strong></div>;
            return <hr />;
          })}
          <footer><strong>KompMajstor</strong><br />Vaš vanjski IT odjel</footer>
        </div>
      </aside>
    </div>
  );
}

function MailPage({
  dashboard,
  organization,
  navigate,
  refresh,
}: {
  dashboard: OperatorDashboard;
  organization?: JsonRecord;
  navigate: (href: string) => void;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const pathMatch = location.pathname.match(/\/km\/korespondencija\/([^/]+)/);
  const selectedThreadId = pathMatch?.[1] || "";
  const composeInitially = new URLSearchParams(location.search).get("compose") === "1";
  const [compose, setCompose] = useState(composeInitially);
  const [detail, setDetail] = useState<MailThreadDetail | null>(null);
  const [summary, setSummary] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const loadDetail = async () => {
    if (!selectedThreadId) {
      setDetail(null);
      return;
    }
    setDetail(await api<MailThreadDetail>(`/api/portal/km/mail/threads/${selectedThreadId}`));
  };
  useEffect(() => {
    loadDetail().catch((caught) =>
      setActionError(caught instanceof Error ? caught.message : "Razgovor nije dostupan."),
    );
  }, [selectedThreadId]);
  const threads = dashboard.threads.filter((item) => !organization || value(item, "organization_id") === value(organization, "id"));
  const draft = detail?.messages.find((message) => value(message, "status") === "DRAFT");

  const updateThread = async (status: string) => {
    if (!selectedThreadId) return;
    setActionMessage("");
    setActionError("");
    try {
      await api(`/api/portal/km/mail/threads/${selectedThreadId}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await Promise.all([refresh(), loadDetail()]);
      setActionMessage("Status razgovora je ažuriran.");
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Status nije spremljen.");
    }
  };

  const convertToCase = async () => {
    if (!selectedThreadId) return;
    setActionMessage("");
    setActionError("");
    try {
      const result = await api<{ caseId: string; caseNumber?: number }>(
        `/api/portal/km/mail/threads/${selectedThreadId}/convert`,
        { method: "POST" },
      );
      await Promise.all([refresh(), loadDetail()]);
      setActionMessage(
        result.caseNumber
          ? `Razgovor je pretvoren u zahtjev #${result.caseNumber}.`
          : "Razgovor je povezan sa zahtjevom.",
      );
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Zahtjev nije stvoren.");
    }
  };

  if (compose) {
    return (
      <div class="page">
        <PageHeader eyebrow="korespondencija" title={selectedThreadId ? "Odgovor klijentu" : "Nova poruka"} description="Čista KM poruka bez praćenja, s dokumentima i trajnim zapisom." actions={<Button tone="quiet" onClick={() => setCompose(false)}>Zatvori pisanje</Button>} />
        <MailComposer
          organizations={dashboard.organizations}
          organization={
            organization ||
            (detail
              ? { ...detail.thread, id: value(detail.thread, "organization_id") }
              : undefined)
          }
          documents={dashboard.documents}
          threadId={selectedThreadId || undefined}
          initialDraft={draft}
          initialSubject={value(detail?.thread, "subject")}
          onSent={async () => {
            await refresh();
            setCompose(false);
            navigate(selectedThreadId ? `/km/korespondencija/${selectedThreadId}` : "/km/korespondencija");
          }}
        />
      </div>
    );
  }
  return (
    <div class="page">
      <PageHeader eyebrow="jedan odnos, jedan trag" title="Korespondencija" description="Poruke, dokumenti i odgovori klijenta ostaju zajedno." actions={<Button tone="primary" icon="plus" onClick={() => setCompose(true)}>Nova poruka</Button>} />
      <div class="inbox-layout">
        <section class="thread-list">
          {threads.length ? threads.map((thread) => (
            <button class={`thread-row ${selectedThreadId === value(thread, "id") ? "is-current" : ""}`} type="button" onClick={() => navigate(`/km/korespondencija/${value(thread, "id")}`)}>
              <span class={`thread-state tone-${value(thread, "status").toLowerCase()}`} />
              <span><strong>{value(thread, "subject")}</strong><small>{value(thread, "organization_name")} · {value(thread, "last_preview") || threadLabels[value(thread, "status")]}</small></span>
              <time>{date(thread.last_message_at, true)}</time>
            </button>
          )) : <EmptyState title="Nema korespondencije" description="Pošaljite prvu branded poruku odabranom klijentu." action={<Button tone="primary" icon="plus" onClick={() => setCompose(true)}>Nova poruka</Button>} />}
        </section>
        <section class="thread-detail">
          {detail ? (
            <>
              <header class="thread-detail__head">
                <div><p class="eyebrow">{value(detail.thread, "reference")}</p><h2>{value(detail.thread, "subject")}</h2><p>{value(detail.thread, "organization_name")} · {value(detail.thread, "primary_contact_email")}</p></div>
                <div class="thread-actions">
                  <StatusPill tone={value(detail.thread, "status")}>{threadLabels[value(detail.thread, "status")]}</StatusPill>
                  <div class="button-cluster">
                    {!value(detail.thread, "case_id") ? <Button tone="quiet" onClick={convertToCase}>Pretvori u zahtjev</Button> : null}
                    <Button tone="quiet" onClick={async () => {
                      const result = await api<{ output: string }>("/api/portal/km/assist", { method: "POST", body: JSON.stringify({ task: "SUMMARIZE_THREAD", organizationId: value(detail.thread, "organization_id"), threadId: value(detail.thread, "id") }) });
                      setSummary(String(result.output));
                    }}>AI sažetak</Button>
                    {draft ? <Button tone="secondary" icon="edit" onClick={() => setCompose(true)}>Nastavi nacrt</Button> : null}
                    <Button tone="primary" icon="send" onClick={() => setCompose(true)}>Odgovori</Button>
                  </div>
                  <label class="thread-status-control">
                    <span>Status razgovora</span>
                    <select
                      value={value(detail.thread, "status")}
                      onChange={(event) => updateThread((event.currentTarget as HTMLSelectElement).value)}
                    >
                      {Object.entries(threadLabels).map(([key, label]) => <option value={key}>{label}</option>)}
                    </select>
                  </label>
                </div>
              </header>
              <FormMessage message={actionMessage} error={actionError} />
              {summary ? <div class="thread-summary"><strong>Sažetak razgovora</strong><p>{summary}</p></div> : null}
              <div class="message-timeline">
                {detail.messages.filter((message) => value(message, "status") !== "DRAFT").map((message) => (
                  <article class={`message ${value(message, "direction") === "OUTBOUND" ? "is-outbound" : "is-inbound"}`}>
                    <header><strong>{value(message, "direction") === "OUTBOUND" ? "KompMajstor" : value(detail.thread, "primary_contact_name")}</strong><time>{date(message.accepted_at || message.received_at || message.created_at, true)}</time></header>
                    <p>{value(message, "body_text")}</p>
                    {detail.attachments.filter((attachment) => value(attachment, "message_id") === value(message, "id")).length ? (
                      <div class="message-attachments">
                        {detail.attachments
                          .filter((attachment) => value(attachment, "message_id") === value(message, "id"))
                          .map((attachment) => (
                            value(attachment, "document_id") ? (
                              <a href={`/api/portal/km/files/${encodeURIComponent(value(attachment, "document_id"))}`}>
                                <Icon name="documents" /> {value(attachment, "file_name")}
                              </a>
                            ) : (
                              <span><Icon name="documents" /> {value(attachment, "file_name")}</span>
                            )
                          ))}
                      </div>
                    ) : null}
                    <StatusPill tone={value(message, "status")}>{value(message, "status")}</StatusPill>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <EmptyState title="Odaberite razgovor" description="Ovdje ćete vidjeti cijelu povijest poruka i privitaka." />
          )}
        </section>
      </div>
    </div>
  );
}

const clientTabs = [
  ["", "Pregled"],
  ["zahtjevi", "Zahtjevi"],
  ["sustavi", "Sustavi"],
  ["rad", "Rad"],
  ["plan", "Plan"],
  ["dokumenti", "Dokumenti"],
  ["korespondencija", "Korespondencija"],
  ["status", "Javni status"],
  ["postavke", "Postavke"],
] as const;

function ClientWorkspace({
  data,
  dashboard,
  clientId,
  tab,
  navigate,
  refresh,
}: {
  data: ClientSnapshot;
  dashboard: OperatorDashboard;
  clientId: string;
  tab: string;
  navigate: (href: string) => void;
  refresh: () => Promise<void>;
}): preact.JSX.Element {
  const organization = data.organization;
  const title = value(organization, "name");
  return (
    <div class="page client-workspace">
      <header class="client-workspace-head">
        <div class="client-identity"><span class="client-monogram large">{title.slice(0, 2).toUpperCase()}</span><div><p class="eyebrow">klijent</p><h1>{title}</h1><p>{value(organization, "primary_contact_name")} · {value(organization, "primary_contact_email")}</p></div></div>
        <div class="button-cluster"><Button tone="secondary" icon="mail" onClick={() => navigate(`/km/klijenti/${clientId}/korespondencija?compose=1`)}>Nova poruka</Button><StatusPill tone={value(organization, "status")}>{value(organization, "status")}</StatusPill></div>
      </header>
      <nav class="workspace-tabs" aria-label="Klijentov radni prostor">
        {clientTabs.map(([key, label]) => {
          const href = `/km/klijenti/${clientId}${key ? `/${key}` : ""}`;
          const selected = tab === key;
          return <Link href={href} onNavigate={navigate} class={selected ? "is-current" : ""} aria-current={selected ? "page" : undefined}>{label}</Link>;
        })}
      </nav>
      {tab === "" ? <ClientOverview data={data} navigate={navigate} /> : null}
      {tab === "zahtjevi" ? <CasesTab data={data} refresh={refresh} /> : null}
      {tab === "sustavi" ? <SystemsTab data={data} refresh={refresh} /> : null}
      {tab === "rad" ? <WorkTab data={data} refresh={refresh} /> : null}
      {tab === "plan" ? <PlanTab data={data} refresh={refresh} /> : null}
      {tab === "dokumenti" ? <DocumentsTab data={data} refresh={refresh} /> : null}
      {tab === "korespondencija" ? <MailPage dashboard={dashboard} organization={organization} navigate={navigate} refresh={refresh} /> : null}
      {tab === "status" ? <PublicStatusTab data={data} refresh={refresh} /> : null}
      {tab === "postavke" ? <ClientSettings data={data} refresh={refresh} /> : null}
    </div>
  );
}

export function OperatorApp({
  path,
  navigate,
}: {
  path: string;
  navigate: (href: string) => void;
}): preact.JSX.Element {
  const [dashboard, setDashboard] = useState<OperatorDashboard | null>(null);
  const [snapshot, setSnapshot] = useState<OperatorSnapshot | null>(null);
  const [error, setError] = useState("");
  const clientMatch = path.match(/^\/km\/klijenti\/([^/]+)(?:\/([^/?]+))?/);
  const clientId = clientMatch?.[1] || "";
  const clientTab = clientMatch?.[2] || "";

  const loadDashboard = async () => {
    const result = await api<OperatorDashboard>("/api/portal/km/dashboard");
    setDashboard(result);
  };
  const loadClient = async () => {
    if (!clientId) {
      setSnapshot(null);
      return;
    }
    setSnapshot(
      await api<OperatorSnapshot>(
        `/api/portal/km/bootstrap?organizationId=${encodeURIComponent(clientId)}`,
      ),
    );
  };
  const refresh = async () => {
    await Promise.all([loadDashboard(), loadClient()]);
  };

  useEffect(() => {
    setError("");
    loadDashboard().catch((caught) =>
      setError(caught instanceof Error ? caught.message : "Operativni pregled nije dostupan."),
    );
  }, []);
  useEffect(() => {
    loadClient().catch((caught) =>
      setError(caught instanceof Error ? caught.message : "Klijent nije dostupan."),
    );
  }, [clientId]);

  const nav = useMemo(
    () => [
      { href: "/km/", label: "Pregled", icon: "home" as const },
      { href: "/km/klijenti", label: "Klijenti", icon: "clients" as const },
      { href: "/km/zahtjevi", label: "Zahtjevi", icon: "cases" as const, badge: dashboard?.summary.activeCases },
      { href: "/km/sustavi", label: "Sustavi", icon: "systems" as const, badge: dashboard?.summary.systemsAttention },
      { href: "/km/korespondencija", label: "Korespondencija", icon: "mail" as const, badge: dashboard?.summary.awaitingReply },
      { href: "/km/dokumenti", label: "Dokumenti", icon: "documents" as const },
    ],
    [dashboard],
  );

  if (error) {
    return (
      <main class="fatal-state">
        <p class="eyebrow">pristup nije dovršen</p>
        <h1>Operativni prostor nije dostupan.</h1>
        <p>{error}</p>
        <Button tone="primary" onClick={() => location.reload()}>Pokušaj ponovno</Button>
      </main>
    );
  }
  if (!dashboard) return <main class="loading-view"><p>Učitavam operativni pregled…</p></main>;

  let content: preact.JSX.Element;
  if (clientId) {
    content = snapshot?.selected ? (
      <ClientWorkspace data={snapshot.selected} dashboard={dashboard} clientId={clientId} tab={clientTab} navigate={navigate} refresh={refresh} />
    ) : <main class="loading-view"><p>Učitavam klijenta…</p></main>;
  } else if (path.startsWith("/km/klijenti")) {
    content = <ClientsPage dashboard={dashboard} navigate={navigate} refresh={refresh} />;
  } else if (path.startsWith("/km/zahtjevi")) {
    content = <GlobalCasesPage dashboard={dashboard} navigate={navigate} />;
  } else if (path.startsWith("/km/sustavi")) {
    content = <GlobalSystemsPage dashboard={dashboard} navigate={navigate} />;
  } else if (path.startsWith("/km/korespondencija")) {
    content = <MailPage dashboard={dashboard} navigate={navigate} refresh={refresh} />;
  } else if (path.startsWith("/km/dokumenti")) {
    content = <GlobalDocumentsPage dashboard={dashboard} navigate={navigate} />;
  } else {
    content = <DashboardPage dashboard={dashboard} navigate={navigate} />;
  }

  return (
    <AppShell
      brand="KM Operativa"
      context="Klijentski radni prostor"
      nav={nav}
      currentPath={path}
      onNavigate={navigate}
      actions={<span class="secure-note"><span class="secure-dot" /> Cloudflare Access</span>}
      footer={<><p>Privatni operativni podaci</p><small>Vidljivi samo KM timu.</small></>}
    >
      {content}
    </AppShell>
  );
}
