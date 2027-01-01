# D1 persistence and single-owner access

## Data model

The first migration creates:
- `notes`: the owner's Markdown notes and folder paths
- `note_revisions`: immutable snapshots captured before each successful update
- `folders`: persistent hierarchical folder paths, including empty folders
- `tags` and `note_tags`: normalized Markdown hashtag metadata
- `note_links`: resolved and unresolved wiki-link relationships
- `note_search`: an FTS5 index over note titles, paths, and Markdown content

There are deliberately no user, organization, membership, team, or tenant tables.

## Local D1 setup

1. Copy `.dev.vars.example` to `.dev.vars`.
2. Install dependencies with `npm install`.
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
- `GET /api/vault/search?q=...`: full-text search, optionally filtered by tag
- `GET /api/vault/tags`: list tags and note counts
- `GET /api/vault/notes/:id/links`: outgoing links and backlinks
- `GET /api/vault/graph`: graph nodes and resolved edges

Updates use optimistic concurrency. A stale `expectedRevision` returns HTTP 409 and the current remote note. The client retains its unsaved local version rather than silently overwriting either copy.

## Browser behavior

The UI starts with a local cache so the editor can render immediately. After the API connects:
- An empty D1 database is seeded from the local starter notes/cache.
- An existing D1 database is treated as canonical.
- Local-only note IDs not already present remotely are uploaded.
- Content edits are debounced and sent with the last known revision.
- Failed syncs and revision conflicts are surfaced in the status bar.

Write operations rebuild the derived search, tag, and wiki-link indexes. Markdown hashtags such as `#recon` are normalized for filtering. Wiki links use `[[Note title]]` or `[[Folder/Note title]]`; links are resolved when the target exists and retained as unresolved relationships until it does. Folder renames snapshot affected notes and increment their revisions. Empty folders are persistent records rather than visual artifacts.

The browser cache is not a security boundary and is not end-to-end encrypted. Sensitive evidence and secrets need a separate encryption and retention design before they are stored.

## Automated smoke test

The CI workflow applies the local D1 migrations, builds the app, then starts a local Wrangler Worker and exercises the vault API. The smoke test verifies note CRUD, nested folder creation and moves, FTS5 content search, Markdown tag indexing, wiki-link resolution, backlinks, graph edges, revision snapshots, stale revision rejection, soft deletion, and empty-folder cleanup:

```sh
cp .dev.vars.example .dev.vars
npm run test:smoke
```
