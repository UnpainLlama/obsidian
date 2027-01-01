# Implementation roadmap

The core single-owner vault and first end-to-end pentest workflow now exist. The latest implementation adds structured assessment records, basic Canvas/Bases, report export and an offline application shell. Remaining items below are explicit unfinished work, not implied completed features.

1. Product definition and single-owner security model — implemented.
2. Obsidian theme, layout and interaction research — baseline implemented; visual polish remains.
3. React/TypeScript and Cloudflare Worker foundation — implemented.
4. Design system and theme engine — baseline dark/light and accent controls implemented; editor preferences remain.
5. Application shell, panels, tabs and workspace behavior — baseline implemented.
6. Single-owner Access protection and D1 schema — baseline implemented; production Access configuration remains external.
7. File explorer and document management — nested folders and note CRUD implemented; attachment-level note management remains.
8. Markdown editor and reading view — implemented.
9. Search, tags, links and backlinks — implemented.
10. Graph visualization — basic graph implemented; advanced graph controls remain.
11. Canvas workspace — persistent boards, text/reference nodes, draggable cards, labeled connections, background panning, wheel/button zoom, persisted viewport state, and card edit/delete controls implemented; richer node types and connection editing remain.
12. Bases and structured views — saved typed views filter assets, findings, observations and remediation; richer columns, formulas, grouping and query builder remain.
13. Productivity tools, templates, command palette and settings — searchable command palette, navigation/create-folder/bookmark/Trash/reindex commands and basic appearance settings implemented; template manager, editor/file-link preferences, hotkey management and additional commands remain.
14. R2 attachments and initial engagement/finding/evidence workflows — implemented; richer evidence previews, bulk handling, retention and encryption remain.
15. Pentesting modules — engagement-linked asset inventory, explicit scope states, observations, finding/evidence and finding/asset linkage, severity/status/detail editing, remediation actions, reusable test cases/run history and Markdown reporting implemented; asset discovery integrations and richer evidence verification workflows remain.
16. Offline-first PWA and synchronization — installable shell and cached navigation/static assets implemented; authenticated API data is deliberately never cached; startup conflict snapshots now have explicit keep-local/keep-server/keep-both resolution; background sync remains.
17. Import, export and report generation — per-engagement Markdown reports, JSON/CSV structured exports, versioned whole-vault JSON backup/additive restore and Markdown file/folder import implemented; portable R2 binary backup remains.
18. Extension/integration architecture — not implemented.
19. Security and privacy hardening — owner-only API gate, validation, private evidence downloads, no-store API responses, same-origin mutation checks, static `_headers` CSP/security policy and an initial threat model implemented; deployed-host verification, application-level encryption, rate limiting, retention controls and independent security audit remain.
20. Testing, performance and accessibility — CI dependency audit, lockfile-backed `npm ci`, D1 migration/typecheck/build/API smoke coverage, and Chromium Playwright regression tests for workspace navigation, settings, Canvas and sync-conflict recovery; load/performance budgets, accessibility audit and cross-browser verification remain.
21. Production deployment, backups and operations — not completed; requires real Cloudflare D1/R2 resources, Access configuration, production secrets and a tested backup/restore process.

## Release gates

- Keep `package-lock.json` committed and use `npm ci`; high-severity dependency advisories fail CI.
- Run the D1 API smoke suite and Chromium Playwright regressions on every pull request.
- The application remains single-owner throughout all phases.
- No multi-user administration or organization concepts are introduced.
- No old Noodlebin site features or frontend code are carried forward.
- Production deployment is separate from repository implementation and must not use placeholder bindings.
