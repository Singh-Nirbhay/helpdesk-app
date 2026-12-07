using HelpDesk.Api.Data.Entities;

namespace HelpDesk.Api.Services;

public static class TicketStatusWorkflow
{
    public static bool CanTransition(
        TicketWorkflowAction action,
        TicketStatus currentStatus,
        TicketStatus targetStatus)
    {
        return (action, currentStatus, targetStatus) switch
        {
            (
                TicketWorkflowAction.StartWork,
                TicketStatus.New or TicketStatus.Reopened,
                TicketStatus.InProgress
            ) => true,

            (
                TicketWorkflowAction.ProposePassport,
                TicketStatus.InProgress,
                TicketStatus.Resolved
            ) => true,

            (
                TicketWorkflowAction.VerifyPassport,
                TicketStatus.Resolved,
                TicketStatus.Closed
            ) => true,

            (
                TicketWorkflowAction.ReopenPassport,
                TicketStatus.Resolved,
                TicketStatus.Reopened
            ) => true,

            (
                TicketWorkflowAction.AutoClose,
                TicketStatus.Resolved,
                TicketStatus.Closed
            ) => true,

            _ => false
        };
    }
}