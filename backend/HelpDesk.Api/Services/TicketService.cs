using System.Linq.Expressions;
using HelpDesk.Api.Constants;
using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using Microsoft.EntityFrameworkCore;

namespace HelpDesk.Api.Services;

public sealed class TicketService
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
            ticket.AssignedToId
        );
}