# D1 persistence and single-owner access

## Data model

The versioned migrations create:
- `notes`: the owner's Markdown notes and folder paths
- `note_revisions`: immutable snapshots captured before each successful update
- `folders`: persistent hierarchical folder paths, including empty folders
- `tags` and `note_tags`: normalized Markdown hashtag metadata
- `note_links`: resolved and unresolved wiki-link relationships
- `note_search`: an FTS5 index over note titles, paths, and Markdown content
- `engagements`: authorized assessment scope and lifecycle metadata
- `findings`: severity, state, affected target, impact and remediation notes
- `evidence_records`: evidence descriptions linked to notes and/or findings
- `attachments`: filename, media type, size, SHA-256 and private R2 object key

There are deliberately no user, organization, membership, team, or tenant tables.

## Local D1 setup

1. Copy `.dev.vars.example` to `.dev.vars`.
2. Install the locked dependencies with `npm ci`.
3. Apply the migration to Wrangler's local D1 database:

```sh
npm run db:migrate:local
npm run dev
```

The local-only Access bypass is accepted only for loopback hostnames and only when `ALLOW_LOCAL_DEV=true` is set in `.dev.vars`. Never set that variable in production.

## Create the remote database

Create the D1 database:

```sh
npm run db:create
```

Wrangler prints a real database UUID. Replace the all-zero placeholder `database_id` in `wrangler.jsonc` with that UUID, then apply the migration:

```sh
npm run db:migrate:remote
```

The placeholder UUID is only for local development. Do not deploy it.

## R2 evidence storage

The Worker binds the private `obsidian-evidence` R2 bucket as `EVIDENCE_BUCKET`. Local `wrangler dev` uses local R2 storage by default, so the CI smoke test does not require a real Cloudflare bucket. The binding is already declared in `wrangler.jsonc`.

For a real Cloudflare environment, create the bucket before deploying:

```sh
npm run r2:create
npx wrangler r2 bucket list
```

The configured bucket name is `obsidian-evidence`. R2 buckets are private unless public access is explicitly enabled; do not enable a public bucket domain or expose object keys. Files are served only through the authenticated Worker download route.

Upload policy:
- Maximum file size: 25 MiB.
- Accepted formats: PNG, JPEG, WebP, GIF, PDF, TXT, LOG, Markdown, CSV, JSON, XML, HAR, PCAP, PCAPNG and ZIP.
- Executable and active web formats such as HTML, SVG, JavaScript and EXE are not accepted.
- Image, PDF and ZIP uploads receive basic file-signature checks in addition to extension/MIME validation.
- The Worker computes and stores SHA-256. Downloads include the digest, use attachment disposition, `nosniff` and `private, no-store` caching.
- Attachments are never returned through a public object URL. Deletion removes the R2 object and soft-deletes its D1 metadata.

There is no application-level client-side encryption. Treat stored evidence as sensitive assessment data: redact credentials, session cookies, API keys and personal data before upload, and do not store raw secrets.

## Single-owner production access

Protect the site's hostname with a Cloudflare Access self-hosted application. Configure an Allow policy for the one owner's email address. The Worker independently validates the Access JWT signature, issuer, audience, expiry, and email claim before any notes API request is accepted.

Set these Worker variables/secrets in the production environment:

- `CF_ACCESS_TEAM_DOMAIN`: your Access team domain, for example `example.cloudflareaccess.com`
- `CF_ACCESS_AUD`: the Access application's Audience (AUD) tag
- `OWNER_EMAIL`: the one owner's exact email address

Use Cloudflare dashboard Worker variables/secrets or Wrangler secrets. Do not commit real values. If these settings are absent, private note APIs fail closed with `ACCESS_NOT_CONFIGURED`.

## API

- `GET /api/notes`: list active notes
- `POST /api/notes`: create a note (idempotent for a previously-created ID)
- `GET /api/notes/:id`: get one active note
- `PUT /api/notes/:id`: update using `expectedRevision`
- `DELETE /api/notes/:id`: soft-delete a note
- `GET /api/notes/:id/revisions`: list revision metadata
- `GET /api/vault/folders`: list folders
- `POST /api/vault/folders`: create nested folders
- `PATCH /api/vault/folders`: rename/move a folder subtree and its notes
- `DELETE /api/vault/folders?path=...`: delete an empty folder
- `POST /api/vault/reindex`: rebuild derived note indexes
- `GET /api/vault/export`: download a versioned JSON backup of notes, folders, revisions and structured D1 assessment records
- `POST /api/vault/import`: additive no-overwrite restore of a version 1 vault backup
- `GET /api/vault/search?q=...`: full-text search, optionally filtered by tag
- `GET /api/vault/tags`: list tags and note counts
- `GET /api/vault/notes/:id/links`: outgoing links and backlinks
- `GET /api/vault/graph`: graph nodes and resolved edges
- `GET|POST /api/evidence/engagements`: list and create assessment engagements
- `GET|POST /api/evidence/findings`: list and create findings
- `PATCH /api/evidence/findings/:id`: update finding severity/state/details and linked asset IDs
- `GET|POST /api/evidence/records`: list and create evidence entries
- `POST /api/evidence/records/:id/attachments`: upload an attachment to R2
- `GET /api/evidence/attachments/:id/download`: authenticated file download
- `DELETE /api/evidence/attachments/:id`: delete one R2 object
- `DELETE /api/evidence/records/:id`: delete an evidence entry and its R2 objects
- `GET|POST /api/pentest/assets`, `PATCH|DELETE /api/pentest/assets/:id`: inventory and scope
- `GET|POST /api/pentest/observations`, `PATCH /api/pentest/observations/:id`: assessment observations
- `GET|POST /api/pentest/remediation`, `PATCH /api/pentest/remediation/:id`: remediation actions
- `GET|POST /api/pentest/test-cases`, `POST /api/pentest/test-cases/:id/runs`: reusable procedures and run records
- `GET|POST /api/pentest/bases`, `DELETE /api/pentest/bases/:id`: saved structured views
- `GET|POST /api/pentest/canvases`, `GET|PUT /api/pentest/canvases/:id`: persistent boards
- `GET /api/pentest/reports/:engagementId/markdown`: engagement report
- `GET /api/pentest/export?format=json|csv`: structured workspace export

Updates use optimistic concurrency. A stale `expectedRevision` returns HTTP 409 and the current remote note. When startup finds local and D1 copies that differ, the app stores recovery snapshots, pauses automatic sync and asks the owner to keep local versions, keep server versions, or keep both as recovered notes. The snapshots are only cleared after the selected recovery completes successfully.

## Browser behavior

The UI starts with a local cache so the editor can render immediately. After the API connects:
- An empty D1 database is seeded from the local starter notes/cache.
- An existing D1 database is treated as canonical.
- Local-only note IDs not already present remotely are uploaded.
- Content edits are debounced and sent with the last known revision.
- Failed syncs and revision conflicts are surfaced in the status bar.

Write operations rebuild the derived search, tag, and wiki-link indexes. Evidence is created in the right-hand Evidence panel: optionally create an engagement, create a finding linked to the current note, select that finding, then attach a file. Each upload creates an evidence record and stores the bytes in R2 while D1 retains the metadata and integrity digest. Markdown hashtags such as `#recon` are normalized for filtering. Wiki links use `[[Note title]]` or `[[Folder/Note title]]`; links are resolved when the target exists and retained as unresolved relationships until it does. Folder renames snapshot affected notes and increment their revisions. Empty folders are persistent records rather than visual artifacts.

The browser cache is not a security boundary and is not end-to-end encrypted. It is a recovery aid, not a second authoritative backup. Sensitive evidence and secrets need a separate encryption and retention design before they are stored.

## Automated smoke test

The CI workflow installs the committed lockfile with `npm ci`, runs `npm audit --audit-level=high`, applies local D1 migrations, typechecks and builds the app, then starts a local Wrangler Worker with local D1 and R2 bindings. The API smoke test verifies note CRUD, nested folders, FTS5 search, tags, wiki links, backlinks, graph edges, revision snapshots, stale-revision rejection, engagement and finding creation, evidence metadata, R2 upload/download, SHA-256 integrity, safe download headers, object deletion, structured pentest records, Canvas viewport persistence/validation, Bases views, report generation, JSON/CSV export and empty-folder cleanup. Chromium Playwright tests exercise workspace navigation, Settings, Canvas card creation/zoom and sync-conflict recovery:

```sh
cp .dev.vars.example .dev.vars
npm run test:smoke
npx playwright install chromium
npm run test:e2e
```

## Structured pentest workspace (migration 0004)

Migration `0004_pentest_workspace.sql` adds single-owner structured records for:
- `assets` and their engagement scope state (`in_scope`, `out_of_scope`, `needs_review`)
- `finding_assets` relationships
- `observations` linked to engagements, assets and/or notes
- `remediation_actions` linked to findings
- reusable `test_cases` and `test_case_runs`
- `bases_views` with JSON filter/sort definitions
- `canvases`, `canvas_nodes` and `canvas_edges`

The Hono router mounted at `/api/pentest` applies the same exact single-owner Cloudflare Access check as the notes and evidence routers. It exposes asset, observation, remediation, test case/run, Bases, Canvas, report and export endpoints. Reports are generated in Markdown; structured exports are JSON or CSV. Evidence binaries are excluded from exports and remain in private R2.

The vault backup endpoints `GET /api/vault/export` and `POST /api/vault/import` transfer notes, folders, revisions and structured D1 assessment metadata as a versioned JSON file. Restore is additive and uses stable IDs with `ON CONFLICT DO NOTHING`; it never overwrites existing records. Derived search/tag/link indexes are rebuilt after restore. R2 attachment bytes are deliberately excluded, so keep an independent encrypted backup of the private R2 bucket for full evidence recovery.

## Offline application shell

The PWA manifest and service worker cache the app shell and static build assets for navigation. All `/api/` requests bypass the service worker entirely. This is deliberate: authenticated notes, findings, and evidence are not stored in a shared browser cache. The offline shell does not imply that remote writes or evidence downloads work without a connection.



## API response security headers

All /api/* responses receive Cache-Control: private, no-store; X-Content-Type-Options: nosniff; X-Frame-Options: DENY; Referrer-Policy: no-referrer; Permissions-Policy; Cross-Origin-Resource-Policy: same-origin; and a restrictive API-only Content Security Policy. Static asset headers and the application CSP must be configured and checked at the deployed hostname separately.

## Finding and asset relations

Findings may reference up to 50 assets through finding_assets. The API validates referenced assets and rejects cross-engagement links (unassigned assets may be attached to an engagement). Finding list responses include linked asset IDs for the workspace UI.
