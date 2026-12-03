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
| PATCH | `/api/tickets/{id}` | Authenticated, role- and field-scoped |

Ticket creation returns 201 with a Location header pointing to the detail endpoint. List and detail return 200. PATCH uses a partial-update DTO, not RFC 6902 JSON Patch operations. It requires the loaded RowVersion and at least one update field.

| Status | Meaning in the ticket API |
| --- | --- |
| 400 | Invalid input or reference, missing/invalid version |
| 401 | Missing or invalid authentication |
| 403 | Caller or operation not permitted |
| 404 | Ticket not found or not visible to caller |
| 409 | Stale version or customer attempting to edit a non-New ticket |

The health endpoint returns a simple liveness response; it does not test SQL Server readiness. See [security and reliability](security.md) for authorization and concurrency rules.
