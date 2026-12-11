using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading.Tasks;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using HelpDesk.Api.Constants;
using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace HelpDesk.Tests.Integration;

public sealed class TicketTestFixture : IDisposable
{
    public const string Customer = "customer";
    public const string OtherCustomer = "othercustomer";
    public const string Agent = "agent";
    public const string Manager = "manager";
    public const string Admin = "admin";

    // Synthetic credentials exclusively for the disposable test database.
    private const string TestPassword = "TicketTest!2026_Only";
    private readonly string _connectionString;
    private readonly WebApplicationFactory<Program> _factory;
    private readonly Lazy<Task> _initialization;
    private readonly Dictionary<string, string> _userIds = new();

    public TicketTestFixture()
    {
        _connectionString = GetSafeTestConnection();
        _factory = new TicketApiFactory();
        _initialization = new Lazy<Task>(InitializeAsync);
    }

    private static string GetSafeTestConnection()
    {
        var value = Environment.GetEnvironmentVariable(
            "ConnectionStrings__DefaultConnection");
        var marker = Environment.GetEnvironmentVariable("HELPDESK_TEST_DATABASE");
        if (string.IsNullOrWhiteSpace(value) || string.IsNullOrWhiteSpace(marker))
            throw new InvalidOperationException("Run the isolated ticket test setup first.");

        var connection = new SqlConnectionStringBuilder(value);
        if (connection.DataSource != "localhost,1433"
            || connection.InitialCatalog != marker
            || !Regex.IsMatch(marker, @"\AHelpDeskTests_[0-9a-f]{32}\z"))
            throw new InvalidOperationException("Refusing to use a non-test database.");

        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("Jwt__SigningKey")))
            throw new InvalidOperationException("A separate test JWT signing key is required.");

        return connection.ConnectionString;
    }

    private async Task InitializeAsync()
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var environment = services.GetRequiredService<IHostEnvironment>();
        var db = services.GetRequiredService<HelpDeskDbContext>();
        var actual = new SqlConnectionStringBuilder(db.Database.GetConnectionString()
            ?? throw new InvalidOperationException("Missing test host connection."));
        var expected = new SqlConnectionStringBuilder(_connectionString);

        if (!environment.IsEnvironment("Testing")
            || actual.InitialCatalog != expected.InitialCatalog
            || actual.DataSource != expected.DataSource)
            throw new InvalidOperationException("The test host is not isolated.");

        if (await db.Database.CanConnectAsync())
            throw new InvalidOperationException("Test database already exists. Generate a new test database name.");

        await db.Database.MigrateAsync();
        await SeedUsersAsync(services);
    }

    private async Task SeedUsersAsync(IServiceProvider services)
    {
        var roles = services.GetRequiredService<RoleManager<IdentityRole>>();
        var users = services.GetRequiredService<UserManager<ApplicationUser>>();
        foreach (var role in new[] { AppRoles.Customer, AppRoles.Agent, AppRoles.Manager, AppRoles.Admin })
        {
            if (!await roles.RoleExistsAsync(role))
                EnsureSucceeded(await roles.CreateAsync(new IdentityRole(role)));
        }

        await CreateUserAsync(users, Customer, AppRoles.Customer);
        await CreateUserAsync(users, OtherCustomer, AppRoles.Customer);
        await CreateUserAsync(users, Agent, AppRoles.Agent);
        await CreateUserAsync(users, Manager, AppRoles.Manager);
        await CreateUserAsync(users, Admin, AppRoles.Admin);
    }

    private async Task CreateUserAsync(UserManager<ApplicationUser> users, string key, string role)
    {
        var user = new ApplicationUser
        {
            UserName = EmailFor(key),
            Email = EmailFor(key),
            FullName = $"Test {key}",
            EmailConfirmed = true
        };
        EnsureSucceeded(await users.CreateAsync(user, TestPassword));
        EnsureSucceeded(await users.AddToRoleAsync(user, role));
        _userIds.Add(key, user.Id);
    }

    private static void EnsureSucceeded(IdentityResult result)
    {
        if (!result.Succeeded)
            throw new InvalidOperationException(string.Join(", ", result.Errors.Select(e => e.Code)));
    }

    private static string EmailFor(string key) => $"{key}@example.test";

    public async Task<HttpClient> AnonymousClientAsync()
    {
        await _initialization.Value;
        return _factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"),
            AllowAutoRedirect = false,
            HandleCookies = false
        });
    }

    public Task<HttpResponseMessage> PostSeededLoginAsync(
    HttpClient client,
    string key)
    {
        return client.PostAsJsonAsync(
            "/api/auth/login",
            new LoginRequestDto(
                EmailFor(key),
                TestPassword));
    }

    public async Task<HttpClient> LoginAsync(string key)
    {
        var client = await AnonymousClientAsync();

        try
        {
            using var response = await PostSeededLoginAsync(
                client,
                key);

            response.EnsureSuccessStatusCode();

            var auth = await response.Content
                .ReadFromJsonAsync<AuthResponseDto>()
                ?? throw new InvalidOperationException(
                    "Missing login response.");

            if (string.IsNullOrWhiteSpace(auth.UserId)
                || !string.Equals(
                    UserId(key),
                    auth.UserId,
                    StringComparison.Ordinal))
            {
                throw new InvalidOperationException(
                    "Login response identity does not match the seeded user.");
            }

            client.DefaultRequestHeaders.Authorization =
                new AuthenticationHeaderValue(
                    "Bearer",
                    auth.AccessToken);

            return client;
        }
        catch
        {
            client.Dispose();
            throw;
        }
    }

    public string UserId(string key) => _userIds[key];

    public HelpDeskDbContext CreateDbContext(params IInterceptor[] interceptors)
    {
        var options = new DbContextOptionsBuilder<HelpDeskDbContext>()
            .UseSqlServer(_connectionString)
            .AddInterceptors(interceptors)
            .Options;
        return new HelpDeskDbContext(options);
    }

    // Keep the generated test database for inspection; never drop the development database.
    public void Dispose() => _factory.Dispose();

    private sealed class TicketApiFactory : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Testing");
        }
    }
}
