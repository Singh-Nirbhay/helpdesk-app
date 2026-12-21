using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using HelpDesk.Api.Constants;
using HelpDesk.Api.DTOs;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static HelpDesk.Tests.Integration.TicketTestFixture;

namespace HelpDesk.Tests.Integration;

public sealed partial class TicketApiTests
{
    private const string AuthLogin = "/api/auth/login";
    private const string AuthRegister = "/api/auth/register";
    private const string AuthMe = "/api/auth/me";

    // Synthetic credential used only by isolated integration tests.
    private const string RegistrationTestPassword =
        "IdentityTest!2026";

    private static readonly JsonSerializerOptions AuthJsonOptions =
        new(JsonSerializerDefaults.Web);

    private static async Task<AuthResponseDto>
        ReadSuccessfulAuthAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        Assert.Equal(
            "application/json",
            response.Content.Headers.ContentType?.MediaType);

        Assert.True(
            response.Headers.CacheControl?.NoStore is true);

        var body = await response.Content.ReadAsStringAsync();

        using var document = JsonDocument.Parse(body);

        var root = document.RootElement;

        // Verify the actual JSON contract, not just deserialization.
        var userId = root.GetProperty("userId");

        Assert.Equal(JsonValueKind.String, userId.ValueKind);

        var auth = Assert.IsType<AuthResponseDto>(
            root.Deserialize<AuthResponseDto>(AuthJsonOptions));

        Assert.False(string.IsNullOrWhiteSpace(auth.UserId));
        Assert.False(string.IsNullOrWhiteSpace(auth.AccessToken));

        Assert.Equal(auth.UserId, userId.GetString());

        Assert.True(auth.ExpiresAtUtc > DateTimeOffset.UtcNow);

        return auth;
    }

    private static async Task AssertAuthenticatedIdentityAsync(
        HttpClient client,
        AuthResponseDto auth,
        string expectedUserId,
        string expectedRole)
    {
        Assert.Equal(expectedUserId, auth.UserId);
        Assert.Equal(expectedRole, auth.Role);

        // Inspect the JWT payload produced by the server.
        var jwt = new JwtSecurityTokenHandler()
            .ReadJwtToken(auth.AccessToken);

        var subject = Assert.Single(
            jwt.Claims,
            claim => claim.Type == JwtRegisteredClaimNames.Sub);

        Assert.Equal(expectedUserId, subject.Value);

        Assert.Equal(
            auth.ExpiresAtUtc.ToUnixTimeSeconds(),
            new DateTimeOffset(jwt.ValidTo).ToUnixTimeSeconds());

        // Exercise the actual JWT authentication middleware.
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue(
                "Bearer",
                auth.AccessToken);

        using var response = await client.GetAsync(AuthMe);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        Assert.True(
            response.Headers.CacheControl?.NoStore is true);

        var currentUser = Assert.IsType<CurrentUserDto>(
            await response.Content
                .ReadFromJsonAsync<CurrentUserDto>());

        Assert.Equal(expectedUserId, currentUser.Id);
        Assert.Equal(auth.UserId, currentUser.Id);
        Assert.Equal(auth.Email, currentUser.Email);
        Assert.Equal(expectedRole, currentUser.Role);
    }

    private async Task<AuthResponseDto> VerifySeededLoginAsync(
        string userKey,
        string expectedRole)
    {
        using var client = await _fixture.AnonymousClientAsync();

        using var response = await _fixture.PostSeededLoginAsync(
            client,
            userKey);

        var auth = await ReadSuccessfulAuthAsync(response);

        Assert.Equal($"Test {userKey}", auth.FullName);

        Assert.Equal(
            $"{userKey}@example.test",
            auth.Email);

        await AssertAuthenticatedIdentityAsync(
            client,
            auth,
            _fixture.UserId(userKey),
            expectedRole);

        return auth;
    }

    [Theory]
    [InlineData(Customer, AppRoles.Customer)]
    [InlineData(OtherCustomer, AppRoles.Customer)]
    [InlineData(Agent, AppRoles.Agent)]
    [InlineData(Manager, AppRoles.Manager)]
    [InlineData(Admin, AppRoles.Admin)]
    public async Task Login_returns_persisted_identity_for_every_role(
    string userKey,
    string expectedRole)
    {
        await VerifySeededLoginAsync(
            userKey,
            expectedRole);
    }

    [Fact]
    public async Task Login_preserves_distinct_identities_within_same_role()
    {
        var first = await VerifySeededLoginAsync(
            Customer,
            AppRoles.Customer);

        var second = await VerifySeededLoginAsync(
            OtherCustomer,
            AppRoles.Customer);

        Assert.Equal(first.Role, second.Role);

        Assert.NotEqual(first.UserId, second.UserId);

        Assert.NotEqual(first.Email, second.Email);
    }

    [Fact]
    public async Task Register_and_subsequent_login_preserve_user_identity()
    {
        // Arrange
        using var registrationClient =
            await _fixture.AnonymousClientAsync();

        var email = $"identity-{Guid.NewGuid():N}@example.test";

        var request = new RegisterRequestDto(
            FullName: "  Identity Contract User  ",
            Email: email,
            Password: RegistrationTestPassword);

        // Act: register through the actual application.
        using var registrationResponse =
            await registrationClient.PostAsJsonAsync(
                AuthRegister,
                request);

        var registered = await ReadSuccessfulAuthAsync(
            registrationResponse);

        Assert.Equal(email, registered.Email);
        Assert.Equal("Identity Contract User", registered.FullName);
        Assert.Equal(AppRoles.Customer, registered.Role);

        // Assert: verify the independently persisted user identity.
        await using (var db = _fixture.CreateDbContext())
        {
            var persisted = await db.Users
                .AsNoTracking()
                .SingleAsync(user => user.Email == email);

            Assert.Equal(persisted.Id, registered.UserId);
            Assert.Equal(persisted.Email, registered.Email);
            Assert.Equal(persisted.FullName, registered.FullName);

            var persistedRole = await (
                from userRole in db.UserRoles
                join role in db.Roles
                    on userRole.RoleId equals role.Id
                where userRole.UserId == persisted.Id
                select role.Name
            ).SingleAsync();

            Assert.Equal(AppRoles.Customer, persistedRole);
        }

        // Verify that the registration token authenticates
        // the newly created user.
        await AssertAuthenticatedIdentityAsync(
            registrationClient,
            registered,
            registered.UserId,
            AppRoles.Customer);

        // Act: authenticate independently using login.
        using var loginClient =
            await _fixture.AnonymousClientAsync();

        using var loginResponse = await loginClient.PostAsJsonAsync(
            AuthLogin,
            new LoginRequestDto(
                email,
                RegistrationTestPassword));

        var loggedIn = await ReadSuccessfulAuthAsync(loginResponse);

        // Assert: login returns the same persisted identity.
        Assert.Equal(registered.UserId, loggedIn.UserId);
        Assert.Equal(registered.Email, loggedIn.Email);
        Assert.Equal(registered.FullName, loggedIn.FullName);
        Assert.Equal(registered.Role, loggedIn.Role);

        await AssertAuthenticatedIdentityAsync(
            loginClient,
            loggedIn,
            registered.UserId,
            AppRoles.Customer);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Login_invalid_credentials_do_not_expose_identity(
    bool existingAccount)
    {
        using var client = await _fixture.AnonymousClientAsync();

        var email = existingAccount
            ? $"{OtherCustomer}@example.test"
            : $"missing-{Guid.NewGuid():N}@example.test";

        var request = new LoginRequestDto(
            Email: email,
            Password: "IncorrectPassword!2026");

        using var response = await client.PostAsJsonAsync(
            AuthLogin,
            request);

        using var problem = await ReadProblemResponseAsync(
            response,
            HttpStatusCode.Unauthorized);

        var root = problem.RootElement;

        Assert.Equal(
            "Invalid email or password.",
            root.GetProperty("detail").GetString());

        Assert.False(root.TryGetProperty("userId", out _));
        Assert.False(root.TryGetProperty("accessToken", out _));
    }

    [Theory]
    [InlineData("userId", "forged-user-id")]
    [InlineData("role", AppRoles.Admin)]
    public async Task Register_rejects_client_controlled_identity_fields(
    string propertyName,
    string propertyValue)
    {
        using var client = await _fixture.AnonymousClientAsync();

        var email = $"overposting-{Guid.NewGuid():N}@example.test";

        var payload = new Dictionary<string, object?>
        {
            ["fullName"] = "Rejected Registration",
            ["email"] = email,
            ["password"] = RegistrationTestPassword,
            [propertyName] = propertyValue
        };

        using var response = await client.PostAsJsonAsync(
            AuthRegister,
            payload);

        using var problem = await ReadProblemResponseAsync(
            response,
            HttpStatusCode.BadRequest);

        Assert.False(
            problem.RootElement.TryGetProperty("accessToken", out _));

        // Verify that invalid registration did not create a user.
        await using var db = _fixture.CreateDbContext();

        Assert.False(await db.Users
            .AnyAsync(user => user.Email == email));
    }

    [Fact]
    public async Task Me_without_authentication_returns_unauthorized()
    {
        using var client = await _fixture.AnonymousClientAsync();

        using var response = await client.GetAsync(AuthMe);

        Assert.Equal(
            HttpStatusCode.Unauthorized,
            response.StatusCode);
    }
}