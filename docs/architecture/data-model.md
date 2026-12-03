# Domain data model

[Back to README](../../README.md)

This ERD shows the core entities and selected fields, not the complete ASP.NET Identity schema. Names represent C# entities rather than physical table names.

```mermaid
erDiagram
    APPLICATION_USER ||--o{ TICKET : creates
    APPLICATION_USER o|--o{ TICKET : assigned_to
    CATEGORY ||--o{ TICKET : classifies
    PRIORITY ||--o{ TICKET : prioritizes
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
        string CreatedById FK
        string AssignedToId FK "nullable"
        datetimeoffset CreatedAt
        datetimeoffset UpdatedAt
        bytes RowVersion
    }
```

- A ticket has exactly one creator, category and priority, and zero or one assigned user. Users, categories and priorities can relate to many tickets.
- Ticket number has a unique index. Status, creator and assignee are indexed. Foreign-key deletes use Restrict.
- Title and description are required, with maximum lengths of 200 and 4,000 respectively.
- The SQL Server sequence generates identifiers formatted as `HD-0001` (illustrative). Sequence gaps are possible; the number is not a count of tickets.
- RowVersion is a database-managed concurrency token exposed as Base64 in ticket detail responses.

The available statuses are `New`, `Open`, `Pending`, `Resolved` and `Closed`. The foundation does not enforce a dedicated status-transition matrix; the user journey should not be interpreted as one.
