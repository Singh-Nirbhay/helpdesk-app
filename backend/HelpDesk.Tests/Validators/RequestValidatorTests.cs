using FluentValidation.TestHelper;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Validators;
using Xunit;

namespace HelpDesk.Tests.Validators;

public sealed class RequestValidatorTests
{
    private const string ValidRowVersion = "AAAAAAAAAAA=";

    [Fact]
    public void Registration_rejects_invalid_fields()
    {
        var validator = new RegisterRequestValidator();

        var request = new RegisterRequestDto(
            " A ",
            "invalid-email",
            "weak");

        var result = validator.TestValidate(request);

        result.ShouldHaveValidationErrorFor(x => x.FullName);
        result.ShouldHaveValidationErrorFor(x => x.Email);
        result.ShouldHaveValidationErrorFor(x => x.Password);
    }

    [Fact]
    public void Registration_accepts_valid_request()
    {
        var validator = new RegisterRequestValidator();

        var request = new RegisterRequestDto(
            "Test Customer",
            "customer@example.test",
            "ValidPassword1!");

        validator.TestValidate(request)
            .ShouldNotHaveAnyValidationErrors();
    }

    [Theory]
    [InlineData("validpassword1!")]
    [InlineData("VALIDPASSWORD1!")]
    [InlineData("ValidPassword!!")]
    [InlineData("ValidPassword12")]
    public void Registration_enforces_password_complexity(
        string password)
    {
        var validator = new RegisterRequestValidator();

        var request = new RegisterRequestDto(
            "Test Customer",
            "customer@example.test",
            password);

        validator.TestValidate(request)
            .ShouldHaveValidationErrorFor(x => x.Password);
    }

    [Fact]
    public void Login_rejects_missing_credentials()
    {
        var validator = new LoginRequestValidator();

        var request = new LoginRequestDto("", "");

        var result = validator.TestValidate(request);

        result.ShouldHaveValidationErrorFor(x => x.Email);
        result.ShouldHaveValidationErrorFor(x => x.Password);
    }

    [Fact]
    public void Login_does_not_enforce_registration_password_policy()
    {
        var validator = new LoginRequestValidator();

        var request = new LoginRequestDto(
            "customer@example.test",
            "OldPassword");

        validator.TestValidate(request)
            .ShouldNotHaveAnyValidationErrors();
    }

    [Fact]
    public void Creation_rejects_whitespace_and_invalid_ids()
    {
        var validator = new CreateTicketRequestValidator();

        var request = new CreateTicketRequestDto(
            "   ",
            "",
            0,
            -1);

        var result = validator.TestValidate(request);

        result.ShouldHaveValidationErrorFor(x => x.Title);
        result.ShouldHaveValidationErrorFor(x => x.Description);
        result.ShouldHaveValidationErrorFor(x => x.CategoryId);
        result.ShouldHaveValidationErrorFor(x => x.PriorityId);
    }

    [Fact]
    public void Creation_enforces_maximum_lengths()
    {
        var validator = new CreateTicketRequestValidator();

        var request = new CreateTicketRequestDto(
            new string('a', 201),
            new string('b', 4001),
            1,
            1);

        var result = validator.TestValidate(request);

        result.ShouldHaveValidationErrorFor(x => x.Title);
        result.ShouldHaveValidationErrorFor(x => x.Description);
    }

    [Fact]
    public void Creation_accepts_valid_request()
    {
        var validator = new CreateTicketRequestValidator();

        var request = new CreateTicketRequestDto(
            "VPN issue",
            "Unable to connect.",
            2,
            3);

        validator.TestValidate(request)
            .ShouldNotHaveAnyValidationErrors();
    }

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
}