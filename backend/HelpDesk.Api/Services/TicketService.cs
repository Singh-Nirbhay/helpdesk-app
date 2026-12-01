using System.Linq.Expressions;
using HelpDesk.Api.Constants;
using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using Microsoft.EntityFrameworkCore;

namespace HelpDesk.Api.Services;

public sealed class TicketService : ITicketService
{
    private readonly HelpDeskDbContext _context;

    public TicketService(HelpDeskDbContext context)
    {
        _context = context;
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
            caller.UserId,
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
        if (!IsSupportedCaller(caller))
        {
            return TicketResult<IReadOnlyList<TicketListItemDto>>
                .Forbidden("You are not permitted to view tickets.");
        }

        var tickets = await GetVisibleTickets(caller)
            .AsNoTracking()
            .OrderByDescending(ticket => ticket.CreatedAt)
            .ThenByDescending(ticket => ticket.Id)
            .Select(ListProjection)
            .ToListAsync(cancellationToken);

        return TicketResult<IReadOnlyList<TicketListItemDto>>
            .Success(tickets);
    }

    public async Task<TicketResult<TicketDetailDto>> GetByIdAsync(
        int id,
        TicketCaller caller,
        CancellationToken cancellationToken)
    {
        if (!IsSupportedCaller(caller))
        {
            return TicketResult<TicketDetailDto>.Forbidden(
                "You are not permitted to view tickets.");
        }

        var ticket = await GetVisibleTickets(caller)
            .AsNoTracking()
            .Where(ticket => ticket.Id == id)
            .Select(DetailProjection)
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
        if (!IsSupportedCaller(caller))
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

        if (IsCustomerEditingNonNewTicket(ticket, caller))
        {
            return TicketResult<TicketDetailDto>.Conflict(
                "Customers can only edit tickets in the New state.");
        }

        if (!IsValidRowVersion(request.RowVersion))
        {
            return TicketResult<TicketDetailDto>.InvalidInput(
                "A valid ticket version must be provided.");
        }

        var validationError = await ValidateUpdateRequestAsync(
            request, caller, cancellationToken);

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

        return await SaveTicketUpdateAsync(
            ticket, request, cancellationToken);
    }

    private static bool CanCreateTicket(TicketCaller caller)
    {
        return !string.IsNullOrWhiteSpace(caller.UserId)
            && caller.Role is AppRoles.Customer or AppRoles.Admin;
    }

    private static bool IsSupportedCaller(TicketCaller caller)
    {
        return !string.IsNullOrWhiteSpace(caller.UserId)
            && caller.Role is AppRoles.Customer
                or AppRoles.Agent
                or AppRoles.Manager
                or AppRoles.Admin;
    }

    private IQueryable<Ticket> GetVisibleTickets(TicketCaller caller)
    {
        return caller.Role switch
        {
            AppRoles.Customer => _context.Tickets
                .Where(ticket => ticket.CreatedById == caller.UserId),

            AppRoles.Agent or AppRoles.Manager or AppRoles.Admin
                => _context.Tickets,

            _ => _context.Tickets.Where(ticket => false)
        };
    }

    private Task<Ticket?> FindTicketForUpdateAsync(
        int id,
        TicketCaller caller,
        CancellationToken cancellationToken)
    {
        return GetVisibleTickets(caller)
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
        if (IsCustomerUpdatingRestrictedFields(request, caller))
        {
            return "Customers cannot change ticket status or assignment.";
        }

        if (IsSupportStaffUpdatingCustomerContent(request, caller))
        {
            return "Agents and managers cannot change the ticket title or description.";
        }

        return null;
    }

    private static bool IsCustomerUpdatingRestrictedFields(
        UpdateTicketRequestDto request,
        TicketCaller caller)
    {
        return caller.Role == AppRoles.Customer
            && (request.Status.HasValue
                || request.AssignedToId is not null);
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
        TicketCaller caller,
        CancellationToken cancellationToken)
    {
        if (!HasRequestedChanges(request))
        {
            return "At least one update field must be provided.";
        }

        var restrictedFieldError = GetRestrictedFieldError(
            request, caller);

        if (restrictedFieldError is not null)
        {
            return restrictedFieldError;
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
            || request.Status.HasValue
            || request.AssignedToId is not null;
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

        if (request.AssignedToId is not null
            && !IsValidAssigneeId(request.AssignedToId))
        {
            return "The assigned user ID is invalid.";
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

        if (request.AssignedToId is string assigneeId
            && !await IsEligibleAssigneeAsync(
                assigneeId, cancellationToken))
        {
            return "The assigned user must be an Agent, Manager or Admin.";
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

    private static bool IsValidAssigneeId(string userId)
    {
        return !string.IsNullOrWhiteSpace(userId)
            && userId.Length <= 450
            && userId == userId.Trim();
    }

    private static bool IsValidRowVersion(string? rowVersion)
    {
        if (rowVersion is not { Length: 12 })
        {
            return false;
        }

        Span<byte> buffer = stackalloc byte[8];

        return Convert.TryFromBase64String(
                   rowVersion, buffer, out int bytesWritten)
            && bytesWritten == 8
            && Convert.ToBase64String(buffer) == rowVersion;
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

    private Task<bool> IsEligibleAssigneeAsync(
        string assigneeId,
        CancellationToken cancellationToken)
    {
        var eligibleUsers =
            from user in _context.Users
            join membership in _context.UserRoles
                on user.Id equals membership.UserId
            join role in _context.Roles
                on membership.RoleId equals role.Id
            where user.Id == assigneeId
                && (role.Name == AppRoles.Agent
                    || role.Name == AppRoles.Manager
                    || role.Name == AppRoles.Admin)
            select user.Id;

        return eligibleUsers.AnyAsync(cancellationToken);
    }

    private async Task<string> GenerateTicketNumberAsync(
        CancellationToken cancellationToken)
    {
        var numbers = await _context.Database
            .SqlQueryRaw<int>(
                "SELECT NEXT VALUE FOR [dbo].[TicketNumberSequence] AS [Value]")
            .ToListAsync(cancellationToken);

        var number = numbers.Single();

        return FormattableString.Invariant($"HD-{number:D4}");
    }

    private async Task<Ticket> InsertTicketAsync(
        CreateTicketRequestDto request,
        string currentUserId,
        CancellationToken cancellationToken)
    {
        var ticketNumber = await GenerateTicketNumberAsync(
            cancellationToken);

        var ticket = BuildNewTicket(
            request,
            currentUserId,
            ticketNumber);

        _context.Tickets.Add(ticket);

        await _context.SaveChangesAsync(cancellationToken);

        return ticket;
    }

    private static Ticket BuildNewTicket(
        CreateTicketRequestDto request,
        string currentUserId,
        string ticketNumber)
    {
        var now = DateTimeOffset.UtcNow;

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

    private static void ApplyTicketChanges(
        Ticket ticket,
        UpdateTicketRequestDto request)
    {
        ticket.Title = request.Title?.Trim()
            ?? ticket.Title;

        ticket.Description = request.Description?.Trim()
            ?? ticket.Description;

        ticket.CategoryId = request.CategoryId
            ?? ticket.CategoryId;

        ticket.PriorityId = request.PriorityId
            ?? ticket.PriorityId;

        ticket.Status = request.Status
            ?? ticket.Status;

        ticket.AssignedToId = request.AssignedToId
            ?? ticket.AssignedToId;

        ticket.UpdatedAt = DateTimeOffset.UtcNow;
    }

    private async Task<TicketResult<TicketDetailDto>>
    SaveTicketUpdateAsync(
        Ticket ticket,
        UpdateTicketRequestDto request,
        CancellationToken cancellationToken)
    {
        ApplyTicketChanges(ticket, request);

        _context.Entry(ticket)
            .Property(t => t.UpdatedAt)
            .IsModified = true;

        try
        {
            await _context.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            _context.Entry(ticket).State = EntityState.Detached;

            return TicketResult<TicketDetailDto>.Conflict(
                "The ticket was modified by another user. "
                + "Reload it and try again.");
        }

        var detail = await LoadTicketDetailAsync(
            ticket.Id, cancellationToken);

        return TicketResult<TicketDetailDto>.Success(detail);
    }

    private Task<TicketDetailDto> LoadTicketDetailAsync(
        int ticketId,
        CancellationToken cancellationToken)
    {
        return _context.Tickets
            .AsNoTracking()
            .Where(ticket => ticket.Id == ticketId)
            .Select(DetailProjection)
            .SingleAsync(cancellationToken);
    }

    private static readonly Expression<Func<Ticket, TicketListItemDto>>
    ListProjection = ticket => new TicketListItemDto(
        ticket.Id,
        ticket.TicketNumber,
        ticket.Title,
        ticket.Category.Name,
        ticket.Priority.Name,
        ticket.Status,
        ticket.CreatedBy.FullName,
        ticket.AssignedTo == null
            ? null
            : ticket.AssignedTo.FullName,
        ticket.CreatedAt,
        ticket.UpdatedAt
    );

    private static readonly Expression<Func<Ticket, TicketDetailDto>>
    DetailProjection = ticket => new TicketDetailDto(
        ticket.Id,
        ticket.TicketNumber,
        ticket.Title,
        ticket.Category.Name,
        ticket.Priority.Name,
        ticket.Status,
        ticket.CreatedBy.FullName,
        ticket.AssignedTo == null
            ? null
            : ticket.AssignedTo.FullName,
        ticket.CreatedAt,
        ticket.UpdatedAt,
        ticket.Description,
        ticket.CategoryId,
        ticket.PriorityId,
        ticket.CreatedById,
        ticket.AssignedToId,
        Convert.ToBase64String(ticket.RowVersion)
    );
}
