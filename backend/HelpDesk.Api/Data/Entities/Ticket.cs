namespace HelpDesk.Api.Data.Entities;




public class Ticket
{
    public int Id { get; set; }
    
    public string TicketNumber { get; set; } = string.Empty;

    public string Title { get; set; } = string.Empty;

    public string Description { get; set; } = string.Empty;

    public int CategoryId { get; set; }
    public Category Category { get; set; } = null!;

    public int PriorityId { get; set; }
    public Priority Priority { get; set; } = null!;

    public TicketStatus Status { get; set; } = TicketStatus.New;

    public ClosureType? ClosureType { get; set; }

    public int HandoverCount { get; set; } = 0;

    public string CreatedById { get; set; } = string.Empty;
    public ApplicationUser CreatedBy { get; set; } = null!;

    public string? AssignedToId {  get; set; }
    public ApplicationUser? AssignedTo {  get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }

    public byte[] RowVersion { get; set; } = null!;



}
