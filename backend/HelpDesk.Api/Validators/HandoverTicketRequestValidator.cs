using FluentValidation;
using HelpDesk.Api.Common;
using HelpDesk.Api.DTOs;

namespace HelpDesk.Api.Validators;

public sealed class HandoverTicketRequestValidator
    : AbstractValidator<HandoverTicketRequestDto>
{
    public HandoverTicketRequestValidator()
    {
        RuleLevelCascadeMode = CascadeMode.Stop;

        RuleFor(request => request.ToUserId)
            .NotEmpty()
            .WithMessage("Recipient ID is required.")
            .MaximumLength(450)
            .WithMessage(
                "Recipient ID cannot exceed 450 characters.")
            .Must(HasNoSurroundingWhitespace)
            .WithMessage(
                "Recipient ID cannot contain leading or trailing spaces.");

        RuleFor(request => request.Reason)
            .NotEmpty()
            .WithMessage("Handover reason is required.")
            .MaximumLength(500)
            .WithMessage(
                "Handover reason cannot exceed 500 characters.");

        RuleFor(request => request.RowVersion)
            .NotEmpty()
            .WithMessage("RowVersion is required.")
            .Must(RowVersionParser.IsValid)
            .WithMessage(
                "RowVersion must be a valid canonical 8-byte Base64 value.");
    }

    private static bool HasNoSurroundingWhitespace(string? value)
    {
        return value is not null
            && string.Equals(
                value,
                value.Trim(),
                StringComparison.Ordinal);
    }
}