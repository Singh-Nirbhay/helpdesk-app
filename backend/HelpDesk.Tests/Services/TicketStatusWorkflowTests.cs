using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.Services;
using Xunit;

namespace HelpDesk.Tests.Services;

public sealed class TicketStatusWorkflowTests
{
    public static TheoryData<
        TicketWorkflowAction,
        TicketStatus,
        TicketStatus,
        bool> TransitionCases()
    {
        var allowedTransitions = new HashSet<(
            TicketWorkflowAction Action,
            TicketStatus From,
            TicketStatus To)>
        {
            (
                TicketWorkflowAction.StartWork,
                TicketStatus.New,
                TicketStatus.InProgress
            ),
            (
                TicketWorkflowAction.StartWork,
                TicketStatus.Reopened,
                TicketStatus.InProgress
            ),
            (
                TicketWorkflowAction.ProposePassport,
                TicketStatus.InProgress,
                TicketStatus.Resolved
            ),
            (
                TicketWorkflowAction.VerifyPassport,
                TicketStatus.Resolved,
                TicketStatus.Closed
            ),
            (
                TicketWorkflowAction.ReopenPassport,
                TicketStatus.Resolved,
                TicketStatus.Reopened
            ),
            (
                TicketWorkflowAction.AutoClose,
                TicketStatus.Resolved,
                TicketStatus.Closed
            )
        };

        var cases = new TheoryData<
            TicketWorkflowAction,
            TicketStatus,
            TicketStatus,
            bool>();

        var actions = Enum.GetValues<TicketWorkflowAction>();
        var statuses = Enum.GetValues<TicketStatus>();

        foreach (var action in actions)
        {
            foreach (var currentStatus in statuses)
            {
                foreach (var targetStatus in statuses)
                {
                    var expected = allowedTransitions.Contains(
                        (action, currentStatus, targetStatus));

                    cases.Add(
                        action,
                        currentStatus,
                        targetStatus,
                        expected);
                }
            }
        }

        return cases;
    }

    [Theory]
    [MemberData(nameof(TransitionCases))]
    public void CanTransition_matches_workflow_rules(
        TicketWorkflowAction action,
        TicketStatus currentStatus,
        TicketStatus targetStatus,
        bool expected)
    {
        var result = TicketStatusWorkflow.CanTransition(
            action,
            currentStatus,
            targetStatus);

        Assert.Equal(expected, result);
    }

    [Theory]
    [InlineData(1, 0, 2)]
    [InlineData(1, 3, 2)]
    [InlineData(1, 99, 2)]
    [InlineData(1, 1, 0)]
    [InlineData(1, 1, 3)]
    [InlineData(1, 1, 99)]
    [InlineData(0, 1, 2)]
    [InlineData(99, 1, 2)]
    public void CanTransition_rejects_undefined_enum_values(
        int action,
        int currentStatus,
        int targetStatus)
    {
        var result = TicketStatusWorkflow.CanTransition(
            (TicketWorkflowAction)action,
            (TicketStatus)currentStatus,
            (TicketStatus)targetStatus);

        Assert.False(result);
    }


    [Theory]
    [InlineData(TicketStatus.New, TicketStatus.InProgress, true)]
    [InlineData(TicketStatus.Reopened, TicketStatus.InProgress, true)]
    [InlineData(TicketStatus.InProgress, TicketStatus.Resolved, false)]
    [InlineData(TicketStatus.Resolved, TicketStatus.Closed, false)]
    [InlineData(TicketStatus.Resolved, TicketStatus.Reopened, false)]
    [InlineData(TicketStatus.Closed, TicketStatus.InProgress, false)]
    [InlineData(TicketStatus.InProgress, TicketStatus.InProgress, false)]
    [InlineData(TicketStatus.New, (TicketStatus)3, false)]
    public void Patch_helpers_enforce_workflow_rules(
    TicketStatus currentStatus,
    TicketStatus targetStatus,
    bool expected)
    {
        var allowed = TicketStatusWorkflow.CanTransitionViaPatch(
            currentStatus,
            targetStatus);

        var rejectionReason =
            TicketStatusWorkflow.GetPatchRejectionReason(
                currentStatus,
                targetStatus);

        Assert.Equal(expected, allowed);

        if (expected)
        {
            Assert.Null(rejectionReason);
        }
        else
        {
            Assert.False(string.IsNullOrWhiteSpace(rejectionReason));
        }
    }

    [Fact]
    public void Patch_resolution_rejection_explains_required_workflow()
    {
        var reason = TicketStatusWorkflow.GetPatchRejectionReason(
            TicketStatus.InProgress,
            TicketStatus.Resolved);

        Assert.Equal(
            "Tickets must be resolved through a Resolution Passport.",
            reason);
    }

}