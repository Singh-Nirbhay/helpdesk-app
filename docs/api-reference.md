# API reference

[Back to README](../README.md)

The Development API exposes [Scalar](https://localhost:7092/scalar/v1) and the [OpenAPI document](https://localhost:7092/openapi/v1.json) while the backend is running. The generated OpenAPI contract is the primary source for request and response schemas.

| Method | Route | Access |
| --- | --- | --- |
| POST | `/api/auth/register` | Anonymous; registers Customer |
| POST | `/api/auth/login` | Anonymous |
| GET | `/api/auth/me` | Authenticated |
| GET | `/api/health` | Anonymous; liveness response |
| GET | `/api/lookups` | Anonymous |
| GET | `/api/lookups/assignees` | Agent, Manager, Admin |
| GET | `/api/tickets` | Authenticated, role-scoped |
| POST | `/api/tickets` | Customer, Admin |
| GET | `/api/tickets/{id}` | Authenticated, role-scoped |
| PATCH | `/api/tickets/{id}` | Authenticated; role-, field- and workflow-ownership-scoped |
| POST | `/api/tickets/{id}/handover` | Manager/Admin or currently assigned Agent |
| GET | `/api/tickets/{id}/timeline` | Authenticated; role-scoped history |

Ticket creation returns 201 with a Location header pointing to the detail endpoint. List and detail return 200. PATCH uses a partial-update DTO, not RFC 6902 JSON Patch operations. It requires the loaded RowVersion and at least one update field.

### Assignment and Start Work

New tickets are initially unassigned. A Manager or Admin assigns a ticket
through the handover endpoint; initial assignment does not increment the
handover count. An Agent may transfer a ticket only when currently assigned
to it. Assignment does not itself change ticket status.

The only status-changing PATCH transition is Start Work
(`New` or `Reopened` to `InProgress`). The caller must be the current
assignee, including when the caller is a Manager or Admin. A valid
transition without that ownership is forbidden (403). A stale version
is a conflict (409). Classification and other metadata permissions
remain role- and field-scoped. No assignment is implied by PATCH.

### Activity timeline

GET /api/tickets/{id}/timeline returns audit history ordered by occurrence time and then ID. Customers see public events on tickets they created; assignment notes are redacted. Staff can read full timelines for visible tickets. A ticket outside the caller's visibility returns 404. The handover reason is required, limited to 500 characters and retained for authorized staff.

| Status | Meaning in the ticket API |
| --- | --- |
| 400 | Invalid input or reference, missing/invalid version |
| 401 | Missing or invalid authentication |
| 403 | Caller or operation not permitted |
| 404 | Ticket not found or not visible to caller |
| 409 | Stale version, closed ticket, or invalid workflow state/transition |

The health endpoint returns a simple liveness response; it does not test SQL Server readiness. See [security and reliability](security.md) for authorization and concurrency rules.
