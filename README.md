# Obsidian — Pentest Knowledge Workspace

A single-owner pentesting knowledge workspace inspired by Obsidian's desktop interaction model. This repository is the clean development project. It is not a fork or source-code copy of Obsidian.

## Product boundary

This is a **single-user application** for one owner. Do not add public registration, invitations, organizations, teams, memberships, tenants, role management, account switching, collaboration, or multi-user settings.

## Stack

- React + TypeScript + Vite
- CodeMirror 6 with Markdown language support
- Hono API on Cloudflare Workers
- Cloudflare D1 for notes, revisions, folders, assets, observations, findings, remediation, test cases, Canvas and Bases metadata
- Private Cloudflare R2 for evidence attachments and screenshots
- Browser localStorage as a temporary cache/fallback
- Installable PWA shell with offline navigation/static-asset caching (private API responses are never cached)
- Cloudflare Access JWT validation for the one owner

## Current implementation

- Obsidian-inspired workspace shell, file navigation, tabs, split reading pane, search, bookmarks and appearance settings
- CodeMirror 6 Markdown source editor
- Markdown reading renderer
- D1 notes API with create, list, read, update and soft-delete operations
- Persistent nested folders, including empty folders, with subtree moves and revision snapshots
- Markdown hashtag indexing and tag-based search filters
- FTS5 full-text search over titles, folders and note content
- Wiki-link resolution, incoming backlinks, outgoing links and a live relationship graph
- Engagement, finding and evidence records linked to notes
- Engagement-scoped asset inventory with explicit in-scope / out-of-scope / needs-review status
- Observation tracking, remediation actions and reusable test-case library with visible run history
- Finding-to-asset relationships with engagement-scope validation
- Saved Bases filters across assets, findings, observations and remediation; draggable Canvas cards and labeled connections
- Per-engagement Markdown reports and structured JSON/CSV exports
- Markdown file/folder import as new notes, without overwriting existing notes
- Versioned whole-vault JSON backup with atomic additive no-overwrite restore and attachment metadata (R2 bytes are kept separate)
- R2 evidence uploads with a 25 MiB allowlist, SHA-256 metadata and authenticated downloads
- Optimistic revision checks, restorable note revisions and a visible Trash with note recovery
- Single-owner Cloudflare Access verification
- Local loopback-only development bypass
- Wrangler D1 migration and setup scripts

Vault JSON backup/restore includes notes, folders, revisions, structured assessment data and attachment metadata; R2 attachment bytes still require an independent bucket backup. Restore uses a bounded D1 batch and fails as a unit if referenced records are invalid. The Canvas currently persists cards and edges but does not yet have a full freeform drag/zoom editor. Bases currently support saved typed views and basic asset filtering, not formulas or a full query builder. Full vault import/restore, background sync and conflict-resolution UI, integrations, formal security audit, CSP review, a11y/performance work and production operations remain outstanding.

## Local setup

Requires Node.js 22.12+.

```sh
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

The local Access bypass works only for loopback hosts when `ALLOW_LOCAL_DEV=true` is set in `.dev.vars`.

## Offline behavior

The app is installable as a PWA. Its service worker caches the app shell and static build assets only. It never caches `/api/` responses, authentication tokens or evidence files. The editor keeps a browser cache fallback and optimistic-revision sync behavior. If the cached vault differs from D1 at startup, synchronization pauses and preserves a local recovery snapshot instead of replacing the local copy.

## Remote D1 setup

```sh
npm run db:create
```

Replace the placeholder database UUID in `wrangler.jsonc` with the UUID printed by Wrangler, then:

```sh
npm run db:migrate:remote
```

Create the private R2 bucket with `npm run r2:create` before production deployment. Then configure a Cloudflare Access application for the one owner and set `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, and `OWNER_EMAIL` as Worker variables/secrets. See [D1 and access setup](docs/architecture/d1-and-access.md).

## Validation and deployment

```sh
npm run typecheck
npm run build
npm run deploy
```

Do not deploy with the placeholder D1 UUID or without the Cloudflare Access owner gate configured.

## Migration of this project

The completed implementation will later replace the existing application in `UnpainLlama/noodlebin`. Noodlebin is used only as a reference for its Cloudflare environment; its old application code and functionality are not retained.


## Noodlebin replacement preparation

The source inventory, behaviour-parity checklist, data conversion plan, staging sequence, cutover and rollback procedure are documented in [the Noodlebin replacement plan](docs/migration/noodlebin-replacement-plan.md). This preparation branch does not change production routing or legacy data.
