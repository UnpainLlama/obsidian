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
- Saved Bases filters across assets, findings, observations and remediation; Canvas cards with persistent drag, pan, zoom, editing and labeled connections
- Per-engagement Markdown reports and structured JSON/CSV exports
- Markdown file/folder import as new notes, without overwriting existing notes
- Versioned whole-vault JSON backup with atomic additive no-overwrite restore and attachment metadata (R2 bytes are kept separate)
- R2 evidence uploads with a 25 MiB allowlist, SHA-256 metadata and authenticated downloads
- Optimistic revision checks, restorable note revisions and a visible Trash with note recovery
- Single-owner Cloudflare Access verification
- Local loopback-only development bypass
- Wrangler D1 migration and setup scripts

Vault JSON backup/restore includes notes, folders, revisions, structured assessment data and attachment metadata; R2 attachment bytes still require an independent bucket backup. Restore uses a bounded D1 batch and fails as a unit if referenced records are invalid. Canvas now supports freeform card movement, background panning, wheel/button zoom, persistent viewport state, card editing and deletion. Bases remain saved typed views with basic resource filters rather than a formula/query builder. Sync conflicts now open an explicit recovery flow to keep local versions, keep server versions, or keep both as separate recovered notes; background sync remains out of scope. Production R2 binary backup, advanced Base queries, full settings/templates, integration framework, independent security review, rate limiting, encryption, cross-browser/accessibility/performance work and production operations remain outstanding.

## Local setup

Requires Node.js 22.12+.

```sh
npm ci
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

The local Access bypass works only for loopback hosts when `ALLOW_LOCAL_DEV=true` is set in `.dev.vars`.

## Offline behavior

The app is installable as a PWA. Its service worker caches the app shell and static build assets only. It never caches `/api/` responses, authentication tokens or evidence files. The editor keeps a browser cache fallback and optimistic-revision sync behavior. If the cached vault differs from D1 at startup, synchronization pauses and presents local/server snapshots for review. The owner can keep local versions, keep the server versions, or keep both as separate recovered notes. Snapshots remain in browser storage until the selected recovery completes.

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
npm ci
npm run typecheck
npm run build
npm run test:smoke
npm run test:e2e
npm run deploy
```

CI audits the resolved npm dependency tree, applies local D1 migrations, typechecks, builds, exercises the Worker/D1/R2 API and runs Chromium browser regression tests. Browser tests require Chromium (`npx playwright install chromium`).

Do not deploy with the placeholder D1 UUID or without the Cloudflare Access owner gate configured.

## Migration of this project

The completed implementation will later replace the existing application in `UnpainLlama/noodlebin`. Noodlebin is used only as a reference for its Cloudflare environment; its old application code and functionality are not retained.


## Noodlebin replacement preparation

The one-shot source replacement, runtime preparation, staging gates, cutover and rollback procedure are documented in [the Noodlebin replacement plan](docs/migration/noodlebin-replacement-plan.md). No legacy data importer is part of the agreed cutover. This preparation branch does not change production routing or legacy data.
