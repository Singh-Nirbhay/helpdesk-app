using FluentValidation.TestHelper;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Validators;
using Xunit;
using System.Text.Json;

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

    [Theory]
    [InlineData("""
    {"assignedToId":"agent-123","rowVersion":"AAAAAAAAAAA="}
    """)]
    [InlineData("""
    {"assignedToId":null,"rowVersion":"AAAAAAAAAAA="}
    """)]
    [InlineData("""
    {"assignedToId":"agent-123","priorityId":4,"rowVersion":"AAAAAAAAAAA="}
    """)]
    [InlineData("""
    {"AssignedToId":"agent-123","rowVersion":"AAAAAAAAAAA="}
    """)]
    public void Update_contract_rejects_assignment_property(string json)
    {
        var options = new JsonSerializerOptions(
            JsonSerializerDefaults.Web);

        Assert.Throws<JsonException>(() =>
            JsonSerializer.Deserialize<UpdateTicketRequestDto>(
                json, options));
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
            RowVersion: ValidRowVersion);

        var result = validator.TestValidate(request);

        result.ShouldHaveValidationErrorFor(x => x.Title);
        result.ShouldHaveValidationErrorFor(x => x.Description);
        result.ShouldHaveValidationErrorFor(x => x.CategoryId);
        result.ShouldHaveValidationErrorFor(x => x.PriorityId);
        result.ShouldHaveValidationErrorFor(x => x.Status);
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
