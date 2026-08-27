INSERT OR IGNORE INTO portal_organizations (
  id, slug, name, legal_name, primary_contact_name, primary_contact_email,
  status, service_model, monthly_budget_minutes, rollover_minutes,
  operator_note, next_review_at, public_status_enabled
) VALUES (
  'org-demo', 'primjer', 'Primjer', 'PRIMJER d.o.o.', 'Ana Horvat',
  'ana@example.test', 'ACTIVE', 'MONTHLY', 480, 90,
  'Sustavi su mirni. Ovaj tjedan završavam provjeru obnove domene i šaljem preporuku prije bilo kakve narudžbe.',
  '2026-09-02T08:00:00Z', 1
);

INSERT OR IGNORE INTO portal_users (
  id, organization_id, email, name
) VALUES (
  'user-demo', 'org-demo', 'ana@example.test', 'Ana Horvat'
);

INSERT OR IGNORE INTO portal_systems (
  id, organization_id, name, kind, coverage_role, health_status,
  status_summary, provider, external_ref, last_verified_at, next_review_at,
  renewal_at, public_visible, sort_order
) VALUES
  ('sys-domain', 'org-demo', 'primjer.hr', 'DOMAIN', 'MANAGED', 'HEALTHY',
   'DNS i certifikat uredni', 'Cloudflare', 'primjer.hr',
   '2026-08-25T07:42:00Z', '2026-09-01T08:00:00Z', '2027-02-14', 1, 10),
  ('sys-web', 'org-demo', 'Web stranica', 'WEBSITE', 'MANAGED', 'HEALTHY',
   'Dostupna i bez aktivnih grešaka', 'KompMajstor', 'https://primjer.hr',
   '2026-08-25T07:43:00Z', '2026-09-01T08:00:00Z', NULL, 1, 20),
  ('sys-backup', 'org-demo', 'Sigurnosne kopije', 'BACKUP', 'MONITORED', 'HEALTHY',
   'Posljednje probno vraćanje uspješno', 'KompMajstor',
   'backup-primary', '2026-08-22T03:40:00Z', '2026-09-22T03:30:00Z', NULL, 0, 30),
  ('sys-mail', 'org-demo', 'Poslovna e-pošta', 'EMAIL', 'THIRD_PARTY', 'UNKNOWN',
   'Dobavljač nije povezan s nadzorom', 'Microsoft 365', 'tenant-example',
   NULL, '2026-09-10T08:00:00Z', '2026-11-30', 0, 40);

INSERT OR IGNORE INTO portal_cases (
  id, organization_id, system_id, case_number, kind, priority, status, title, summary,
  source_channel, reply_token, opened_at, acknowledged_at, created_by
) VALUES
  ('case-1042', 'org-demo', 'sys-domain', 1042, 'INCIDENT', 'NORMAL', 'MONITORING',
   'Povremeni prekid VPN veze',
   'Uzrok je pronađen i trajno uklonjen. Vezu pratimo još 48 sati.',
   'PHONE', 'demo-reply-1042', '2026-08-24T09:12:00Z', '2026-08-24T09:28:00Z', 'Matija Radeljak'),
  ('case-1041', 'org-demo', 'sys-domain', 1041, 'REQUEST', 'PLANNED', 'WAITING_CLIENT',
   'Obnova domene za 2027.',
   'Pripremljena je preporuka; potrebna je potvrda prije narudžbe.',
   'EMAIL', 'demo-reply-1041', '2026-08-21T11:30:00Z', '2026-08-21T12:00:00Z', 'Matija Radeljak');

INSERT OR IGNORE INTO portal_case_events (
  id, organization_id, case_id, event_type, body, visibility, actor_type,
  actor_name, occurred_at
) VALUES
  ('event-1042-1', 'org-demo', 'case-1042', 'REPORTED',
   'Veza prema poslovnom programu povremeno se prekida.', 'CLIENT',
   'CLIENT', 'Ana Horvat', '2026-08-24T09:12:00Z'),
  ('event-1042-2', 'org-demo', 'case-1042', 'DIAGNOSIS',
   'Prekid je bio na VPN profilu radne stanice, ne na poslužitelju.', 'CLIENT',
   'OPERATOR', 'Matija Radeljak', '2026-08-24T10:05:00Z'),
  ('event-1042-3', 'org-demo', 'case-1042', 'RESOLUTION',
   'Profil je zamijenjen, automatska obnova je uključena, a nadzor veze potvrđen.', 'CLIENT',
   'OPERATOR', 'Matija Radeljak', '2026-08-24T11:16:00Z'),
  ('event-1042-private', 'org-demo', 'case-1042', 'NOTE',
   'Provjeriti još dva jutarnja ciklusa prije zatvaranja.', 'OPERATOR',
   'OPERATOR', 'Matija Radeljak', '2026-08-24T11:20:00Z');

INSERT OR IGNORE INTO portal_decisions (
  id, organization_id, case_id, title, context, recommendation, wait_risk,
  cost_cents, status, version, due_at
) VALUES (
  'decision-domain', 'org-demo', 'case-1041', 'Potvrdite obnovu domene',
  'Domena primjera.hr istječe 14. veljače 2027. Obnovu možemo pripremiti unaprijed.',
  'Obnoviti na dvije godine kako datum ne bi postao godišnja administrativna obveza.',
  'Ako se odluka odgodi do posljednjih 30 dana, raste rizik prekida ili administrativne pogreške.',
  2800, 'PENDING', 1, '2026-09-05T20:00:00Z'
);

INSERT OR IGNORE INTO portal_projects (
  id, organization_id, title, summary, status, starts_on, due_on
) VALUES (
  'project-mail', 'org-demo', 'Uređenje poslovne e-pošte',
  'Provjera domene, SPF/DKIM/DMARC zapisa i dokumentiranje oporavka računa.',
  'ACTIVE', '2026-08-18', '2026-09-12'
);

INSERT OR IGNORE INTO portal_milestones (
  id, organization_id, project_id, title, status, due_on, sort_order
) VALUES
  ('milestone-mail-1', 'org-demo', 'project-mail', 'Pregled zapisa', 'COMPLETED', '2026-08-22', 10),
  ('milestone-mail-2', 'org-demo', 'project-mail', 'Potvrda promjena', 'ACTIVE', '2026-08-29', 20),
  ('milestone-mail-3', 'org-demo', 'project-mail', 'Završna provjera', 'UPCOMING', '2026-09-12', 30);

INSERT OR IGNORE INTO portal_work_entries (
  id, organization_id, case_id, project_id, description, minutes, billable,
  occurred_on
) VALUES
  ('work-1', 'org-demo', 'case-1042', NULL,
   'Dijagnostika i zamjena VPN profila', 75, 1, '2026-08-24'),
  ('work-2', 'org-demo', NULL, 'project-mail',
   'Pregled DNS i autentikacijskih zapisa', 55, 1, '2026-08-22'),
  ('work-3', 'org-demo', NULL, NULL,
   'Mjesečna provjera sigurnosnih kopija', 35, 1, '2026-08-20');

INSERT OR IGNORE INTO portal_renewals (
  id, organization_id, system_id, title, due_on, estimated_cents, status, notes
) VALUES (
  'renewal-domain', 'org-demo', 'sys-domain', 'Obnova domene primjera.hr',
  '2027-02-14', 2800, 'DECISION_REQUIRED', 'Potvrda se traži unaprijed, bez automatske obnove.'
);

INSERT OR IGNORE INTO portal_briefs (
  id, organization_id, period, title, body, status, author, published_at
) VALUES (
  'brief-2026-08', 'org-demo', '2026-08', 'Kolovoz pod kontrolom',
  'VPN prekid je trajno uklonjen, sigurnosne kopije su provjerene, a web i domena rade uredno. Od vas čekam samo potvrdu obnove domene.',
  'PUBLISHED', 'Matija Radeljak', '2026-08-25T08:00:00Z'
);

INSERT OR IGNORE INTO portal_public_status (
  organization_id, slug, headline, summary, enabled
) VALUES (
  'org-demo', 'primjer', 'Sustavi rade uredno',
  'Nema poznatih prekida javno objavljenih usluga.', 1
);
