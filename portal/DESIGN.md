---
name: Moj KompMajstor
description: A quiet client operating room with a personal concierge layer
colors:
  navy: "#04395e"
  navy-ink: "#0a1620"
  gold: "#fabc41"
  gold-deep: "#8a6519"
  canvas: "#f4efe3"
  paper: "#fbf7ec"
  raised: "#fffdf8"
  divider: "#d9d1bf"
  success: "#1f6b42"
  warning: "#8a6519"
  danger: "#a3362a"
  muted: "#625f58"
typography:
  ui:
    fontFamily: "Lato, Segoe UI, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  heading:
    fontFamily: "Montserrat, Segoe UI, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 800
    lineHeight: 1.15
  label:
    fontFamily: "Lato, Segoe UI, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1.3
  evidence:
    fontFamily: "JetBrains Mono, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.4
rounded:
  control: "6px"
  surface: "12px"
  panel: "16px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "32px"
  3xl: "48px"
---

# Design System: Moj KompMajstor

## Creative North Star

**The prepared service desk.** A business owner opens the portal during an
ordinary workday, often between other obligations, and wants immediate
reassurance or one clear action. The interface is light, warm, and quiet. It
looks prepared before the client arrives.

## Hierarchy

The first screen is a narrative rather than a metric grid:

1. one operational status sentence;
2. items requiring the client;
3. active work;
4. upcoming dates;
5. a concise note from KompMajstor.

Healthy systems recede. Exceptions receive space, language, and an explicit
next action. Empty sections disappear instead of leaving blank cards.

## Color

Use a restrained palette. Navy creates structure. Warm paper distinguishes
working areas. Gold is reserved for the current selection or something that
requires attention. Success, warning, and danger colors always carry labels.
Avoid pure black, pure white, gradients, glass effects, and decorative color.

## Typography

Lato is the primary interface face. Montserrat is limited to page and section
headings. JetBrains Mono is reserved for identifiers, timestamps, domains, and
literal technical values. Product type sizes are fixed rather than fluid.

## Layout

Desktop uses a narrow navigation rail and a generous main reading column.
Attention items form one ordered list, not a tile grid. Systems use a connected
coverage map and aligned rows. Case detail uses one chronological timeline.

Mobile uses a compact header and four-item bottom navigation. Tables transform
into labeled rows. Primary actions remain reachable with one thumb, and no
workflow depends on hover.

## Interaction

Use standard buttons, links, forms, tabs, details, and native dialogs. Motion is
limited to 150 to 220 millisecond state transitions and respects reduced
motion. Client mutations are deliberate: report, comment, approve, decline,
acknowledge, or request a correction.

## Signature Components

- **Status statement:** plain-language system condition and last verification.
- **Attention queue:** ordered decisions, risks, renewals, and missing inputs.
- **Coverage map:** managed, monitored, third-party, and unowned responsibility.
- **Case timeline:** one evidence-backed history from intake to prevention.
- **Care ledger:** visible maintenance and interventions, linked to time and cost.
- **Operator note:** a short signed human interpretation.

## Anti-patterns

Do not create a card farm, decorative metrics, a dark command center, raw alert
stream, autonomous chatbot, custom password vault, hidden renewals, or nested
panels. Do not show green health when source data is stale.
