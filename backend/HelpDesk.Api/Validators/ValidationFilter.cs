using System.Text.Json;
using FluentValidation;
using FluentValidation.Results;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace HelpDesk.Api.Validators;

public sealed class ValidationFilter : IAsyncActionFilter
{
    private readonly ProblemDetailsFactory _problemDetailsFactory;

    public ValidationFilter(
        ProblemDetailsFactory problemDetailsFactory)
    {
        _problemDetailsFactory = problemDetailsFactory;
    }

    public async Task OnActionExecutionAsync(
        ActionExecutingContext context,
        ActionExecutionDelegate next)
    {
        var failures = await ValidateArgumentsAsync(context);

        if (failures.Count > 0)
        {
            context.Result = CreateValidationErrorResponse(
                context.HttpContext,
                failures);

            return;
        }

        await next();
    }

    private static async Task<List<ValidationFailure>>
        ValidateArgumentsAsync(ActionExecutingContext context)
    {
        var failures = new List<ValidationFailure>();

        var services = context.HttpContext.RequestServices;
        var cancellationToken = context.HttpContext.RequestAborted;

        foreach (var argument in context.ActionArguments.Values)
        {
            if (argument is null)
            {
                continue;
            }

            var validatorType = typeof(IValidator<>)
                .MakeGenericType(argument.GetType());

            if (services.GetService(validatorType)
                is not IValidator validator)
            {
                continue;
            }

            var validationContext =
                new ValidationContext<object>(argument);

            var result = await validator.ValidateAsync(
                validationContext,
                cancellationToken);

            failures.AddRange(result.Errors);
        }

        return failures;
    }

    private BadRequestObjectResult CreateValidationErrorResponse(
        HttpContext httpContext,
        IEnumerable<ValidationFailure> failures)
    {
        var modelState = new ModelStateDictionary();

        foreach (var failure in failures)
        {
            var propertyName = JsonNamingPolicy.CamelCase
                .ConvertName(failure.PropertyName);

            modelState.AddModelError(
                propertyName,
                failure.ErrorMessage);
        }

        var problemDetails = _problemDetailsFactory
            .CreateValidationProblemDetails(
                httpContext,
                modelState,
                statusCode: StatusCodes.Status400BadRequest);

        return new BadRequestObjectResult(problemDetails)
        {
            ContentTypes = { "application/problem+json" }
        };
    }
}