using System.Diagnostics;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;

namespace HelpDesk.Api.Middleware;

public sealed class GlobalExceptionHandler : IExceptionHandler
{
    private readonly IProblemDetailsService _problemDetailsService;
    private readonly ILogger<GlobalExceptionHandler> _logger;

    public GlobalExceptionHandler(
        IProblemDetailsService problemDetailsService,
        ILogger<GlobalExceptionHandler> logger)
    {
        _problemDetailsService = problemDetailsService;
        _logger = logger;
    }

    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext,
        Exception exception,
        CancellationToken cancellationToken)
    {
        var traceId = Activity.Current?.Id
            ?? httpContext.TraceIdentifier;

        if (IsClientCancellation(httpContext, exception))
        {
            HandleClientCancellation(httpContext, traceId);
            return true;
        }

        if (httpContext.Response.HasStarted)
        {
            return false;
        }

        _logger.LogError(
            exception,
            "Unhandled exception for {Method} {Path}. TraceId: {TraceId}",
            httpContext.Request.Method,
            httpContext.Request.Path,
            traceId);

        httpContext.Response.StatusCode =
            StatusCodes.Status500InternalServerError;

        await WriteProblemDetailsAsync(
            httpContext,
            traceId,
            cancellationToken);

        return true;
    }

    private static bool IsClientCancellation(
        HttpContext httpContext,
        Exception exception)
    {
        return exception is OperationCanceledException
            && httpContext.RequestAborted.IsCancellationRequested;
    }

    private void HandleClientCancellation(
        HttpContext httpContext,
        string traceId)
    {
        _logger.LogInformation(
            "Request cancelled by client for {Method} {Path}. TraceId: {TraceId}",
            httpContext.Request.Method,
            httpContext.Request.Path,
            traceId);

        if (!httpContext.Response.HasStarted)
        {
            httpContext.Response.StatusCode =
                StatusCodes.Status499ClientClosedRequest;
        }
    }

    private async Task WriteProblemDetailsAsync(
        HttpContext httpContext,
        string traceId,
        CancellationToken cancellationToken)
    {
        var problemDetails = new ProblemDetails
        {
            Status = StatusCodes.Status500InternalServerError,
            Title = "An unexpected error occurred.",
            Detail = "Please try again or contact support with the trace ID."
        };

        problemDetails.Extensions["traceId"] = traceId;

        var written = await _problemDetailsService.TryWriteAsync(
            new ProblemDetailsContext
            {
                HttpContext = httpContext,
                ProblemDetails = problemDetails
            });

        if (!written)
        {
            httpContext.Response.ContentType = "text/plain; charset=utf-8";

            await httpContext.Response.WriteAsync(
                $"An unexpected error occurred. Trace ID: {traceId}",
                cancellationToken);
        }
    }
}