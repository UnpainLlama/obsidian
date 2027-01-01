# Implementation roadmap

The work is staged so each layer can be reviewed before the next one is built. Steps 1–10 have their initial application foundation implemented; advanced workspace and operational phases remain ahead.

1. Product definition and single-owner security model.
2. Obsidian theme, layout and interaction research.
3. React/TypeScript and Cloudflare Worker foundation.
4. Design system and theme engine.
5. Application shell, panels, tabs and workspace behavior.
6. Single-owner access protection and D1 schema.
7. File explorer and document management.
8. Markdown editor and reading view.
9. Search, tags, links and backlinks.
10. Graph visualization.
11. Canvas workspace.
12. Bases and structured views.
13. Productivity tools, templates, command palette and settings.
14. R2 attachments and initial engagement/finding/evidence workflows (implemented); advanced evidence handling remains.
15. Pentesting modules: engagements, scope, assets, hosts, observations, findings, evidence and remediation.
16. Offline-first PWA and synchronization.
17. Import, export and report generation.
18. Extension/integration architecture.
19. Security and privacy hardening.
20. Testing, performance and accessibility.
21. Production deployment, backups and operations.

## Release gates

- The application remains single-owner throughout all phases.
- No multi-user administration or organization concepts are introduced.
- No old Noodlebin site features or frontend code are carried forward.
- Each phase includes acceptance criteria and verification.
- Production deployment is separate from the repository scaffold.
