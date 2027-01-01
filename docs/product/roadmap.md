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
11. Canvas workspace — persistent boards, note/text/reference node model and edge API implemented; advanced drag, zoom, pan and node editing UI remain.
12. Bases and structured views — saved typed views and basic asset filters implemented; richer columns, formulas, grouping and query builder remain.
13. Productivity tools, templates, command palette and settings — command palette and basic appearance settings exist; template manager, complete settings and command coverage remain.
14. R2 attachments and initial engagement/finding/evidence workflows — implemented; richer evidence previews, bulk handling, retention and encryption remain.
15. Pentesting modules — engagement-linked asset inventory, explicit scope states, observations, finding/evidence linkage, remediation actions, reusable test cases/runs and Markdown reporting implemented; asset discovery integrations, richer finding editing and verification workflows remain.
16. Offline-first PWA and synchronization — installable shell and cached navigation/static assets implemented; authenticated API data is deliberately never cached; background sync and conflict-resolution UI remain.
17. Import, export and report generation — per-engagement Markdown reports, JSON/CSV structured exports, and versioned whole-vault JSON backup/additive restore implemented; Markdown directory import and portable R2 binary backup remain.
18. Extension/integration architecture — not implemented.
19. Security and privacy hardening — owner-only API gate, validation, private evidence downloads, no-store API responses and safe attachment headers implemented; formal threat model, CSP/security-header review, encryption policy and independent security audit remain.
20. Testing, performance and accessibility — CI migration/typecheck/build/API smoke coverage; browser E2E, load/performance budgets, accessibility audit and cross-browser verification remain.
21. Production deployment, backups and operations — not completed; requires real Cloudflare D1/R2 resources, Access configuration, production secrets and a tested backup/restore process.

## Release gates

- The application remains single-owner throughout all phases.
- No multi-user administration or organization concepts are introduced.
- No old Noodlebin site features or frontend code are carried forward.
- Production deployment is separate from repository implementation and must not use placeholder bindings.
