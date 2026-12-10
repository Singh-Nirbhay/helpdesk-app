using Scalar.AspNetCore;
using HelpDesk.Api.Data;
using Microsoft.EntityFrameworkCore;
using HelpDesk.Api.Services;
using HelpDesk.Api.Configuration;
using HelpDesk.Api.Data.Entities;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using HelpDesk.Api.Data.Seed;
using System.Text.Json.Serialization;
using HelpDesk.Api.Middleware;
using FluentValidation;
using HelpDesk.Api.Validators;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddProblemDetails(options =>
{
    options.CustomizeProblemDetails = context =>
    {
        context.ProblemDetails.Extensions["traceId"] =
            context.HttpContext.TraceIdentifier;

        if (context.ProblemDetails is HttpValidationProblemDetails validationProblem)
        {
            validationProblem.Errors = validationProblem.Errors
                .GroupBy(error =>
                    JsonNamingPolicy.CamelCase.ConvertName(error.Key),
                    StringComparer.Ordinal)
                .ToDictionary(
                    group => group.Key,
                    group => group
                        .SelectMany(error => error.Value)
                        .Distinct(StringComparer.Ordinal)
                        .ToArray(),
                    StringComparer.Ordinal);
        }
    };
});

builder.Services.AddExceptionHandler<GlobalExceptionHandler>();

builder.Services.AddValidatorsFromAssemblyContaining<Program>();

// Add services to the container.

builder.Services.AddControllers(options =>
{

    options.SuppressImplicitRequiredAttributeForNonNullableReferenceTypes
        = true;
    options.Filters.Add<ValidationFilter>();
})
.AddJsonOptions(options =>
{
    var converters = options.JsonSerializerOptions.Converters;

    converters.Add(
        new JsonStringEnumConverter<TicketStatus>(
            namingPolicy: null,
            allowIntegerValues: false));

    converters.Add(
        new JsonStringEnumConverter<ClosureType>(
            namingPolicy: null,
            allowIntegerValues: false));

    converters.Add(
        new JsonStringEnumConverter<TicketAuditEventType>(
            namingPolicy: null,
            allowIntegerValues: false));
});
// Learn more about configuring OpenAPI at https://aka.ms/aspnet/openapi
builder.Services.AddOpenApi();

//CORS
builder.Services.AddCors(options =>
{
    options.AddPolicy("AngularClient", policy =>
    {
        policy.WithOrigins("http://localhost:4200")
              .AllowAnyHeader()
              .AllowAnyMethod();
    });
});

var connectionString =
    builder.Configuration.GetConnectionString("DefaultConnection")
    ?? throw new InvalidOperationException(
        "DefaultConnection connection string is missing");
builder.Services.AddDbContext<HelpDeskDbContext>(option =>
{
    option.UseSqlServer(connectionString);
});

//Implementing identity registration

builder.Services.AddIdentityCore<ApplicationUser>(options =>
{
    // Password policy
    options.Password.RequiredLength = 12;
    options.Password.RequireDigit = true;
    options.Password.RequireLowercase = true;
    options.Password.RequireUppercase = true;
    options.Password.RequireNonAlphanumeric = true;

    // Account lockout policy
    options.Lockout.AllowedForNewUsers = true;
    options.Lockout.MaxFailedAccessAttempts = 5;
    options.Lockout.DefaultLockoutTimeSpan =
        TimeSpan.FromMinutes(5);

    // User account rules
    options.User.RequireUniqueEmail = true;
})
.AddRoles<IdentityRole>()
.AddEntityFrameworkStores<HelpDeskDbContext>()
.AddSignInManager();

//Service registration
builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer();

builder.Services
    .AddOptions<JwtBearerOptions>(
        JwtBearerDefaults.AuthenticationScheme)
    .Configure<IOptions<JwtOptions>>((options, jwtOptions) =>
    {
        var jwt = jwtOptions.Value;

        options.MapInboundClaims = true;
        options.IncludeErrorDetails =
                               builder.Environment.IsDevelopment();
        options.SaveToken = false;

        options.TokenValidationParameters =
            new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidIssuer = jwt.Issuer,

                ValidateAudience = true,
                ValidAudience = jwt.Audience,

                ValidateLifetime = true,
                RequireExpirationTime = true,

                ValidateIssuerSigningKey = true,
                RequireSignedTokens = true,

                IssuerSigningKey = new SymmetricSecurityKey(
                    Encoding.UTF8.GetBytes(jwt.SigningKey)),

                ValidAlgorithms = new[]
                {
                    SecurityAlgorithms.HmacSha256
                },

                ClockSkew = TimeSpan.FromSeconds(30),

                NameClaimType = ClaimTypes.Name,
                RoleClaimType = ClaimTypes.Role
            };
    });

builder.Services.AddAuthorization();


//application service
builder.Services.AddScoped<
    ILookupService,
    LookupService>();

builder.Services.AddScoped<
    IAuthService,
    AuthService>();
builder.Services.AddSingleton<
    TimeProvider>(TimeProvider.System);

builder.Services.AddScoped<
    ITicketNumberGenerator,
    SqlServerTicketNumberGenerator>();

builder.Services.AddScoped<
    ITicketAuditRecorder,
    TicketAuditRecorder>();

builder.Services.AddScoped<
    ITicketService,
    TicketService>();

builder.Services.AddScoped<
    ITicketHandoverService,
    TicketHandoverService>();

builder.Services.AddScoped<
    ITicketTimelineService,
    TicketTimelineService>();

//Registering the option pattern
builder.Services.AddOptions<JwtOptions>()
    .BindConfiguration(JwtOptions.SectionName)
    .ValidateDataAnnotations()
    .ValidateOnStart();

var app = builder.Build();

app.UseExceptionHandler();
app.UseStatusCodePages();

// Configure the HTTP request pipeline.
if (app.Environment.IsDevelopment())
{
    await IdentitySeeder.SeedAsync(app.Services);
    app.MapOpenApi();
    app.MapScalarApiReference();
}

app.UseHttpsRedirection();

app.UseCors("AngularClient");

app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

app.Run();


public partial class Program
{
}