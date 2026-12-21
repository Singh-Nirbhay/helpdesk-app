using HelpDesk.Api.Constants;
using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using Microsoft.EntityFrameworkCore;
using HelpDesk.Api.Common;

namespace HelpDesk.Api.Services;

public sealed class TicketService : ITicketService
{
    private readonly HelpDeskDbContext _context;
    private readonly ITicketNumberGenerator _ticketNumberGenerator;
    private readonly TimeProvider _timeProvider;
    private readonly ITicketAuditRecorder _auditRecorder;

    public TicketService(
        HelpDeskDbContext context,
        ITicketNumberGenerator ticketNumberGenerator,
        TimeProvider timeProvider,
        ITicketAuditRecorder auditRecorder)
    {
        _context = context;
        _ticketNumberGenerator = ticketNumberGenerator;
        _timeProvider = timeProvider;
        _auditRecorder = auditRecorder;
    }

    public async Task<TicketResult<TicketDetailDto>> CreateAsync(
    CreateTicketRequestDto request,
    TicketCaller caller,
    CancellationToken cancellationToken)
    {
        if (!CanCreateTicket(caller))
        {
            return TicketResult<TicketDetailDto>.Forbidden(
                "You are not permitted to create tickets.");
        }

        if (!await CreatorExistsAsync(
                caller.UserId, cancellationToken))
        {
            return TicketResult<TicketDetailDto>.Forbidden(
                "The authenticated account is unavailable.");
        }

        var validationError = await ValidateCreateRequestAsync(
            request, cancellationToken);

        if (validationError is not null)
        {
            return TicketResult<TicketDetailDto>.InvalidInput(
                validationError);
        }

        var ticket = await InsertTicketAsync(
            request,
            caller,
            cancellationToken);

        var detail = await LoadTicketDetailAsync(
            ticket.Id,
            cancellationToken);

        return TicketResult<TicketDetailDto>.Success(detail);
    }

    public async Task<TicketResult<IReadOnlyList<TicketListItemDto>>>
    ListAsync(
        TicketCaller caller,
        CancellationToken cancellationToken)
    {
        if (!TicketQueries.IsSupportedCaller(caller))
        {
            return TicketResult<IReadOnlyList<TicketListItemDto>>
                .Forbidden("You are not permitted to view tickets.");
        }

        var tickets = await TicketQueries
            .VisibleTo(_context.Tickets, caller)
            .AsNoTracking()
            .OrderByDescending(ticket => ticket.CreatedAt)
            .ThenByDescending(ticket => ticket.Id)
            .Select(TicketQueries.ListProjection)
            .ToListAsync(cancellationToken);

        return TicketResult<IReadOnlyList<TicketListItemDto>>
            .Success(tickets);
    }

    public async Task<TicketResult<TicketDetailDto>> GetByIdAsync(
    int id,
    TicketCaller caller,
    CancellationToken cancellationToken)
    {
        if (!TicketQueries.IsSupportedCaller(caller))
        {
            return TicketResult<TicketDetailDto>.Forbidden(
                "You are not permitted to view tickets.");
        }

        var ticket = await TicketQueries
            .VisibleTo(_context.Tickets, caller)
            .AsNoTracking()
            .Where(ticket => ticket.Id == id)
            .Select(TicketQueries.DetailProjection)
            .SingleOrDefaultAsync(cancellationToken);

        if (ticket is null)
        {
            return TicketResult<TicketDetailDto>.NotFound(
                "Ticket not found.");
        }

        return TicketResult<TicketDetailDto>.Success(ticket);
    }

    public async Task<TicketResult<TicketDetailDto>> UpdateAsync(
    int id,
    UpdateTicketRequestDto request,
    TicketCaller caller,
    CancellationToken cancellationToken)
    {
        if (!TicketQueries.IsSupportedCaller(caller))
        {
            return TicketResult<TicketDetailDto>.Forbidden(
                "You are not permitted to update tickets.");
        }

        var ticket = await FindTicketForUpdateAsync(
            id, caller, cancellationToken);

        if (ticket is null)
        {
            return TicketResult<TicketDetailDto>.NotFound(
                "Ticket not found.");
        }

        if (ticket.Status == TicketStatus.Closed)
        {
            return TicketResult<TicketDetailDto>.Conflict(
                "Closed tickets cannot be modified.");
        }

        if (IsCustomerEditingNonNewTicket(ticket, caller))
        {
            return TicketResult<TicketDetailDto>.Conflict(
                "Customers can only edit tickets in the New state.");
        }

        var restrictedFieldError = GetRestrictedFieldError(
            request, caller);

        if (restrictedFieldError is not null)
        {
            return TicketResult<TicketDetailDto>.Forbidden(
                restrictedFieldError);
        }

        if (!RowVersionParser.IsValid(request.RowVersion))
        {
            return TicketResult<TicketDetailDto>.InvalidInput(
                "A valid ticket version must be provided.");
        }

        var validationError = await ValidateUpdateRequestAsync(
            request, cancellationToken);

        if (validationError is not null)
        {
            return TicketResult<TicketDetailDto>.InvalidInput(
                validationError);
        }

        if (HasStaleRowVersion(ticket, request.RowVersion))
        {
            return TicketResult<TicketDetailDto>.Conflict(
                "The ticket has changed since you opened it. "
                + "Reload it and try again.");
        }

        if (request.Status is TicketStatus targetStatus
            && targetStatus != ticket.Status)
        {
            var rejectionReason = TicketStatusWorkflow
                .GetPatchRejectionReason(ticket.Status, targetStatus);

            if (rejectionReason is not null)
            {
                return TicketResult<TicketDetailDto>.Conflict(
                    rejectionReason);
            }

            if (!string.Equals(
                    ticket.AssignedToId,
                    caller.UserId,
                    StringComparison.Ordinal))
            {
                return TicketResult<TicketDetailDto>.Forbidden(
                    "Only the assigned staff member can start work on this ticket.");
            }
        }

        return await SaveTicketUpdateAsync(
            ticket,
            request,
            caller,
            cancellationToken);
    }

    private static bool CanCreateTicket(TicketCaller caller)
    {
        return !string.IsNullOrWhiteSpace(caller.UserId)
            && caller.Role is AppRoles.Customer or AppRoles.Admin;
    }

    private Task<Ticket?> FindTicketForUpdateAsync(
     int id,
     TicketCaller caller,
     CancellationToken cancellationToken)
    {
        return TicketQueries
            .VisibleTo(_context.Tickets, caller)
            .AsTracking()
            .SingleOrDefaultAsync(
                ticket => ticket.Id == id,
                cancellationToken);
    }

    private static bool IsCustomerEditingNonNewTicket(
        Ticket ticket,
        TicketCaller caller)
    {
        return caller.Role == AppRoles.Customer
            && ticket.Status != TicketStatus.New;
    }

    private static string? GetRestrictedFieldError(
    UpdateTicketRequestDto request,
    TicketCaller caller)
    {
        if (IsCustomerUpdatingStatus(request, caller))
        {
            return "Customers cannot change ticket status.";
        }

        if (IsSupportStaffUpdatingCustomerContent(request, caller))
        {
            return "Agents and managers cannot change the ticket title or description.";
        }

        return null;
    }

    private static bool IsCustomerUpdatingStatus(
     UpdateTicketRequestDto request,
     TicketCaller caller)
    {
        return caller.Role == AppRoles.Customer
            && request.Status.HasValue;
    }

    private static bool IsSupportStaffUpdatingCustomerContent(
        UpdateTicketRequestDto request,
        TicketCaller caller)
    {
        return (caller.Role is AppRoles.Agent or AppRoles.Manager)
            && (request.Title is not null
                || request.Description is not null);
    }

    private Task<bool> CreatorExistsAsync(
        string userId,
        CancellationToken cancellationToken)
    {
        return _context.Users.AnyAsync(
            user => user.Id == userId,
            cancellationToken);
    }

    private async Task<string?> ValidateCreateRequestAsync(
        CreateTicketRequestDto request,
        CancellationToken cancellationToken)
    {
        if (!IsValidTitle(request.Title))
        {
            return "Title must contain between 1 and 200 characters.";
        }

        if (!IsValidDescription(request.Description))
        {
            return "Description must contain between 1 and 4000 characters.";
        }

        if (!await ActiveCategoryExistsAsync(
                request.CategoryId, cancellationToken))
        {
            return "The selected category is invalid or inactive.";
        }

        if (!await PriorityExistsAsync(
                request.PriorityId, cancellationToken))
        {
            return "The selected priority is invalid.";
        }

        return null;
    }

    private async Task<string?> ValidateUpdateRequestAsync(
    UpdateTicketRequestDto request,
    CancellationToken cancellationToken)
    {
        if (!HasRequestedChanges(request))
        {
            return "At least one update field must be provided.";
        }

        var fieldError = ValidateUpdateFieldValues(request);

        if (fieldError is not null)
        {
            return fieldError;
        }

        return await ValidateUpdateReferencesAsync(
            request, cancellationToken);
    }

    private static bool HasRequestedChanges(
    UpdateTicketRequestDto request)
    {
        return request.Title is not null
            || request.Description is not null
            || request.CategoryId.HasValue
            || request.PriorityId.HasValue
            || request.Status.HasValue;
    }

    private static string? ValidateUpdateFieldValues(
    UpdateTicketRequestDto request)
    {
        if (request.Title is not null
            && !IsValidTitle(request.Title))
        {
            return "Title must contain between 1 and 200 characters.";
        }

        if (request.Description is not null
            && !IsValidDescription(request.Description))
        {
            return "Description must contain between 1 and 4000 characters.";
        }

        if (request.Status is TicketStatus status
            && !Enum.IsDefined(status))
        {
            return "The selected ticket status is invalid.";
        }

        return null;
    }

    private async Task<string?> ValidateUpdateReferencesAsync(
    UpdateTicketRequestDto request,
    CancellationToken cancellationToken)
    {
        if (request.CategoryId is int categoryId
            && !await ActiveCategoryExistsAsync(
                categoryId, cancellationToken))
        {
            return "The selected category is invalid or inactive.";
        }

        if (request.PriorityId is int priorityId
            && !await PriorityExistsAsync(
                priorityId, cancellationToken))
        {
            return "The selected priority is invalid.";
        }

        return null;
    }

    private static bool IsValidTitle(string? title)
    {
        return !string.IsNullOrWhiteSpace(title)
            && title.Length <= 200;
    }

    private static bool IsValidDescription(string? description)
    {
        return !string.IsNullOrWhiteSpace(description)
            && description.Length <= 4000;
    }
    private static bool HasStaleRowVersion(
        Ticket ticket,
        string? rowVersion)
    {
        var currentVersion = Convert.ToBase64String(
            ticket.RowVersion);

        return !string.Equals(
            currentVersion,
            rowVersion,
            StringComparison.Ordinal);
    }

    private Task<bool> ActiveCategoryExistsAsync(
        int categoryId,
        CancellationToken cancellationToken)
    {
        return _context.Categories.AnyAsync(
            category => category.Id == categoryId
                     && category.IsActive,
            cancellationToken);
    }

    private Task<bool> PriorityExistsAsync(
        int priorityId,
        CancellationToken cancellationToken)
    {
        return _context.Priorities.AnyAsync(
            priority => priority.Id == priorityId,
            cancellationToken);
    }

    private async Task<Ticket> InsertTicketAsync(
    CreateTicketRequestDto request,
    TicketCaller caller,
    CancellationToken cancellationToken)
    {
        var ticketNumber = await _ticketNumberGenerator
            .GenerateAsync(cancellationToken);

        var now = _timeProvider.GetUtcNow();

        var ticket = BuildNewTicket(
            request,
            caller.UserId,
            ticketNumber,
            now);

        _context.Tickets.Add(ticket);

        _auditRecorder.Record(
            ticket,
            TicketAuditEventType.TicketCreated,
            caller,
            now,
            newValue: ticket.Status.ToString(),
            isPublic: true);

        await _context.SaveChangesAsync(cancellationToken);

        return ticket;
    }

    private static Ticket BuildNewTicket(
    CreateTicketRequestDto request,
    string currentUserId,
    string ticketNumber,
    DateTimeOffset now)
    {
        return new Ticket
        {
            TicketNumber = ticketNumber,
            Title = request.Title.Trim(),
            Description = request.Description.Trim(),
            CategoryId = request.CategoryId,
            PriorityId = request.PriorityId,
            Status = TicketStatus.New,
            CreatedById = currentUserId,
            AssignedToId = null,
            CreatedAt = now,
            UpdatedAt = now
        };
    }

    private static UpdateTicketRequestDto GetActualChanges(
    Ticket ticket,
    UpdateTicketRequestDto request)
    {
        var title = request.Title?.Trim();
        var description = request.Description?.Trim();

        return request with
        {
            Title = title == ticket.Title
                ? null : title,

            Description = description == ticket.Description
                ? null : description,

            CategoryId = request.CategoryId == ticket.CategoryId
                ? null : request.CategoryId,

            PriorityId = request.PriorityId == ticket.PriorityId
                ? null : request.PriorityId,

            Status = request.Status == ticket.Status
                ? null : request.Status
        };
    }

    private static void ApplyTicketChanges(
     Ticket ticket,
     UpdateTicketRequestDto changes,
     DateTimeOffset now)
    {
        ticket.Title = changes.Title
            ?? ticket.Title;

        ticket.Description = changes.Description
            ?? ticket.Description;

        ticket.CategoryId = changes.CategoryId
            ?? ticket.CategoryId;

        ticket.PriorityId = changes.PriorityId
            ?? ticket.PriorityId;

        ticket.Status = changes.Status
            ?? ticket.Status;

        ticket.UpdatedAt = now;
    }

    private void RecordMetadataChange(
    Ticket ticket,
    TicketCaller caller,
    DateTimeOffset now,
    string fieldName,
    string oldValue,
    string newValue)
    {
        _auditRecorder.Record(
            ticket,
            TicketAuditEventType.MetadataChanged,
            caller,
            now,
            fieldName: fieldName,
            oldValue: oldValue,
            newValue: newValue,
            isPublic: true);
    }

    private async Task RecordCategoryChangeAsync(
    Ticket ticket,
    int newCategoryId,
    TicketCaller caller,
    DateTimeOffset now,
    CancellationToken cancellationToken)
    {
        var categoryNames = await _context.Categories
            .AsNoTracking()
            .Where(category =>
                category.Id == ticket.CategoryId
                || category.Id == newCategoryId)
            .ToDictionaryAsync(
                category => category.Id,
                category => category.Name,
                cancellationToken);

        RecordMetadataChange(
            ticket,
            caller,
            now,
            fieldName: "Category",
            oldValue: categoryNames[ticket.CategoryId],
            newValue: categoryNames[newCategoryId]);
    }

    private async Task RecordPriorityChangeAsync(
    Ticket ticket,
    int newPriorityId,
    TicketCaller caller,
    DateTimeOffset now,
    CancellationToken cancellationToken)
    {
        var priorityNames = await _context.Priorities
            .AsNoTracking()
            .Where(priority =>
                priority.Id == ticket.PriorityId
                || priority.Id == newPriorityId)
            .ToDictionaryAsync(
                priority => priority.Id,
                priority => priority.Name,
                cancellationToken);

        RecordMetadataChange(
            ticket,
            caller,
            now,
            fieldName: "Priority",
            oldValue: priorityNames[ticket.PriorityId],
            newValue: priorityNames[newPriorityId]);
    }


    private async Task RecordTicketChangesAsync(
    Ticket ticket,
    UpdateTicketRequestDto changes,
    TicketCaller caller,
    DateTimeOffset now,
    CancellationToken cancellationToken)
    {
        if (changes.Title is string title)
        {
            RecordMetadataChange(
                ticket,
                caller,
                now,
                nameof(Ticket.Title),
                ticket.Title,
                title);
        }

        if (changes.Description is string description)
        {
            RecordMetadataChange(
                ticket,
                caller,
                now,
                nameof(Ticket.Description),
                ticket.Description,
                description);
        }

        if (changes.CategoryId is int categoryId)
        {
            await RecordCategoryChangeAsync(
                ticket,
                categoryId,
                caller,
                now,
                cancellationToken);
        }

        if (changes.PriorityId is int priorityId)
        {
            await RecordPriorityChangeAsync(
                ticket,
                priorityId,
                caller,
                now,
                cancellationToken);
        }

        if (changes.Status is TicketStatus status)
        {
            _auditRecorder.Record(
                ticket,
                TicketAuditEventType.StatusChanged,
                caller,
                now,
                fieldName: nameof(Ticket.Status),
                oldValue: ticket.Status.ToString(),
                newValue: status.ToString(),
                isPublic: true);
        }
    }

    private void DetachFailedTicketUpdate(Ticket ticket)
    {
        var stagedAuditEntries = _context.ChangeTracker
            .Entries<TicketAuditEvent>()
            .Where(entry =>
                entry.State == EntityState.Added
                && ReferenceEquals(entry.Entity.Ticket, ticket))
            .ToArray();

        foreach (var entry in stagedAuditEntries)
        {
            entry.State = EntityState.Detached;
        }

        _context.Entry(ticket).State = EntityState.Detached;
    }

    private async Task<TicketResult<TicketDetailDto>>
    SaveTicketUpdateAsync(
        Ticket ticket,
        UpdateTicketRequestDto request,
        TicketCaller caller,
        CancellationToken cancellationToken)
    {
        var changes = GetActualChanges(ticket, request);

        if (!HasRequestedChanges(changes))
        {
            var currentDetail = await LoadTicketDetailAsync(
                ticket.Id,
                cancellationToken);

            return TicketResult<TicketDetailDto>
                .Success(currentDetail);
        }

        var now = _timeProvider.GetUtcNow();

        try
        {
            await RecordTicketChangesAsync(
                ticket,
                changes,
                caller,
                now,
                cancellationToken);

            ApplyTicketChanges(ticket, changes, now);

            await _context.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            DetachFailedTicketUpdate(ticket);

            return TicketResult<TicketDetailDto>.Conflict(
                "The ticket was modified by another user. "
                + "Reload it and try again.");
        }
        catch
        {
            DetachFailedTicketUpdate(ticket);
            throw;
        }

        var detail = await LoadTicketDetailAsync(
            ticket.Id,
            cancellationToken);

        return TicketResult<TicketDetailDto>.Success(detail);
    }

    private Task<TicketDetailDto> LoadTicketDetailAsync(
    int ticketId,
    CancellationToken cancellationToken)
    {
        return _context.Tickets
            .AsNoTracking()
            .Where(ticket => ticket.Id == ticketId)
            .Select(TicketQueries.DetailProjection)
            .SingleAsync(cancellationToken);
    }


}
