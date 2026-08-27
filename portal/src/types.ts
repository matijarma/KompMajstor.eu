export type JsonRecord = Record<string, any>;

export interface SessionPayload {
  user: {
    id: string;
    name: string;
    email: string;
  };
  organization: {
    id: string;
    name: string;
    slug: string;
  };
}

export interface ClientSnapshot {
  organization: JsonRecord;
  overall: {
    status: string;
    headline: string;
    detail: string;
    lastVerifiedAt: string | null;
  };
  attention: JsonRecord[];
  cases: JsonRecord[];
  systems: JsonRecord[];
  decisions: JsonRecord[];
  work: {
    entries: JsonRecord[];
    used_minutes: number;
    budget_minutes: number;
    remaining_minutes: number;
  };
  projects: JsonRecord[];
  documents: JsonRecord[];
  renewals: JsonRecord[];
  brief: JsonRecord | null;
  publicStatus?: JsonRecord | null;
}

export interface OperatorSnapshot {
  organizations: JsonRecord[];
  selectedOrganizationId: string;
  selected: ClientSnapshot | null;
}

export interface OperatorDashboard {
  summary: {
    clients: number;
    activeCases: number;
    criticalCases: number;
    systemsAttention: number;
    awaitingReply: number;
    upcomingRenewals: number;
  };
  organizations: JsonRecord[];
  cases: JsonRecord[];
  systems: JsonRecord[];
  renewals: JsonRecord[];
  documents: JsonRecord[];
  threads: JsonRecord[];
  activity: JsonRecord[];
}

export interface MailThreadDetail {
  thread: JsonRecord;
  messages: JsonRecord[];
  attachments: JsonRecord[];
}

export type ThemeMode = "light" | "auto" | "dark";

export type EmailBlock =
  | { id: string; type: "heading"; text: string }
  | { id: string; type: "paragraph"; text: string }
  | { id: string; type: "callout"; text: string }
  | { id: string; type: "button"; label: string; url: string }
  | {
      id: string;
      type: "image";
      assetId: string;
      fileName: string;
      alt: string;
      previewUrl?: string;
    }
  | {
      id: string;
      type: "document";
      documentId: string;
      label: string;
      fileName?: string;
    }
  | { id: string; type: "divider" };
