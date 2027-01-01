export type NoteDocument = {
  id: string;
  title: string;
  folderPath: string;
  content: string;
  updatedAt: string;
  revision?: number;
  createdAt?: string;
};

export const starterNotes: NoteDocument[] = [
  {
    id: "welcome",
    title: "Welcome.md",
    folderPath: "00 - Start Here",
    updatedAt: "2027-01-01T10:00:00.000Z",
    content: `# Your security knowledge, organized.

Welcome to your personal pentesting workspace.

This workspace borrows Obsidian's **visual language and interaction model** while building its own storage, editor, and security workflows.

> [!info] Single-owner workspace
> This installation is designed for one owner. It has no teams, organizations, invitations, or user switching.

## Start with a clear structure

- [ ] Create a note for your current learning objective.
- [ ] Record the scope and rules of engagement before an assessment.
- [ ] Keep observations separate from confirmed findings.
- [ ] Attach evidence to the relevant host and finding.
- [ ] Record remediation and verification results.

## A useful note can connect to other notes

Use folders for broad organization and links for relationships. A host can link to its services, observations, vulnerabilities, and evidence without duplicating the same information.

## Workspace areas

| Area | Purpose |
| --- | --- |
| Engagements | Scope, assets, test activity and results |
| Knowledge | Techniques, tools and research |
| Templates | Repeatable note structures |
| Reports | Assessment deliverables |

Pentest Workspace is currently running as a local interface prototype. Notes are stored in this browser until the D1 and R2 persistence phases are implemented.
`,
  },
  {
    id: "scope",
    title: "Scope & Rules of Engagement.md",
    folderPath: "Engagements / Internal Lab",
    updatedAt: "2027-01-01T10:30:00.000Z",
    content: `# Scope & Rules of Engagement

> [!warning] Authorization checkpoint
> Only test systems for which written authorization and a defined scope exist. Record exclusions and stop conditions before testing.

## Assessment details

| Property | Value |
| --- | --- |
| Assessment | Internal training lab |
| Status | Planning |
| Owner | Me |
| Start date | 2027-01-01 |

## In-scope assets

- Add explicitly authorized hostnames and IP ranges.
- Record the source of authorization.
- Note permitted testing windows.
- Identify rate limits and prohibited techniques.

## Out of scope

- Third-party infrastructure without explicit authorization.
- Denial-of-service or destructive testing unless separately approved.
- Social engineering unless explicitly included.

## Stop conditions

1. Unexpected service impact.
2. Access to data outside the approved test dataset.
3. Discovery of a system not listed in scope.
4. Any request from the system owner to pause testing.

## Activity log

Record each test activity with its timestamp, target, tool, result, and related evidence.
`,
  },
  {
    id: "recon",
    title: "Reconnaissance Workflow.md",
    folderPath: "Knowledge / Reconnaissance",
    updatedAt: "2027-01-01T11:05:00.000Z",
    content: `# Reconnaissance Workflow

Reconnaissance should produce traceable observations, not just a pile of command output.

## Workflow

1. Confirm scope and exclusions.
2. Collect passive public information where authorized.
3. Identify in-scope domains and hostnames.
4. Validate discovered assets against the scope register.
5. Record exposed services and technologies using approved methods.
6. Preserve relevant output and timestamps.
7. Link observations to the affected asset.

## Observation template

| Field | Description |
| --- | --- |
| Asset | In-scope hostname or address |
| Source | Tool, public source, or manual observation |
| Observed at | UTC timestamp |
| Result | Concise factual observation |
| Confidence | Confirmed, likely, or unverified |
| Evidence | Screenshot, output, or reference |

## Good documentation habits

- Separate facts from assumptions.
- Keep raw output when it is relevant and safe to retain.
- Record tool versions and meaningful options.
- Avoid storing credentials in ordinary notes.
- Link the observation to the relevant engagement.
`,
  },
  {
    id: "web-security",
    title: "Web Application Testing.md",
    folderPath: "Knowledge / Web Security",
    updatedAt: "2027-01-01T11:40:00.000Z",
    content: `# Web Application Testing

A structured place for methodology notes and test observations.

## Assessment areas

### 1. Application mapping

- Entry points and application routes.
- Authentication and session boundaries.
- User-controlled input locations.
- File upload and download paths.
- API endpoints and trust boundaries.

### 2. Access control

- Record the expected access policy.
- Identify the object or function being tested.
- Compare permitted and denied behavior using authorized test accounts and data.
- Preserve minimal evidence.

### 3. Input handling

- Identify input sources and output contexts.
- Document server-side validation and encoding behavior.
- Record reproducible observations.
- Avoid changing production data.

### 4. Session management

- Cookie attributes.
- Session expiration.
- Logout behavior.
- Session invalidation.
- Sensitive actions and reauthentication.

## Finding quality checklist

- [ ] Clear affected component.
- [ ] Reproducible steps within scope.
- [ ] Observable impact.
- [ ] Evidence attached.
- [ ] Severity justified.
- [ ] Remediation is actionable.
`,
  },
  {
    id: "commands",
    title: "Command Reference.md",
    folderPath: "Knowledge / Command Reference",
    updatedAt: "2027-01-01T12:10:00.000Z",
    content: [
      "# Command Reference",
      "",
      "Store commands with their purpose, assumptions, safe execution context, and example output.",
      "",
      "## Command entry template",
      "",
      "- Name",
      "- Purpose",
      "- Environment",
      "- Authorization / scope",
      "- Command",
      "- Important options",
      "- Expected output",
      "- Interpretation",
      "- Related notes",
      "",
      "## Example: inspect local network interface configuration",
      "",
      "`ip address`",
      "",
      "**Purpose:** Review the addresses configured on the local machine.",
      "",
      "**Context:** Local system administration and lab preparation.",
      "",
      "## Documentation rule",
      "",
      "A command without context is difficult to reuse safely. Record what it does, where it is appropriate, and what its output means.",
    ].join("\n"),
  },
  {
    id: "report",
    title: "Technical Finding.md",
    folderPath: "Templates",
    updatedAt: "2027-01-01T12:30:00.000Z",
    content: `# [Finding title]

> Severity: [Critical / High / Medium / Low / Informational]

## Summary

Describe the issue in one concise paragraph.

## Affected assets

- [Asset and component]

## Description

Explain the technical cause and affected behavior.

## Evidence

- [Evidence reference]
- [Timestamp and relevant context]

## Reproduction

1. [Authorized step]
2. [Observed behavior]
3. [Expected behavior]

## Impact

Explain realistic consequences and assumptions.

## Remediation

Provide actionable corrective guidance.

## Verification

Record the retest date, method, and outcome.
`,
  },
];

export const initialBookmarks = ["welcome", "scope", "report"];
