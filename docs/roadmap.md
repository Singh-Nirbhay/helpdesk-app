# Project evolution

[Back to README](../README.md)

## Foundation — Milestones 1–6

Implemented scope:

- Authentication and role-based ticket access.
- Ticket creation, list, detail, controlled partial updates and assignment.
- Lookup data, SQL Server persistence and migrations.
- Concurrency protection, validation and structured API errors.
- Backend and frontend automated tests, local dependency audits and onboarding verification.

The foundation verification snapshot is dated December 2, 2026. Release/tag status should be updated after confirmation on the repository; no production deployment is implied.

## P1 — Workflow, audit and handover

Implemented:

- Centralized status-transition policy and schema migration.
- Append-only audit and handover history, with atomic ownership changes and RowVersion conflict recovery.
- Manager/Admin-controlled initial assignment; assigned Agent transfers and assignment-based Start Work.
- Public/customer and full/staff activity timelines with assignment-note redaction.
- Warm Graphite interface, session-safe ticket detail and list workspaces, search, status filtering and handover visibility.
- Consolidated regression and production build verification; see [testing](testing.md).

P1 is a development milestone, not a production release. Resolution Passport actions are reserved in the workflow policy but not exposed as completed workflows.

## Planned feature expansion

| Phase | Scope |
| --- | --- |
| P2 — Investigation Memory | Structured investigation steps, category action catalogue, repeat-prevention rules, justified retries, correction history and staff-only summaries |
| P3 — Resolution Passport | Versioned resolution evidence, requester verification, reopen and closure workflows, recurring issue links |
| P4 — Supporting capabilities | Comments/notes, SLA, idempotency and persistent notifications |

These are planned, not implemented. Later optional enhancements remain subject to scope and verification.

## Known limitations

- The transition policy is implemented, but resolution/verification/closure actions and an idempotent ticket-create contract remain planned.
- Remaining Angular development-tooling advisories are documented in [security](security.md#dependency-audit-snapshot).
- Browser-accessible session storage has security trade-offs; refresh-token rotation and MFA challenges are not implemented.
- Test database cleanup is explicit; see [testing](testing.md).
- The documented setup is local development, not production deployment.
