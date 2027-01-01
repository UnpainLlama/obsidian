# Obsidian — Pentest Knowledge Workspace

A single-owner pentesting knowledge workspace inspired by Obsidian's desktop interaction model. This repository is the clean development project. It is not a fork or source-code copy of Obsidian.

## Product boundary

This is a **single-user application** for one owner. Do not add public registration, invitations, organizations, teams, memberships, tenants, role management, account switching, collaboration, or multi-user settings.

## Deployment target

Cloudflare Workers with the Cloudflare Vite plugin:
- React + TypeScript frontend
- Hono API running in the same Worker
- D1 for structured records (planned)
- R2 for attachments and evidence (planned)
- IndexedDB for browser-local/offline state (planned)

The finished application will later replace the existing application implementation in `UnpainLlama/noodlebin`. Noodlebin is a Cloudflare architecture reference only; its old site code and functionality are not product dependencies.

## Current implementation

- React + Vite + TypeScript
- Cloudflare Vite plugin, Wrangler, and Hono Worker
- Desktop-inspired workspace shell with ribbon, file explorer, tabs, document pane and right sidebar
- File tree, local search, bookmarks, starter graph preview, note outline and properties
- Read/edit modes, Markdown preview, new/rename/duplicate/delete note actions
- Split pane by dragging a note tab into the second pane
- Command palette, keyboard shortcuts, context menus and appearance settings
- Browser-local note persistence for prototype use only

The current localStorage persistence is deliberately temporary. It is not a substitute for the planned D1/R2 backend or an authentication boundary.

## Local development

Requires Node.js 22.12+.

```sh
npm install
npm run dev
```

## Validation

```sh
npm run typecheck
npm run build
```

Deploy only after Cloudflare resources and the single-owner access gate have been configured:

```sh
npm run deploy
```

## Repository structure

```text
src/
  app/
    App.tsx
    App.css
    icons.tsx
    MarkdownView.tsx
    starter-notes.ts
  styles/
worker/
docs/
```

## Security baseline

- The site is private and single-owner.
- Never put secrets in browser code or committed files.
- Do not expose R2 objects publicly.
- Enforce access on the Worker for every private API and object operation.
- Do not execute scanning tools inside Workers; use the application to document authorized work and import results from a separate authorized environment.
