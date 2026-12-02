using FluentValidation;
using HelpDesk.Api.DTOs;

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
            .Must(IsValidRowVersion)
            .WithMessage("RowVersion must be a valid canonical 8-byte Base64 value.");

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

        When(request => request.AssignedToId is not null, () =>
        {
            RuleFor(request => request.AssignedToId)
                .NotEmpty()
                .WithMessage("Assignee ID cannot be empty.")
                .MaximumLength(450)
                .WithMessage("Assignee ID cannot exceed 450 characters.")
                .Must(HasNoSurroundingWhitespace)
                .WithMessage("Assignee ID cannot contain leading or trailing spaces.");
        });
    }

    private static bool HasRequestedChanges(
        UpdateTicketRequestDto request)
    {
        return request.Title is not null
            || request.Description is not null
            || request.CategoryId is not null
            || request.PriorityId is not null
            || request.Status is not null
            || request.AssignedToId is not null;
    }

    private static bool HasNoSurroundingWhitespace(
        string? value)
    {
        return value is not null
            && string.Equals(
                value,
                value.Trim(),
                StringComparison.Ordinal);
    }

    private static bool IsValidRowVersion(string? rowVersion)
    {
        if (rowVersion is not { Length: 12 })
        {
            return false;
        }

        Span<byte> buffer = stackalloc byte[8];

        return Convert.TryFromBase64String(
                   rowVersion,
                   buffer,
                   out int bytesWritten)
            && bytesWritten == 8
            && Convert.ToBase64String(buffer) == rowVersion;
    }
}