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

    public static bool CanTransitionViaPatch(
        TicketStatus currentStatus,
        TicketStatus targetStatus)
        => CanTransition(
            TicketWorkflowAction.StartWork,
            currentStatus,
            targetStatus);

    public static string? GetPatchRejectionReason(
        TicketStatus currentStatus,
        TicketStatus targetStatus)
    {
        if (CanTransitionViaPatch(currentStatus, targetStatus))
            return null;

        return targetStatus switch
        {
            TicketStatus.Resolved =>
                "Tickets must be resolved through a Resolution Passport.",

            TicketStatus.Closed =>
                "Tickets cannot be closed directly without the Resolution Passport workflow.",

            TicketStatus.Reopened =>
                "Tickets must be reopened through the Resolution Passport workflow.",

            _ =>
                $"Transition from {currentStatus} to {targetStatus} is not allowed."
        };
    }
}