using FluentValidation;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Common;

namespace HelpDesk.Api.Validators;

public sealed class UpdateTicketRequestValidator
    : AbstractValidator<UpdateTicketRequestDto>
{
    public UpdateTicketRequestValidator()
    {
        RuleLevelCascadeMode = CascadeMode.Stop;

        RuleFor(request => request.RowVersion)
            .NotEmpty()
            .WithMessage("RowVersion is required.")
            .Must(RowVersionParser.IsValid)
            .WithMessage(
                "RowVersion must be a valid canonical 8-byte Base64 value.");

        RuleFor(request => request)
            .Must(HasRequestedChanges)
            .WithMessage("At least one update field must be provided.")
            .OverridePropertyName("request");

        When(request => request.Title is not null, () =>
        {
            RuleFor(request => request.Title)
                .NotEmpty()
                .WithMessage("Title cannot be empty.")
                .MaximumLength(200)
                .WithMessage("Title cannot exceed 200 characters.");
        });

        When(request => request.Description is not null, () =>
        {
            RuleFor(request => request.Description)
                .NotEmpty()
                .WithMessage("Description cannot be empty.")
                .MaximumLength(4000)
                .WithMessage("Description cannot exceed 4000 characters.");
        });

        When(request => request.CategoryId is not null, () =>
        {
            RuleFor(request => request.CategoryId)
                .GreaterThan(0)
                .WithMessage("Select a valid category.");
        });

        When(request => request.PriorityId is not null, () =>
        {
            RuleFor(request => request.PriorityId)
                .GreaterThan(0)
                .WithMessage("Select a valid priority.");
        });

        When(request => request.Status is not null, () =>
        {
            RuleFor(request => request.Status)
                .IsInEnum()
                .WithMessage("Select a valid ticket status.");
        });
    }

    private static bool HasRequestedChanges(
        UpdateTicketRequestDto request)
    {
        return request.Title is not null
            || request.Description is not null
            || request.CategoryId is not null
            || request.PriorityId is not null
            || request.Status is not null;
    }
}