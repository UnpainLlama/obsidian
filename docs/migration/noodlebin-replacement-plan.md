# One-shot Noodlebin source replacement and Cloudflare cutover

## Decision

Replace the application source in `UnpainLlama/noodlebin` in one controlled operation with the completed and validated application from `UnpainLlama/obsidian`.

This is a **source-code replacement**, not a Git merge of the two applications and not a data migration. Do not build or use an importer, HTML-to-Markdown converter, ID mapper, archive transformer or legacy R2-to-D1 migration pipeline for this cutover.

The Obsidian repository is the source of truth for the replacement application. Noodlebin is the destination repository and the existing Cloudflare project/hostname context. The old Noodlebin application code and features are not to be carried forward merely for compatibility.

Keep the product single-owner. Do not add registration, invitations, organizations, teams, memberships, tenants, role management, account switching, collaboration or multi-user settings.

## What is replaced

In one atomic repository update, replace the tracked application source in `UnpainLlama/noodlebin` with the complete contents of the selected, tested Obsidian release commit. This includes the React/Vite frontend, Worker API, D1 migrations, R2 evidence handling, tests, scripts, documentation, CI workflow, Wrangler configuration and required project metadata.

Do not selectively transplant old Noodlebin files or preserve its Pages Functions, password login, HTML editor, R2 index implementation, legacy import scripts or old app UI. Do not combine the old and new package manifests.

Before writing to Noodlebin:
1. Finish the Obsidian work and merge its accepted implementation into `UnpainLlama/obsidian` main, or otherwise identify one immutable validated commit as the release source.
2. Run the full CI validation on that exact commit and record its SHA.
3. Create a recoverable pre-replacement reference for Noodlebin (tag or branch) and record its current main SHA.
4. Verify that the destination repository's old source can be restored independently of the new deployment.
5. Build the replacement tree from the Obsidian commit and update Noodlebin main as one coherent commit. Do not expose a half-copied repository state.

## Data boundary: no legacy importer

The existing Noodlebin R2 archive is **not converted or imported** into the new D1 vault.

The legacy archive currently uses:
- `index.json` for its tree and metadata.
- `notes/{id}.html` for note bodies.
- `files/{id}.{ext}` for uploaded files.
- `_staging/{random-id}` for temporary uploads.

The replacement application uses D1 for its structured vault records and a separate private R2 bucket for evidence attachments. These storage models are incompatible by design, and copying the old repository code does not make the old data readable by the new application.

Operational rules:
- Leave the existing `noodlebin-data` R2 bucket and its objects untouched.
- Do not fetch or expose the private `noodlebin-data` repository as part of this source replacement.
- Do not copy old passwords, password hashes, session cookies, signing secrets or other authentication material.
- Configure the replacement with its own D1 database and private evidence R2 bucket.
- The new vault starts with no migrated legacy notes, files, bookmarks or archive history.
- Keep the old Pages deployment and its old bucket available as a separate rollback/reference option until the new Worker is verified.
- If the old archive must remain accessible, retain its old deployment on a separate, controlled legacy URL. Do not connect the old archive bucket to the new Worker as though it were a D1 database.

## Replacement runtime

The old application is a Cloudflare Pages Functions application with a private R2 archive and password-issued session cookie.

The replacement is a Cloudflare Worker application using:
- React + TypeScript + Vite for the frontend.
- Hono on Cloudflare Workers for the API.
- Cloudflare D1 for notes, folders, revisions and structured pentest records.
- A private R2 bucket for evidence attachments and screenshots.
- Cloudflare Access for the single owner.
- Wrangler migrations and deployment configuration.

The existing Pages project configuration cannot simply be assumed to deploy the new Worker. Before cutover, identify the actual Cloudflare account, Pages project, Worker service, D1 database, R2 bucket, Access application, hostname and route. Confirm who owns each resource and whether the current domain is attached to Pages.

## Cloudflare preparation

1. Create or identify the production D1 database for the replacement. Replace the placeholder database UUID in `wrangler.jsonc` with the verified database ID.
2. Create or identify the private evidence R2 bucket and confirm the `EVIDENCE_BUCKET` binding.
3. Apply all D1 migrations remotely and verify the resulting schema.
4. Configure Worker variables/secrets for the Cloudflare Access team domain, audience and owner email. Do not reuse Noodlebin's app password or session secret.
5. Configure the Cloudflare Access application and owner-only policy for the intended production hostname.
6. Deploy and validate the Worker on its temporary `workers.dev` hostname or a staging hostname before changing the production route.
7. Confirm static assets, SPA fallback, API routes, authenticated evidence upload/download, vault backup/restore and owner rejection behaviour.
8. Confirm production observability and a way to roll back the hostname/route to the old Pages deployment.

Do not put production secrets in GitHub files, commits, examples or logs.

## Validation gates

The replacement is eligible for the one-shot repository update only after:
- The exact Obsidian release commit passes typecheck, build and D1 API smoke tests.
- The remaining product requirements are implemented and reviewed.
- The dependency lockfile and CI dependency policy are settled.
- Browser-level smoke/regression checks cover the main workspace and pentest workflows.
- D1 production migrations run successfully against the intended database.
- R2 evidence upload, download and deletion work with the intended private bucket.
- Cloudflare Access accepts only the configured owner on the intended hostname.
- The Worker works on a staging hostname without relying on the old Pages runtime.
- A pre-replacement Noodlebin source reference and old Pages rollback path have been verified.

Passing GitHub CI alone is not sufficient for production cutover.

## One-shot cutover sequence

1. Freeze changes to both repositories while recording the exact source and destination commit SHAs.
2. Create and verify the Noodlebin pre-replacement tag/branch.
3. Copy the complete Obsidian release tree into Noodlebin and publish it as one commit on Noodlebin main. Preserve the Obsidian repository as the development/source repository.
4. Verify the destination tree matches the chosen Obsidian release tree, apart from explicitly documented destination-only metadata if any.
5. Configure the destination Cloudflare project to deploy as a Worker using Wrangler. Do not assume the old Pages build configuration remains valid.
6. Deploy to staging and perform the full validation gates again against the destination repository.
7. Deploy the Worker to production while leaving the old Pages deployment and legacy R2 bucket intact.
8. Switch the production hostname/route to the Worker only after validation succeeds.
9. Verify login/access, app shell, notes, structured pentest workflows, backups, evidence uploads/downloads and error handling from the production hostname.

## Rollback

If the Worker or production route fails:
1. Switch the hostname/route back to the unchanged old Pages deployment.
2. Keep the new Worker, D1 database and evidence bucket intact for diagnosis.
3. Do not delete or overwrite the legacy R2 bucket.
4. Preserve a backup of any new D1/R2 data created after cutover before attempting another deployment.
5. Restore Noodlebin's source branch/tag only when a code rollback is needed; do not confuse a repository rollback with a Cloudflare routing rollback.

Never run both applications as simultaneous writers to the same archive. They have separate storage models and the old archive is not synchronized with the new vault.

## Explicit non-goals

- No Noodlebin-to-Obsidian data importer.
- No HTML-to-Markdown conversion pipeline.
- No legacy R2 archive to D1 transfer.
- No preservation or transplantation of the old Noodlebin application code.
- No reuse of legacy password/session credentials.
- No production route, DNS or Pages binding change during preparation.
- No deletion or mutation of the old Noodlebin R2 archive.
