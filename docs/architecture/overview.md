# Architecture

[Back to README](../../README.md)

HelpDesk is a layered, single-API application rather than a microservice system. The frontend consumes HTTP contracts; services implement business rules and coordinate persistence. The current local Docker configuration provisions SQL Server only.

<img src="../assets/diagrams/db.webp" alt="Conceptual foundation request path" width="600">

This illustration is from the original foundation; see the current [domain model](data-model.md) for the workflow and history schema.

This is a conceptual request path, not a complete middleware execution trace. Exception handling and status-code pages wrap the pipeline; authorization occurs before protected controller actions. DTOs define HTTP contracts, validators enforce input shape, and services apply business and data-dependent rules.

## Repository layout

```text
helpdesk-app/
├── backend/
│   ├── HelpDesk.Api/
│   │   ├── Controllers/
│   │   ├── Services/
│   │   ├── Data/
│   │   ├── DTOs/
│   │   ├── Validators/
│   │   └── Middleware/
│   └── HelpDesk.Tests/
├── frontend/
│   └── src/
│       ├── app/
│       │   ├── core/
│       │   └── features/
│       └── environments/
├── docs/
├── docker-compose.yml
└── README.md
```

Backend dependencies flow from controllers to services to persistence. Services do not depend on controllers. Frontend features consume core infrastructure; core should not depend on feature-specific implementation.

## Design decisions and trade-offs

| Decision | Rationale | Trade-off |
| --- | --- | --- |
| Single API with layers | Clear responsibility boundaries without distributed-system overhead | Future scaling or independent deployments may require new boundaries |
| EF Core RowVersion | Protect edits against lost updates | Clients must supply the loaded version and handle conflicts |
| SQL Server sequence | Allocate ticket numbers centrally | Sequence gaps are possible; uniqueness is enforced by an index |
| SQLite plus SQL Server tests | Fast logic feedback and real-provider verification | SQLite behaviour is not a substitute for SQL Server semantics |
| Centralized workflow policy | Separate legal status changes from ownership changes | Resolution and closure require dedicated future operations |
| Append-only history | Preserve ownership and audit history alongside mutations | Application checks do not constrain privileged direct SQL |
| Session-scoped workspaces | Invalidate prior requests and drafts across account changes | Cancellation does not establish server rollback |

See [data model](data-model.md), [security](../security.md) and [testing](../testing.md).
