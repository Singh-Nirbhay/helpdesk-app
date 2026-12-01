using FluentValidation;
using HelpDesk.Api.DTOs;

namespace HelpDesk.Api.Validators;

public sealed class CreateTicketRequestValidator
    : AbstractValidator<CreateTicketRequestDto>
{
    public CreateTicketRequestValidator()
    {
        RuleLevelCascadeMode = CascadeMode.Stop;

        RuleFor(request => request.Title)
            .NotEmpty()
            .WithMessage("Title is required.")
            .MaximumLength(200)
            .WithMessage("Title cannot exceed 200 characters.");

        RuleFor(request => request.Description)
            .NotEmpty()
            .WithMessage("Description is required.")
            .MaximumLength(4000)
            .WithMessage("Description cannot exceed 4000 characters.");

        RuleFor(request => request.CategoryId)
            .GreaterThan(0)
            .WithMessage("Select a valid category.");

        RuleFor(request => request.PriorityId)
            .GreaterThan(0)
            .WithMessage("Select a valid priority.");
    }
}