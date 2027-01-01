# Security threat model

**Product mode:** one private owner, one logical vault. This is an engineering threat model, not a certification or independent audit.

## Assets and data classification

- **High sensitivity:** pentest evidence, packet captures, HTTP archives, screenshots, logs, credentials accidentally captured in evidence, and finding details.
- **Private workspace data:** notes, revisions, scope inventory, asset identifiers, observations, findings, remediation records, test-case runs, Canvas boards and exports.
- **Authentication material:** Cloudflare Access JWTs and Worker configuration values. Owner identity and Access audience are configuration, not user-editable application records.
- **Availability assets:** D1 database, R2 bucket, browser-local note cache and versioned JSON backup.

The application is single-owner. There is no public registration, tenant, team or collaboration model.

## Trust boundaries and data flows

1. Browser to Cloudflare Access: Access authenticates the owner and supplies a signed JWT assertion.
2. Access to Worker: Worker code verifies the JWT signature and checks issuer, audience, expiry, not-before and the configured owner email.
3. Worker to D1: the Worker is the application path for structured metadata. API requests use server-side validation and private/no-store responses.
4. Worker to R2: evidence bytes are stored under generated opaque object keys. Downloads and deletion go through owner-protected Worker routes; no public object URL is exposed by the app.
5. Browser storage: note cache is local to the browser. The service worker caches only application-shell/static assets; it never caches /api/*, Access tokens or evidence.
6. Export/restore: versioned JSON backup exports D1 metadata. Restore is additive and does not overwrite IDs. R2 binaries are not included.

## Threats and controls

| Threat | Current control | Residual risk |
|---|---|---|
| Unauthorized access to notes/findings/evidence | Cloudflare Access JWT validation and exact owner-email match on API routers | Misconfigured Access, compromised owner identity, stolen browser session or incorrect production secrets can still grant access |
| Cross-origin browser use | No credentialed cross-origin API enablement; same-origin mutation checks; API security headers; static `_headers` CSP and `nosniff` policy | Confirm headers are served by the final Cloudflare Worker/asset route and test the deployed hostname |
| Evidence content-type spoofing | Extension/MIME allowlist, signature checks for common binary formats, nosniff, attachment-only disposition | Text formats may contain secrets or harmful content for downstream tools; signature checks are not malware scanning |
| Public evidence exposure | Private R2 binding and authenticated Worker downloads | A separately configured public custom domain or public bucket policy could bypass the application |
| Request forgery / cache leakage | No credentialed CORS, private no-store API responses, no API service-worker caching | Same-origin XSS could still act with the owner's active session |
| Malicious or oversized upload | 25 MiB limit, extension/MIME allowlist, safe filename handling, server-generated object key | No malware sandbox, AV scanner or quarantine service |
| Data loss / accidental overwrite | Revisions, soft deletion, JSON backup and additive ID-based restore | R2 bytes are excluded; a D1 JSON export alone is not a full disaster-recovery backup |
| Malformed backup / resource exhaustion | 8 MiB request cap, row limits, strict table/column allowlists, batched inserts | Restore has no dry-run preview or rollback UI; make an independent backup before importing |
| Excessive API requests | Input bounds and bounded list responses | Rate limiting, anomaly alerts and abuse budgets are not configured |
| Production configuration error | Deployment docs forbid placeholder D1 ID and require Access/R2 setup | Remote D1/R2, Access app, secrets, backups and production headers are not provisioned here |

## Operational rules

- Keep the R2 bucket private. Do not attach a public custom domain or enable public bucket access for evidence.
- Configure Cloudflare Access to allow exactly the owner identity and verify Worker owner-email/audience values match that application.
- Keep the D1 ID non-placeholder and use a separate staging environment for migration trials.
- Store independent encrypted D1 exports and R2 object backups outside the same Cloudflare account. Test restore before relying on it.
- Redact credentials, session cookies, API keys, personal data and unrelated third-party data before uploading evidence.
- Rotate Access configuration/secrets after suspected session or configuration compromise.
- Do not test assets until written authorization and scope are documented; keep unverified assets in needs_review.

## Explicitly not yet completed

- Independent security review / penetration test of this application.
- Verify the committed static `_headers` CSP and response-header policy is honored by the final Worker/asset route and deployed hostname.
- Content scanning/quarantine for uploaded evidence.
- Application-level encryption or customer-managed keys for R2/D1.
- Rate limiting, alerting and tested retention/deletion policies.
- Automated encrypted R2 backup, D1 PITR configuration review and a restore drill.
- Chromium Playwright smoke/regression tests now cover workspace navigation, settings, Canvas and sync-conflict recovery; accessibility audits, cross-browser coverage and broader UI/security regression coverage remain.