# Obsidian — Pentest Knowledge Workspace

A single-owner pentesting knowledge workspace inspired by Obsidian's desktop interaction model. This repository is the clean development project. It is not a fork or source-code copy of Obsidian.

## Product boundary

This is a **single-user application** for one owner. Do not add multi-user product concepts:
- No public registration or invitations
- No organizations, teams, memberships, tenants, or role management
- No user switcher or account administration screens
- No collaboration features unless they are explicitly requested later

Authentication will protect the one owner's private workspace. The eventual design should use one configured identity or an access gate, not a multi-account system.

## Deployment target

Cloudflare Workers with the Cloudflare Vite plugin:
- React + TypeScript frontend
- Hono API running in the same Worker
- Cloudflare D1 for structured records (to be bound when the data layer is implemented)
- Cloudflare R2 for attachments and evidence (to be bound when file storage is implemented)
- IndexedDB for browser-local/offline state (planned)

The application is built and validated here, then its replacement implementation will be transferred into `UnpainLlama/noodlebin`. Noodlebin was inspected only to understand its existing Cloudflare hosting conventions. Its old site code and functionality are not a product dependency and must not be carried forward.

## Current foundation

- React + Vite + TypeScript
- Cloudflare Vite plugin and Wrangler configuration
- Hono API health endpoint
- Obsidian-inspired workspace shell and initial design tokens
- Responsive layout and basic workspace navigation
- Single-user product boundary documented in architecture decisions

## Local development

Requires Node.js 22.12+.

```sh
npm install
npm run dev
```

## Validation

```sh
npm run typecheck
npm run test
npm run build
npm run preview
```

Deploy only after Cloudflare resources and secrets have been configured:

```sh
npm run deploy
```

## Repository structure

```text
src/                 React application
  app/               App entry and composition
  features/          User-facing feature modules
  styles/            Design tokens and global styles
worker/              Hono API and Worker entrypoint
docs/                Architecture decisions and project documentation
```

## Current implementation status

This commit establishes the application shell and runtime foundation. Persistence, authentication, Markdown editing, graph, Canvas, Bases, attachments, synchronization, and pentest engagement modules are planned phases, not claimed as implemented features.

## Security baseline

- The site is private and single-owner.
- Never put secrets in browser code or committed files.
- Do not expose R2 objects publicly.
- Do not treat browser-only checks as authorization.
- Enforce access on the Worker for every private API and object operation.
- Do not execute scanning tools inside Workers; use the application to document authorized work and import results from a separate authorized environment.
