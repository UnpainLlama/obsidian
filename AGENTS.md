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
- Enforce owner-only access and input validation in the Worker, not in the browser.
- Keep secrets out of source control and frontend bundles.
- Keep API routes under `/api/`.
- Add schema changes as versioned SQL migrations.
- Note updates must use optimistic revision checks; never silently overwrite a newer remote version.
- Keep local browser data as a cache/fallback, not as the authoritative production database.

## Security model

- Cloudflare Access protects the one owner's site.
- The Worker validates the Access JWT signature and expected owner email.
- Local bypass is permitted only on loopback hosts with `ALLOW_LOCAL_DEV=true`.
- No user, organization, team, membership, or tenant tables exist.
- Sensitive evidence and secrets require a separate encryption/retention design.
- Pentesting integrations are for authorized assessment workflows. The Cloudflare Worker is not a scanning machine.

## Workflow

- Read architecture documentation before changing foundational decisions.
- Update documentation when architecture or product behavior changes.
- Run typecheck/build/tests when available and report checks that could not be run.
- Do not claim a deployment succeeded unless Cloudflare confirms it.
