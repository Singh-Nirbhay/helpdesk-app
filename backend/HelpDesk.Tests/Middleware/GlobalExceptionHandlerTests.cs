using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using HelpDesk.Api.Middleware;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using Microsoft.Extensions.Hosting;

namespace HelpDesk.Tests.Middleware;

public sealed class GlobalExceptionHandlerTests
{
    [Fact]
    public async Task Unexpected_exception_returns_generic_problem_details()
    {
        using var host = await CreateHostAsync(
            new InvalidOperationException(
                "Internal database failure"));

        using var client = host.GetTestClient();

        using var response = await client.GetAsync("/failure");

        Assert.Equal(
            HttpStatusCode.InternalServerError,
            response.StatusCode);

        Assert.Equal(
            "application/problem+json",
            response.Content.Headers.ContentType?.MediaType);

        var body = await response.Content.ReadAsStringAsync();

        using var document = JsonDocument.Parse(body);

        var problem = document.RootElement;

        Assert.Equal(
            500,
            problem.GetProperty("status").GetInt32());

        Assert.Equal(
            "An unexpected error occurred.",
            problem.GetProperty("title").GetString());

        Assert.Equal(
            "Please try again or contact support with the trace ID.",
            problem.GetProperty("detail").GetString());

        Assert.False(string.IsNullOrWhiteSpace(
            problem.GetProperty("traceId").GetString()));

        Assert.DoesNotContain(
            "Internal database failure", body);

        Assert.False(problem.TryGetProperty(
             "stackTrace", out _));

        Assert.False(problem.TryGetProperty(
            "exception", out _));

        Assert.DoesNotContain(
            nameof(InvalidOperationException), body);

        
    }

    [Fact]
    public async Task Client_cancellation_is_handled_without_response_body()
    {
        using var host = await CreateHostAsync(
            new InvalidOperationException());

        var handler = host.Services
    .GetRequiredService<IExceptionHandler>();

        using var cancellation = new CancellationTokenSource();
        using var responseBody = new MemoryStream();

        cancellation.Cancel();

        var context = new DefaultHttpContext
        {
            RequestAborted = cancellation.Token
        };

        context.Response.Body = responseBody;

        var handled = await handler.TryHandleAsync(
            context,
            new OperationCanceledException(cancellation.Token),
            cancellation.Token);

        Assert.True(handled);

        Assert.Equal(
            StatusCodes.Status499ClientClosedRequest,
            context.Response.StatusCode);

        Assert.Equal(0L, responseBody.Length);
    }

    [Fact]
    public async Task Cancellation_without_aborted_request_returns_500()
    {
        using var host = await CreateHostAsync(
            new OperationCanceledException(
                "Internal operation cancelled"));

        using var client = host.GetTestClient();

        using var response = await client.GetAsync("/failure");

        Assert.Equal(
            HttpStatusCode.InternalServerError,
            response.StatusCode);

        var body = await response.Content.ReadAsStringAsync();

        Assert.DoesNotContain(
            "Internal operation cancelled", body);
    }

    [Fact]
    public async Task Unsupported_content_type_uses_generic_fallback()
    {
        using var host = await CreateHostAsync(
            new InvalidOperationException(
                "Private exception details"));

        using var client = host.GetTestClient();

        using var request = new HttpRequestMessage(
            HttpMethod.Get, "/failure");

        request.Headers.Accept.ParseAdd("text/plain");

        using var response = await client.SendAsync(request);

        Assert.Equal(
            HttpStatusCode.InternalServerError,
            response.StatusCode);

        Assert.Equal(
            "text/plain",
            response.Content.Headers.ContentType?.MediaType);

        var body = await response.Content.ReadAsStringAsync();

        Assert.Contains("An unexpected error occurred.", body);
        Assert.Contains("Trace ID:", body);

        Assert.DoesNotContain(
            "Private exception details", body);
    }

    private static async Task<IHost> CreateHostAsync(
    Exception exception)
    {
        return await new HostBuilder()
            .UseEnvironment("Testing")
            .ConfigureWebHost(webBuilder =>
            {
                webBuilder
                    .UseTestServer()
                    .ConfigureServices(services =>
                    {
                        services.AddProblemDetails();

                        services.AddExceptionHandler<
                            GlobalExceptionHandler>();
                    })
                    .Configure(app =>
                    {
                        app.UseExceptionHandler();

                        app.Run(_ => Task.FromException(exception));
                    });
            })
            .StartAsync();
    }
}