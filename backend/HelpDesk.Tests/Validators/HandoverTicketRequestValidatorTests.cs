using FluentValidation.TestHelper;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Validators;
using Xunit;

namespace HelpDesk.Tests.Validators;

public sealed class HandoverTicketRequestValidatorTests
{
    private const string ValidRowVersion = "AAAAAAAAAAA=";

    private readonly HandoverTicketRequestValidator _validator = new();

    [Fact]
    public void Handover_accepts_valid_request()
    {
        var request = BuildValidRequest();

        _validator.TestValidate(request)
            .ShouldNotHaveAnyValidationErrors();
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData(" agent-123")]
    [InlineData("agent-123 ")]
    [InlineData("agent-123\t")]
    public void Handover_rejects_invalid_recipient_id(
        string? recipientId)
    {
        var request = BuildValidRequest() with
        {
            ToUserId = recipientId
        };

        _validator.TestValidate(request)
            .ShouldHaveValidationErrorFor(x => x.ToUserId)
            .Only();
    }

    [Fact]
    public void Handover_rejects_recipient_id_over_maximum_length()
    {
        var request = BuildValidRequest() with
        {
            ToUserId = new string('a', 451)
        };

        _validator.TestValidate(request)
            .ShouldHaveValidationErrorFor(x => x.ToUserId)
            .Only();
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("\t\r\n")]
    public void Handover_rejects_missing_or_blank_reason(
        string? reason)
    {
        var request = BuildValidRequest() with
        {
            Reason = reason
        };

        _validator.TestValidate(request)
            .ShouldHaveValidationErrorFor(x => x.Reason)
            .Only();
    }

    [Fact]
    public void Handover_rejects_reason_over_maximum_length()
    {
        var request = BuildValidRequest() with
        {
            Reason = new string('a', 501)
        };

        _validator.TestValidate(request)
            .ShouldHaveValidationErrorFor(x => x.Reason)
            .Only();
    }

    [Fact]
    public void Handover_accepts_fields_at_maximum_length()
    {
        var request = BuildValidRequest() with
        {
            ToUserId = new string('a', 450),
            Reason = new string('b', 500)
        };

        _validator.TestValidate(request)
            .ShouldNotHaveAnyValidationErrors();
    }

    [Fact]
    public void Handover_accepts_reason_with_surrounding_whitespace()
    {
        var request = BuildValidRequest() with
        {
            Reason = "  End of shift  "
        };

        _validator.TestValidate(request)
            .ShouldNotHaveAnyValidationErrors();
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData("", false)]
    [InlineData("   ", false)]
    [InlineData("invalid", false)]
    [InlineData("AAAAAAAAAAA", false)]
    [InlineData("AAAAAAAAAAB=", false)]
    [InlineData("AAAAAAAAAA==", false)]
    [InlineData("AAAAAAAAAAAA", false)]
    [InlineData("AAAAAAAAAA?=", false)]
    [InlineData(" AAAAAAAAAAA=", false)]
    [InlineData("AAAAAAAAAAA=", true)]
    [InlineData("AQIDBAUGBwg=", true)]
    [InlineData("//////////8=", true)]
    public void Patch_and_handover_enforce_identical_row_version_rules(
        string? rowVersion,
        bool expected)
    {
        var handoverRequest = BuildValidRequest() with
        {
            RowVersion = rowVersion
        };

        var patchRequest = new UpdateTicketRequestDto(
            Title: "Updated title",
            RowVersion: rowVersion);

        var patchValidator = new UpdateTicketRequestValidator();

        var handoverResult =
            _validator.TestValidate(handoverRequest);

        var patchResult =
            patchValidator.TestValidate(patchRequest);

        if (expected)
        {
            handoverResult.ShouldNotHaveAnyValidationErrors();
            patchResult.ShouldNotHaveAnyValidationErrors();
        }
        else
        {
            handoverResult
                .ShouldHaveValidationErrorFor(x => x.RowVersion)
                .Only();

            patchResult
                .ShouldHaveValidationErrorFor(x => x.RowVersion)
                .Only();
        }
    }

    private static HandoverTicketRequestDto BuildValidRequest()
    {
        return new HandoverTicketRequestDto(
            ToUserId: "agent-123",
            Reason: "End of shift",
            RowVersion: ValidRowVersion);
    }
}