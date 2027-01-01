# Engineering rules

## Product constraints

- This is a single-owner application.
- Never add organizations, teams, memberships, invitations, tenant selectors, role administration, or user-management settings.
- Do not import or preserve Noodlebin's previous site implementation.
- Noodlebin is a future destination repository and a Cloudflare architecture reference only.
- Do not present this application as the Obsidian product or imply its proprietary source code is used.

## Technical constraints

- Use TypeScript for frontend and Worker code.
- Keep the frontend in `src` and the Hono Worker in `worker`.
- Use Cloudflare Workers and the official Vite plugin.
- Use D1 for structured records and R2 for binary attachments.
- Enforce access checks and validation in the Worker.
- Keep secrets out of source control and frontend bundles.
- Keep API routes under `/api/`.
- Add schema changes as versioned database migrations.
- Use small typed modules and tests for non-trivial behavior.

## Product architecture

- The owner has one personal workspace/vault. Do not build membership or tenant management.
- Sensitive evidence and secrets require explicit security design; ordinary server-side storage is not end-to-end encryption.
- Offline editing and conflict handling must be explicit; never silently overwrite newer data.
- Pentesting integrations are for authorized assessment workflows. The Cloudflare Worker is not a scanning machine.

## Workflow

- Read architecture documentation before changing foundational decisions.
- Update documentation when architecture or product behavior changes.
- Run typecheck/build/tests when available and report checks that could not be run.
- Do not claim deployment success unless Cloudflare confirms it.
