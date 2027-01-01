# Architecture decisions

## ADR-001: Single-owner product

**Status:** Accepted

The product is for one owner. The data model, navigation, settings and access model must not introduce organizations, teams, invitations, memberships, tenant switching or multi-user administration.

Authentication/access protection is for the one owner. Cloudflare Access may be evaluated as the outer access gate. Do not inherit Noodlebin's old shared-password implementation.

## ADR-002: React + TypeScript frontend

**Status:** Accepted

Use React and TypeScript for the UI. Use CSS custom properties and CSS Modules for the Obsidian-inspired design system. Initial theme tokens are provisional until visual extraction.

## ADR-003: Hono on Cloudflare Workers

**Status:** Accepted

Use Hono for API routing and Cloudflare Workers for runtime. Use the official Cloudflare Vite plugin so local development runs in a Workers-compatible runtime.

## ADR-004: Static React SPA assets on the Worker

**Status:** Accepted

Build the React application to the client asset directory and serve it through Workers Static Assets. API routes live under `/api/`.

## ADR-005: Storage boundaries

**Status:** Accepted

- D1: structured metadata, notes, revisions, tags, links and pentest records.
- R2: binary attachments, screenshots, exports and evidence files.
- IndexedDB: local offline cache and pending local changes.
- KV: only for suitable cache/configuration cases; not the authoritative note database.
- Durable Objects: defer until a concrete requirement exists.

## ADR-006: Single-owner authorization boundary

**Status:** Accepted

Every private operation must be protected by the single-owner access gate. No user, organization or membership tables will be created. Data records belong to the owner and are not tenant-scoped.

## ADR-007: Authorized testing integrations

**Status:** Accepted

The Worker is an application backend, not an execution host for network scanners or exploitation tools. External, explicitly authorized assessment tools may upload/import results through authenticated, validated interfaces.
