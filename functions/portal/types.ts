export interface SendEmailBinding {
  send(message: {
    to: string | string[];
    from: { email: string; name?: string };
    replyTo?: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<{ messageId?: string }>;
}

export interface PortalMailAttachment {
  name: string;
  contentType: string;
  contentInBase64: string;
  contentId?: string;
}

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface PortalEnv {
  ASSETS: Fetcher;
  AI?: {
    run(model: string, options: unknown): Promise<unknown>;
  };
  EMAIL?: SendEmailBinding;
  PORTAL_DB?: D1Database;
  PORTAL_FILES?: R2Bucket;
  PORTAL_EVENTS?: Queue<PortalQueueMessage>;
  RL_PORTAL_AUTH?: RateLimitBinding;
  RL_PORTAL_WRITE?: RateLimitBinding;
  "AZURESMTP-ENDPOINT"?: string;
  "AZURESMTP-KEY"?: string;
  INQUIRY_FROM_EMAIL?: string;
  INQUIRY_TO_EMAIL?: string;
  PORTAL_FROM_EMAIL?: string;
  PORTAL_FROM_NAME?: string;
  PORTAL_OPERATOR_NAME?: string;
  PORTAL_BASE_URL?: string;
  PORTAL_OPERATOR_EMAILS?: string;
  PORTAL_WEBHOOK_SECRET?: string;
  PORTAL_TOKEN_SECRET?: string;
  PORTAL_DEMO_MODE?: string;
  PORTAL_AI_MODEL?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ACCESS_ENFORCE?: string;
}

export interface PortalQueueMessage {
  type: "EMAIL" | "PORTAL_MAIL";
  payload: Record<string, unknown>;
}

export interface PortalUser {
  id: string;
  organization_id: string;
  email: string;
  name: string;
  organization_name: string;
  organization_slug: string;
}

export interface ClientContext {
  kind: "client";
  user: PortalUser;
}

export interface OperatorContext {
  kind: "operator";
  identity: string;
}

export type AuthContext = ClientContext | OperatorContext;

export type CaseKind = "INCIDENT" | "REQUEST" | "CHANGE" | "ADVISORY";
export type CasePriority = "CRITICAL" | "HIGH" | "NORMAL" | "PLANNED";
export type CaseStatus =
  | "RECEIVED"
  | "TRIAGE"
  | "SCHEDULED"
  | "ACTIVE"
  | "WAITING_CLIENT"
  | "MONITORING"
  | "RESOLVED"
  | "CLOSED";

export type HealthStatus = "HEALTHY" | "DEGRADED" | "OUTAGE" | "UNKNOWN";
export type CoverageRole = "MANAGED" | "MONITORED" | "THIRD_PARTY" | "UNOWNED";
export type Visibility = "OPERATOR" | "CLIENT" | "PUBLIC";

export interface PortalRequestContext {
  request: Request;
  env: PortalEnv;
  requestId: string;
  url: URL;
}

export interface SignalPayload {
  organizationSlug?: unknown;
  systemId?: unknown;
  externalRef?: unknown;
  source?: unknown;
  kind?: unknown;
  severity?: unknown;
  summary?: unknown;
  observedAt?: unknown;
  dedupeKey?: unknown;
  raw?: unknown;
}
