# Domain data model

[Back to README](../../README.md)

This ERD shows the core entities and selected fields, not the complete ASP.NET Identity schema. Names represent C# entities rather than physical table names.

```mermaid
erDiagram
    APPLICATION_USER ||--o{ TICKET : creates
    APPLICATION_USER o|--o{ TICKET : assigned_to
    CATEGORY ||--o{ TICKET : classifies
    PRIORITY ||--o{ TICKET : prioritizes
    TICKET ||--o{ TICKET_AUDIT_EVENT : records
    TICKET ||--o{ TICKET_HANDOVER : records
    APPLICATION_USER o|--o{ TICKET_AUDIT_EVENT : acts
    APPLICATION_USER o|--o{ TICKET_HANDOVER : from_user
    APPLICATION_USER ||--o{ TICKET_HANDOVER : to_user
    APPLICATION_USER ||--o{ TICKET_HANDOVER : performed_by
    APPLICATION_USER {
        string Id PK
        string FullName
    }
    CATEGORY {
        int Id PK
        string Name
        bool IsActive
    }
    PRIORITY {
        int Id PK
        string Name
        int SortOrder
    }
    TICKET {
        int Id PK
        string TicketNumber UK
        string Title
        string Description
        int CategoryId FK
        int PriorityId FK
        int Status
        int ClosureType "nullable"
        int HandoverCount
        string CreatedById FK
        string AssignedToId FK "nullable"
        datetimeoffset CreatedAt
        datetimeoffset UpdatedAt
        bytes RowVersion
    }
    TICKET_AUDIT_EVENT {
        long Id PK
        int TicketId FK
        int EventType
        string ActorUserId FK "nullable"
        string ActorRole
        string FieldName
        string OldValue
        string NewValue
        string Note
        bool IsPublic
        datetimeoffset OccurredAt
    }
    TICKET_HANDOVER {
        long Id PK
        int TicketId FK
        string FromUserId FK "nullable"
        string ToUserId FK
        string PerformedByUserId FK
        string Reason
        datetimeoffset OccurredAt
    }
```

- A ticket has exactly one creator, category and priority, and zero or one assigned user. Users, categories and priorities can relate to many tickets.
- Ticket number has a unique index. Status, creator and assignee are indexed. Foreign-key deletes use Restrict.
- Title and description are required, with maximum lengths of 200 and 4,000 respectively.
- The SQL Server sequence generates identifiers formatted as `HD-0001` (illustrative). Sequence gaps are possible; the number is not a count of tickets.
- RowVersion is a database-managed concurrency token exposed as Base64 in ticket detail responses.

## Workflow and migration

Supported status values: `New` (1), `InProgress` (2), `Resolved` (4), `Closed` (5) and `Reopened` (6). Value 3 is retired. `AddTicketWorkflowAndHistory` preserves legacy Open as InProgress and maps legacy Pending and Resolved to InProgress. It rejects unexpected legacy statuses and is irreversible; back up an existing database before applying it.

| Action | From | To | Availability |
| --- | --- | --- | --- |
| StartWork | New or Reopened | InProgress | PATCH, current assignee only |
| ProposePassport | InProgress | Resolved | Reserved for Resolution Passport |
| VerifyPassport | Resolved | Closed | Reserved for Resolution Passport |
| ReopenPassport | Resolved | Reopened | Reserved for Resolution Passport |
| AutoClose | Resolved | Closed | Reserved for Resolution Passport |

The centralized policy allows only Start Work through PATCH. Closed tickets cannot be edited or handed over. ClosureType is nullable; CustomerVerified and ClosedWithoutVerification are its only non-null values and require Closed status. Legacy closed tickets may have no recorded closure type.

## History

- HandoverCount is nonnegative. Initial assignment leaves it unchanged; transferring an assigned ticket increments it once.
- TicketHandover records previous and new assignees, acting user, reason (up to 500 characters) and time. A nullable FromUserId represents initial assignment.
- TicketAuditEvent records type, actor, relevant before/after values, event visibility and time. Both history tables use ticket/time/ID indexes and restricted foreign-key deletes.
- HelpDeskDbContext rejects modification or deletion of existing tracked audit and handover records. This is application-level append-only enforcement, not protection against privileged direct SQL.
- Handover and audit records are saved with the ownership change. Timeline reads respect ticket visibility, filter customer events by IsPublic, redact assignment notes for customers and order by OccurredAt then Id.
