<p align="center">
  <img
    src="docs/assets/branding/helpdesk-hero.svg"
    alt="HelpDesk ticket management application"
    width="100%"
  />
</p>

# HelpDesk

**A full-stack ticket management application for customers and support teams.**

Customers can raise and track requests; support teams can review, assign and update tickets. The foundation focuses on server-enforced permissions, safe concurrent updates and predictable API behaviour before introducing more advanced support workflows.

`.NET 10` · `Angular 21` · `SQL Server 2022` · `EF Core` · `Docker Compose`

[Workflow](#how-it-works) · [Architecture](#architecture) · [Engineering](#engineering-highlights) · [Verification](#verification) · [Quick start](#quick-start) · [Roadmap](docs/roadmap.md)

## Application Preview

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

Follow a ticket from the customer to the support team. This is an illustrative user journey, not a strict status-transition policy.

<img src="docs/assets/diagrams/workflow.svg" alt="HelpDesk system architecture" width="600">

### Who can do what?

| Capability | Customer | Agent | Manager | Admin |
| --- | --- | --- | --- | --- |
| View tickets | Own | All | All | All |
| Create | Yes | No | No | Yes |
| Edit title and description | Own New only | No | No | Yes |
| Edit category and priority | Own New only | Yes | Yes | Yes |
| Manage status and assignment | No | Yes | Yes | Yes |

All operations are subject to server-side validation. Hiding a control in the UI does not grant or revoke API access.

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

### Preventing lost updates

Two agents can open the same ticket. The first valid update changes its version; the second cannot silently overwrite it using the old version.

<img src="docs/assets/diagrams/optimisticConcurrency.png" alt="HelpDesk system architecture" width="600">

V1 and V2 represent opaque version values, not literal integer counters sent by the API. See [security and reliability](docs/security.md) for the complete explanation and limitations.

## Verification

Foundation verification snapshot (December 2, 2026):

| Suite | Recorded passing tests |
| --- | ---: |
| Backend | 106 |
| Frontend (25 spec files) | 338 |
| **Total** | **444** |

The foundation was also checked through application builds and a fresh-clone smoke test using a separate database. Test counts are not code-coverage percentages. See [testing and release checks](docs/testing.md) for reproducible commands.

The last recorded audit had no vulnerable NuGet packages or non-development npm findings; development-tooling advisories remain. Details and limitations are documented in [security](docs/security.md#dependency-audit-snapshot).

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

The current documentation describes the Milestones 1–6 foundation. Future capability changes will be reflected in the relevant guides and diagrams as they are implemented and verified. See the [roadmap](docs/roadmap.md) for the separation between implemented and proposed work.
