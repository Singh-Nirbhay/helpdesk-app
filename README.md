<p align="center">
  <img
    src="docs/assets/branding/helpdesk-hero.svg"
    alt="HelpDesk ticket management application"
    width="100%"
  />
</p>

# HelpDesk

**A full-stack ticket management application for customers and support teams.**

Customers can raise and track requests; support teams can review, assign and update tickets. P1 adds manager-controlled assignment, ownership-based work initiation, auditable handover and a role-scoped activity timeline to the ticket management foundation.

`.NET 10` · `Angular 21` · `SQL Server 2022` · `EF Core` · `Docker Compose`

[Workflow](#how-it-works) · [Architecture](#architecture) · [Engineering](#engineering-highlights) · [Verification](#verification) · [Quick start](#quick-start) · [Roadmap](docs/roadmap.md)

## Application Preview

These screenshots show the original foundation; the current interface uses the Warm Graphite design system and updated ticket workspaces.

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/screenshots/login.webp"
           alt="Login screen" />
      <p align="center">Authentication</p>
    </td>
    <td width="50%">
      <img src="docs/assets/screenshots/ticket-list.webp"
           alt="Ticket listing" />
      <p align="center">Ticket Overview</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/assets/screenshots/ticket-create.webp"
           alt="Ticket creation form" />
      <p align="center">Ticket Creation</p>
    </td>
    <td width="50%">
      <img src="docs/assets/screenshots/ticket-detail.webp"
           alt="Ticket management interface" />
      <p align="center">Ticket Management</p>
    </td>
  </tr>
</table>

## How it works

The implemented workflow separates assignment from status changes.

```mermaid
flowchart TD
    A[Customer or Admin creates ticket] --> B[New, unassigned]
    B --> C[Manager or Admin assigns eligible staff]
    C --> D[New, assigned]
    D --> E[Assigned staff starts work]
    E --> F[InProgress]
    D --> G[Authorized handover]
    F --> G
    G --> H[New owner, same status]
```

Assignment and handover do not change status. Assigned staff can also start work on reopened tickets. Resolution, verification and closure actions are reserved for the planned Resolution Passport.

### Who can do what?

| Capability | Customer | Agent | Manager | Admin |
| --- | --- | --- | --- | --- |
| View tickets | Own | All | All | All |
| Create | Yes | No | No | Yes |
| Edit title and description | Own New only | No | No | Yes |
| Edit category and priority | Own New only | Yes | Yes | Yes |
| Initially assign | No | No | Yes | Yes |
| Transfer an assigned ticket | No | Own assigned only | Yes | Yes |
| Start work | No | Own assigned only | Own assigned only | Own assigned only |
| View activity | Public events on own tickets | Full timeline | Full timeline | Full timeline |

All edits and ownership changes require a non-closed ticket; Start Work requires New or Reopened. Handover requires an eligible staff recipient and a reason. All operations are subject to server-side validation. Hiding a control in the UI does not grant or revoke API access.

## Architecture

A single Angular application communicates with a layered ASP.NET Core API, backed by SQL Server. Docker Compose currently provisions the database, not the frontend or API.

<img src="docs/assets/diagrams/system-architecture.svg" alt="HelpDesk system architecture" width="600">


| Layer | Technology and responsibility |
| --- | --- |
| Frontend | Angular standalone components, signals, Reactive Forms and RxJS |
| API | ASP.NET Core, C#, FluentValidation, OpenAPI and Scalar |
| Identity | ASP.NET Core Identity and signed JWTs |
| Persistence | EF Core, SQL Server migrations, unique ticket numbers and RowVersion |
| Quality | xUnit, Moq, SQLite in-memory, SQL Server integration tests, Vitest and Angular TestBed |

Explore the [backend architecture](docs/architecture/overview.md) and [domain data model](docs/architecture/data-model.md).

## Engineering highlights

| Problem | Implemented approach |
| --- | --- |
| Access to another customer's ticket | Scope queries to the caller; invisible tickets return 404 |
| Unauthorized field changes | Enforce role and status rules in the service layer |
| Concurrent editing | Reject stale RowVersion values and catch database concurrency conflicts |
| Unclear API failures | Structured ProblemDetails, validation errors and trace identifiers |
| Stale authentication state | Session restoration, expiry handling and stale-response protection |
| Conflicting ticket identifiers | SQL Server sequence plus unique index on ticket number |
| Lost ownership history | Append-only handover records and field-level audit events |
| Internal history exposure | Role-scoped activity timeline and assignment-note redaction |
| Cross-session UI state | Session-scoped reads, drafts and mutation responses |

### Preventing lost updates

Two agents can open the same ticket. The first valid update changes its version; the second cannot silently overwrite it using the old version.

<img src="docs/assets/diagrams/optimisticConcurrency.png" alt="HelpDesk system architecture" width="600">

V1 and V2 represent opaque version values, not literal integer counters sent by the API. See [security and reliability](docs/security.md) for the complete explanation and limitations.

## Verification

P1 workflow regression snapshot (December 21, 2026; local verification reported by the project developer):

| Suite | Recorded passing tests |
| --- | ---: |
| Backend | 459 |
| Frontend (26 spec files) | 701 |
| **Total** | **1,160** |

Application and test TypeScript compilation and the Angular production build passed. Backend regression uses an isolated SQL Server test database. Test counts are not code-coverage percentages. See [testing and release checks](docs/testing.md).

SEC-001 remains a production-release blocker. See the [security record](docs/security/frontend-dependency-risk.md) for historical audit evidence, local-development controls and the remediation gate. Passing builds and a development milestone merge do not establish production security clearance.

## Quick start

For Windows PowerShell, install a compatible .NET 10 SDK, Node.js 22.12+ within the 22.x line, Docker Desktop and EF Core CLI 10.x. See [Getting started](docs/getting-started.md) for exact tested versions and complete commands.

1. Clone the repository and configure a local `.env` using `.env.example`.
2. Start SQL Server with `docker compose up -d`.
3. Configure backend User Secrets, apply migrations and trust the development HTTPS certificate using the setup guide.
4. Start the API from `backend/HelpDesk.Api` with `dotnet run --launch-profile https`.
5. In `frontend/`, run `npm ci` and `npx ng serve`.

| Resource | Local address |
| --- | --- |
| Application | http://localhost:4200 |
| API | https://localhost:7092 |
| Scalar (Development) | https://localhost:7092/scalar/v1 |

The setup guide includes four development accounts; no passwords or signing keys belong in this README.

## Documentation

| Guide | What it covers |
| --- | --- |
| [Getting started](docs/getting-started.md) | Prerequisites, Docker, secrets, migrations and demo accounts |
| [Architecture](docs/architecture/overview.md) | Component dependencies and repository structure |
| [Data model](docs/architecture/data-model.md) | Relationships, constraints and ticket numbering |
| [API reference](docs/api-reference.md) | Implemented endpoints and response conventions |
| [Security and reliability](docs/security.md) | Authentication, ownership, concurrency and error handling |
| [Testing](docs/testing.md) | Isolated databases, commands and release checks |
| [Roadmap](docs/roadmap.md) | Foundation scope and future feature tracking |

## Project evolution

The current documentation describes the Milestones 1–6 foundation and P1 workflow, audit and handover milestone. Investigation Memory and Resolution Passport are planned, not implemented. See the [roadmap](docs/roadmap.md) for the separation between implemented and proposed work.
