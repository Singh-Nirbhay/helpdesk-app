# Security and reliability

[Back to README](../README.md)

## Access rules

### Ticket access and field-level permissions

| Role | View | Create | Content (title, description) | Classification (category, priority) | Workflow (status, assignment) |
| --- | --- | --- | --- | --- | --- |
| Customer | Own tickets | Yes | Own `New` only | Own `New` only | No |
| Agent | All tickets | No | No | Yes | Yes |
| Manager | All tickets | No | No | Yes | Yes |
| Admin | All tickets | Yes | Yes | Yes | Yes |

All edits remain subject to input validation and business rules. Creation sets server-owned fields, including creator, initial status and ticket number. Frontend permissions improve UX; backend checks are the authority.

- **Authentication:** ASP.NET Core Identity and signed JWTs with issuer, audience, lifetime and signature validation. The frontend uses sessionStorage, restores valid sessions, expires invalid sessions and guards against stale authentication responses. Browser-accessible storage carries an XSS exposure trade-off; no tokens are automatically attached to login/registration or unrelated URLs.
- **Authorization / BOLA protection:** Ticket queries are scoped to the caller. Unauthorized access to another customer's ticket ID returns `404`, rather than exposing its existence. Restricted operations are rejected server-side.
- **Concurrency:** EF Core uses SQL Server `RowVersion`; PATCH requests carry the loaded Base64 version. Stale updates return `409 Conflict` instead of overwriting a newer edit. The frontend supports reloading after a conflict.
- **Error contract:** RFC 7807-style `ProblemDetails` responses carry a `traceId`; validation errors are field-specific, and unexpected server details are masked. Network/5xx failures are handled globally, while validation and conflict errors are handled in their feature context.

## Dependency audit snapshot

The latest recorded NuGet audit reported no vulnerable packages. The frontend audit excluding dev dependencies reported zero findings. The `cross-spawn` critical advisory was resolved by updating to 7.1.2; `tar` was updated to 7.5.24 but remains affected. The full npm audit still reported **1 high and 10 moderate findings**, associated with Angular CLI tooling (`tar`, `glob`, `minimatch` and dependent packages). Compatible fixes were not established in the investigated dependency ranges; a forced Angular CLI downgrade or unsupported major overrides were not applied. This is a residual local-development risk requiring explicit acceptance before the foundation release, not production security approval. Re-audit before release and revisit when compatible upstream fixes are available.

## Ticket visibility

```mermaid
flowchart TD
    A[Authenticated GET ticket request] --> B{Supported caller?}
    B -->|No| F[403 Forbidden]
    B -->|Yes| C[Apply caller-scoped query]
    C --> D{Visible ticket found?}
    D -->|No| N[404 Not Found]
    D -->|Yes| O[200 OK]
```

The customer query filters by `CreatedById`. Staff and admin can read all tickets. Authentication failures are handled before this service-level flow.

## Authentication lifecycle

<img src="./assets/diagrams/authflow.webp" alt="AuthFLow" width="600">

Session storage is accessible to JavaScript; it is not an XSS-proof token vault. The frontend handles session restoration and expiry, and the backend checks signature, issuer, audience and lifetime. The foundation does not implement refresh-token rotation or MFA challenges.

## Concurrency details

`TicketService.UpdateAsync` checks caller visibility, status and restricted fields, validates the supplied version and requested changes, then compares the version to the loaded record. SQL Server RowVersion is also configured as an EF Core concurrency token. A race after the first comparison is caught as `DbUpdateConcurrencyException` during save. Both stale-version paths map to 409 Conflict; the client can reload and retry with the current version.

The foundation does not guarantee idempotent ticket creation after an ambiguous network failure. Unique ticket numbers prevent identifier collisions, not duplicate submissions.

## Error handling

The API maps expected service results to HTTP status codes. Validation uses field-specific ProblemDetails, and unexpected errors are handled centrally. The Angular interceptor and individual features have different responsibilities: network/server failures can produce global notifications, while field validation and concurrency conflicts need local context. See the [API reference](api-reference.md) for endpoint conventions.
