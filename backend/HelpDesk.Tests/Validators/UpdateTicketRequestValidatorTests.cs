using FluentValidation.TestHelper;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Validators;
using Xunit;

namespace HelpDesk.Tests.Validators;

public sealed class UpdateTicketRequestValidatorTests
{
    private const string ValidRowVersion = "AAAAAAAAAAA=";

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("invalid")]
    [InlineData("AAAAAAAAAAA")]
    [InlineData("AAAAAAAAAAB=")]
    [InlineData("AAAAAAAAAAAA")]
    public void Update_rejects_invalid_row_version(
        string? rowVersion)
    {
        var validator = new UpdateTicketRequestValidator();

        var request = new UpdateTicketRequestDto(
            Title: "Updated title",
            RowVersion: rowVersion);

        validator.TestValidate(request)
            .ShouldHaveValidationErrorFor(x => x.RowVersion);
    }

    [Fact]
    public void Update_requires_at_least_one_changed_field()
    {
        var validator = new UpdateTicketRequestValidator();

        var request = new UpdateTicketRequestDto(
            RowVersion: ValidRowVersion);

        validator.TestValidate(request)
            .ShouldHaveValidationErrorFor("request");
    }

    [Fact]
    public void Update_accepts_partial_request()
    {
        var validator = new UpdateTicketRequestValidator();

        var request = new UpdateTicketRequestDto(
            PriorityId: 3,
            RowVersion: ValidRowVersion);

        validator.TestValidate(request)
            .ShouldNotHaveAnyValidationErrors();
    }

    [Fact]
    public void Update_rejects_invalid_supplied_fields()
    {
        var validator = new UpdateTicketRequestValidator();

        var request = new UpdateTicketRequestDto(
            Title: " ",
            Description: "",
            CategoryId: 0,
            PriorityId: -1,
            Status: (TicketStatus)999,
            AssignedToId: " agent-id ",
            RowVersion: ValidRowVersion);

        var result = validator.TestValidate(request);

        result.ShouldHaveValidationErrorFor(x => x.Title);
        result.ShouldHaveValidationErrorFor(x => x.Description);
        result.ShouldHaveValidationErrorFor(x => x.CategoryId);
        result.ShouldHaveValidationErrorFor(x => x.PriorityId);
        result.ShouldHaveValidationErrorFor(x => x.Status);
        result.ShouldHaveValidationErrorFor(x => x.AssignedToId);
    }

    [Fact]
    public void Update_rejects_title_over_200_characters()
    {
        var validator = new UpdateTicketRequestValidator();
        var request = new UpdateTicketRequestDto(
            Title: new string('a', 201), RowVersion: ValidRowVersion);

        validator.TestValidate(request)
            .ShouldHaveValidationErrorFor(x => x.Title)
            .Only();
    }

    [Theory]
    [InlineData(" ")]
    [InlineData(" agent-1")]
    [InlineData("agent-1 ")]
    public void Update_rejects_invalid_assignee_whitespace(string assigneeId)
    {
        var validator = new UpdateTicketRequestValidator();
        var request = new UpdateTicketRequestDto(
            AssignedToId: assigneeId, RowVersion: ValidRowVersion);

        validator.TestValidate(request)
            .ShouldHaveValidationErrorFor(x => x.AssignedToId)
            .Only();
    }

    [Fact]
    public void Update_accepts_title_at_maximum_length()
    {
        var validator = new UpdateTicketRequestValidator();
        var request = new UpdateTicketRequestDto(
            Title: new string('a', 200), RowVersion: ValidRowVersion);

        validator.TestValidate(request)
            .ShouldNotHaveAnyValidationErrors();
    }
}
