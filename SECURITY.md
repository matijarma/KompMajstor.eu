# Security policy

## Reporting a vulnerability

Please do not open a public issue for a suspected vulnerability.

Send a concise report to `info@kompmajstor.eu` with:

- the affected route or component;
- steps to reproduce;
- the likely impact;
- any proof of concept that does not expose real user data.

Reports are acknowledged as soon as practical. Please allow time to investigate
and remediate before public disclosure.

## Scope of this repository

This is a sanitized public mirror. The checked-in configuration contains demo
resource names and placeholder identifiers, has no production routes, and does
not include credentials or customer data.

The absence of production secrets does not make unsafe testing acceptable.
Do not probe the live website, portal, customer systems, or third-party
services without explicit written authorization.

## Deployment warning

`wrangler.toml` is suitable for local inspection only. Anyone adapting this
code must provide their own Cloudflare resources, domains, access policy,
secrets, mail configuration, privacy controls, and threat model.
