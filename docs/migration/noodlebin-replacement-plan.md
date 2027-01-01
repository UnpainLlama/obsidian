# Noodlebin replacement and data migration plan

## Objective and boundaries

Replace the old Noodlebin application with the single-owner Pentest Knowledge Workspace in this repository. Noodlebin is a source of user-visible behaviours and data-format knowledge, not a codebase to transplant wholesale. Keep the old deployment available as a rollback target until the replacement is verified.

This preparation does not change production routing, DNS, Cloudflare bindings, the old repository, the private data repository, or source R2 objects. The product remains single-owner. Do not import Noodlebin's app password, credentials, or legacy session cookies. The replacement uses the Cloudflare Access owner gate already implemented here.

## Repository and runtime inventory

| Area | Noodlebin | Replacement |
|---|---|---|
| Hosting | Cloudflare Pages Functions | Cloudflare Worker + Vite/React |
| Persistence | Private R2 bucket, binding `BUCKET` | D1 for structured records; private R2 for evidence files |
| Archive index | `index.json`, version 1, `nodes` array | Relational D1 tables |
| Note body | `notes/{id}.html`, fetched by ID | Markdown in D1 `notes.content` |
| Binary files | `files/{id}.{ext}` in R2 | Current R2 model is evidence attachments linked to evidence records |
| Temporary uploads | `_staging/{random-id}` | Direct private R2 upload plus D1 metadata |
| Concurrency | R2 ETag revision + short lock; index published after object writes | D1 note revision compare-and-update |
| Authentication | App password and signed HttpOnly cookie | Cloudflare Access JWT, one configured owner |

Noodlebin's index nodes use compact fields including `id`, `p` (parent), `k` (node kind), `t` (title), timestamps, deletion state and file metadata. A node can represent a note, folder or uploaded file. Note bodies are separate R2 objects. Noodlebin auto-saves after a short delay and rejects stale archive writes using a revision token.

The private `noodlebin-data` repository must be treated as sensitive. Do not fetch or migrate `auth/credentials.json`, password hashes, passkeys, tokens, session secrets or other authentication material. The public Noodlebin README and current runtime code describe R2 as the app's runtime store; verify the configured Cloudflare bucket and production project before treating any other copy as authoritative.

## Behaviour parity and replacement gaps

The new workspace already provides Markdown notes, nested folders, bookmarks, search, tags, wiki links, backlinks, graph, split view, revisions, pentest engagements, findings, asset scope, observations, remediation, test cases/runs, Canvas, Bases, reports and evidence attachments.

The following Noodlebin behaviours need an explicit parity decision or implementation before production cutover:

1. **Generic file nodes.** Noodlebin files are first-class archive-tree nodes and can exist without a finding/evidence record. The replacement currently models uploads as evidence attachments tied to an evidence record. Add a general vault-file model (or a clearly designed note-attachment model); do not force unrelated user files to become pentest evidence.
2. **HTML-to-Markdown conversion.** Convert legacy HTML note bodies with a controlled converter and sanitization pass. Preserve headings, paragraphs, lists, tables, code, links, emphasis and image references. Never execute or directly render imported HTML.
3. **Embedded files and previews.** Rewrite legacy local URLs such as `/api/files/{id}.{ext}` to an authenticated replacement file route. Preserve names, MIME, sizes and SHA-256. Noodlebin previews selected image formats, PDF and audio; the new evidence allowlist is narrower. Decide AVIF/audio support and force HTML, SVG, scripts and unknown types to download as attachments.
4. **Tree semantics.** Preserve parent-child relationships, folder paths, original timestamps, deleted state, sibling ordering and bookmark references. The current replacement sorts folders and notes alphabetically, so ordering parity is not automatic.
5. **Temporal search.** Noodlebin has date-oriented filters (month/year/week). Add useful created/updated date filters and a timeline before cutover.
6. **Trash and revisions.** Provide visible recovery controls and prove deleted notes and prior revisions can be restored. Preserve deleted records rather than silently dropping them.
7. **Offline and concurrency.** Preserve local edits on divergence, show a conflict-resolution path, and ensure stale saves cannot overwrite newer content.
8. **Upload lifecycle.** Define cleanup for abandoned staged uploads and keep metadata/object state consistent through deletion and restore.
9. **Authentication.** Replace legacy password sessions with Cloudflare Access and verify the owner email/audience on the deployed hostname. Never reuse legacy credential material.

## Data migration design

### Source snapshot

1. Identify the actual legacy Pages project, account, production branch, R2 binding and bucket name. Confirm the deployed project points at the expected private bucket.
2. Keep the old application unchanged until the final read-only migration window.
3. Export `index.json`, every referenced `notes/{id}.html` object, every `files/{id}.{ext}` object, and all node metadata needed for filenames, timestamps, parent links, MIME types and deletion state.
4. Generate a manifest with source key, node ID, byte size, MIME type and SHA-256. Compare counts and hashes before importing.
5. Make an independent, versioned backup of the source bucket and verify that it can be read back.

### Transform and import

1. Parse the v1 archive index as untrusted structured input. Validate unique IDs, parent references, allowed node kinds, safe file extensions, timestamps and size limits.
2. Convert HTML to Markdown using an explicit allowlist. Preserve structure while removing scripts, event handlers, active embeds, forms, iframes and unsafe URL schemes.
3. Import notes while preserving source IDs through an explicit ID map. Preserve folders and parent paths; record collisions and unresolved parents in a migration report rather than guessing.
4. Import generic files into a dedicated vault-file model and private R2 destination. Store original filename, media type, size, checksum, source key and destination key. Rewrite embedded media references to the new authenticated route.
5. Preserve Trash entries and timestamps. Do not turn soft-deleted records into active notes.
6. Rebuild tags, search, wiki links, backlinks and graph indexes only after primary records are imported.
7. Retain a source-to-target mapping and an HTML conversion report so every imported item is traceable.

## Staging and reconciliation

Use a dedicated staging D1 database and private staging R2 bucket, never the live destination.

- Run the converter twice and verify deterministic output.
- Compare note counts by kind and folder.
- Compare file counts, sizes and SHA-256 digests.
- List orphaned index nodes, missing note bodies, dangling file references and unresolved embedded-media links.
- Test editing, revisions, Trash, file previews/downloads, mobile layout, offline conflict handling, temporal search, bookmarks, internal links and every pentest workflow.
- Run a final delta migration after writes are frozen. Do not run two writable versions against the same archive.

## Cutover sequence

1. Confirm a verified, restorable source backup and a complete staging import report.
2. Configure the new Worker with the correct D1 database, private R2 bucket, Cloudflare Access application and owner-only policy.
3. Verify the production hostname through the Access gate, owner validation, file downloads and backup endpoints.
4. Freeze Noodlebin writes, take the final delta snapshot, import it and reconcile counts and hashes.
5. Switch the production route/custom domain to the new Worker only after every go/no-go item passes.
6. Keep the old Pages deployment and source bucket intact and read-only for rollback.

## Rollback

If a blocking issue appears, route the hostname back to the unchanged Pages deployment. Freeze writes to one side before reconciling data. Never run both applications as simultaneous writers to the same archive. Preserve the post-cutover D1/R2 backup before any rollback that could discard new notes or evidence.

## Go/no-go checklist

- [ ] Source R2 snapshot has a verified manifest and independent backup.
- [ ] Every note, folder, file, timestamp, deleted entry and bookmark is accounted for.
- [ ] HTML-to-Markdown conversion has a reviewable report; no active HTML is executed.
- [ ] Generic file storage exists independently of pentest evidence.
- [ ] Every legacy preview type has a deliberate preview/download policy.
- [ ] Search, temporal filters, sort order and Trash have parity.
- [ ] Conflict handling preserves offline edits and exposes a clear resolution flow.
- [ ] Staging counts and file SHA-256 values reconcile.
- [ ] Cloudflare Access owner-only gate and production D1/R2 bindings are verified.
- [ ] Rollback routing and data reconciliation are tested.

**Production cutover is not part of this preparation.** Keep both legacy repositories, the old deployment and source R2 objects untouched until the go/no-go criteria are satisfied.
