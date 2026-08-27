import type { ComponentChildren } from "preact";
import { ThemeControl } from "./theme";

type IconName =
  | "home"
  | "clients"
  | "cases"
  | "systems"
  | "mail"
  | "documents"
  | "plan"
  | "work"
  | "settings"
  | "plus"
  | "search"
  | "arrow"
  | "external"
  | "check"
  | "alert"
  | "clock"
  | "edit"
  | "send";

const paths: Record<IconName, ComponentChildren> = {
  home: <><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10.5V20h13v-9.5"/><path d="M9.5 20v-6h5v6"/></>,
  clients: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
  cases: <><path d="M4 5h16v14H4z"/><path d="M8 5V3h8v2"/><path d="M4 10h16"/><path d="M10 10v2h4v-2"/></>,
  systems: <><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01M11 7h6M11 17h6"/></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></>,
  documents: <><path d="M6 2h9l4 4v16H6z"/><path d="M14 2v5h5M9 13h6M9 17h6"/></>,
  plan: <><path d="M5 3v4M19 3v4M4 8h16v13H4z"/><path d="m8 14 2 2 5-5"/></>,
  work: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.4 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.16.38.37.73.63 1 .29.29.67.45 1.08.45h.1v4h-.1c-.41 0-.79.16-1.08.45-.26.27-.47.62-.63 1Z"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
  arrow: <><path d="M5 12h14"/><path d="m14 7 5 5-5 5"/></>,
  external: <><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v7H4V6h7"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  alert: <><path d="M12 3 2.8 20h18.4L12 3Z"/><path d="M12 9v4M12 17h.01"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  edit: <><path d="m4 20 4-.8L19 6.2 15.8 3 2.8 16z"/><path d="m13.8 5 3.2 3.2"/></>,
  send: <><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></>,
};

export function Icon({ name, size = 18 }: { name: IconName; size?: number }): preact.JSX.Element {
  return (
    <svg
      class="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  badge?: number;
}

export function Link({
  href,
  class: className,
  children,
  onNavigate,
  ...props
}: {
  href: string;
  class?: string;
  children: ComponentChildren;
  onNavigate?: (href: string) => void;
  [key: string]: unknown;
}): preact.JSX.Element {
  return (
    <a
      href={href}
      class={className}
      onClick={(event) => {
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        onNavigate?.(href);
      }}
      {...props}
    >
      {children}
    </a>
  );
}

export function AppShell({
  brand,
  context,
  nav,
  currentPath,
  children,
  footer,
  onNavigate,
  actions,
}: {
  brand: string;
  context: string;
  nav: NavItem[];
  currentPath: string;
  children: ComponentChildren;
  footer?: ComponentChildren;
  onNavigate: (href: string) => void;
  actions?: ComponentChildren;
}): preact.JSX.Element {
  return (
    <div class="app-shell">
      <aside class="app-sidebar">
        <Link href={nav[0]?.href || "/"} class="brand-lockup" onNavigate={onNavigate}>
          <img src="/assets/img/logo-icon.png" alt="" width="38" height="38" />
          <span>{brand}</span>
        </Link>
        <p class="sidebar-context">{context}</p>
        <nav class="primary-nav" aria-label="Glavna navigacija">
          {nav.map((item) => {
            const selected =
              currentPath === item.href ||
              (item.href !== "/km/" &&
                item.href !== "/" &&
                currentPath.startsWith(`${item.href}/`));
            return (
              <Link
                href={item.href}
                class={selected ? "is-current" : ""}
                aria-current={selected ? "page" : undefined}
                onNavigate={onNavigate}
              >
                <Icon name={item.icon} />
                <span>{item.label}</span>
                {item.badge ? <span class="nav-badge">{item.badge}</span> : null}
              </Link>
            );
          })}
        </nav>
        <div class="sidebar-footer">{footer}</div>
      </aside>
      <div class="app-workspace">
        <header class="app-topbar">
          <div class="topbar-brand">
            <img src="/assets/img/logo-icon.png" alt="" width="32" height="32" />
            <strong>{brand}</strong>
          </div>
          <div class="topbar-actions">
            {actions}
            <ThemeControl />
          </div>
        </header>
        <main class="app-main" id="main-content" tabindex={-1}>
          {children}
        </main>
      </div>
      <nav class="mobile-nav" aria-label="Mobilna navigacija">
        {nav.map((item) => {
          const selected =
            currentPath === item.href ||
            (item.href !== "/km/" &&
              item.href !== "/" &&
              currentPath.startsWith(`${item.href}/`));
          return (
            <Link
              href={item.href}
              class={selected ? "is-current" : ""}
              aria-current={selected ? "page" : undefined}
              onNavigate={onNavigate}
            >
              <Icon name={item.icon} size={17} />
              <span>{item.label}</span>
              {item.badge ? <i>{item.badge}</i> : null}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ComponentChildren;
}): preact.JSX.Element {
  return (
    <header class="page-header">
      <div>
        {eyebrow ? <p class="eyebrow">{eyebrow}</p> : null}
        <h1>{title}</h1>
        {description ? <p class="page-description">{description}</p> : null}
      </div>
      {actions ? <div class="page-actions">{actions}</div> : null}
    </header>
  );
}

export function Button({
  tone = "secondary",
  icon,
  children,
  class: className = "",
  ...props
}: {
  tone?: "primary" | "secondary" | "quiet" | "danger";
  icon?: IconName;
  children: ComponentChildren;
  class?: string;
  [key: string]: unknown;
}): preact.JSX.Element {
  return (
    <button class={`button button--${tone} ${className}`.trim()} {...props}>
      {icon ? <Icon name={icon} /> : null}
      <span>{children}</span>
    </button>
  );
}

export function StatusPill({
  tone,
  children,
}: {
  tone: string;
  children: ComponentChildren;
}): preact.JSX.Element {
  return <span class={`status-pill tone-${tone.toLowerCase()}`}>{children}</span>;
}

export function EmptyState({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  action?: ComponentChildren;
}): preact.JSX.Element {
  return (
    <section class="empty-state">
      {eyebrow ? <p class="eyebrow">{eyebrow}</p> : null}
      <h2>{title}</h2>
      <p>{description}</p>
      {action ? <div class="empty-state__action">{action}</div> : null}
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ComponentChildren;
}): preact.JSX.Element {
  return (
    <label class="field">
      <span class="field-label">{label}</span>
      {children}
      {hint ? <span class="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Surface({
  children,
  class: className = "",
}: {
  children: ComponentChildren;
  class?: string;
}): preact.JSX.Element {
  return <section class={`surface ${className}`.trim()}>{children}</section>;
}

export function LoadingView({ label = "Učitavam portal…" }: { label?: string }): preact.JSX.Element {
  return (
    <main class="loading-view" id="main-content">
      <div class="brand-lockup">
        <img src="/assets/img/logo-icon.png" alt="" width="42" height="42" />
        <span>Moj KompMajstor</span>
      </div>
      <div class="loading-grid" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      <p class="sr-only">{label}</p>
    </main>
  );
}
