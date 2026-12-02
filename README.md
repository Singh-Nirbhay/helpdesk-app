# HelpDesk Application

## 1. Overview & tech stack

HelpDesk is a full-stack ticket management application for customers and support teams. It provides authenticated ticket creation, role-scoped listing and editing, assignment, validation, optimistic concurrency and consistent API error handling.

| Layer | Technology |
| --- | --- |
| API | ASP.NET Core (.NET 10), C#, ASP.NET Core Identity, JWT Bearer authentication, FluentValidation |
| Persistence | Entity Framework Core 10, SQL Server 2022 Developer in Docker, EF Core migrations |
| UI | Angular 21, TypeScript, standalone components, signals, Reactive Forms, RxJS |
| API reference | OpenAPI and Scalar (Development only) |
| Testing | xUnit, Moq, SQLite in-memory, SQL Server integration tests; Vitest, Angular TestBed, HTTP testing and jsdom |

## 2. Architecture & folder layout

```text
helpdesk-app/
├── .env.example
├── docker-compose.yml
├── README.md
├── backend/
│   ├── HelpDesk.slnx
│   ├── HelpDesk.Api/
│   │   ├── Controllers/        # HTTP endpoints and response mapping
│   │   ├── Services/           # Business rules and data access orchestration
│   │   ├── Data/               # EF Core context, entities, migrations and seeding
│   │   ├── DTOs/               # API request and response contracts
│   │   ├── Validators/         # Request validation
│   │   └── Middleware/         # Validation filter and exception handling
│   └── HelpDesk.Tests/         # Backend unit and integration tests
└── frontend/
    ├── package.json
    ├── package-lock.json
    └── src/
        ├── app/
        │   ├── core/           # Auth, guards, interceptors, shared services and utilities
        │   └── features/       # Auth, dashboard and tickets
        └── environments/       # Development and production API configuration
```

Backend dependencies flow from controllers to services to persistence; services do not depend on controllers. Frontend features consume core infrastructure and reusable utilities (and `shared/` components when introduced), while core must not depend on feature-specific implementation.

## 3. Prerequisites

Use PowerShell on Windows for the commands below. Install the following before setting up the project:

| Tool | Requirement / tested version |
| --- | --- |
| .NET SDK | 10.0 (tested: 10.0.404; runtime 10.0.15) |
| Node.js | Supported Node 22.x, at least 22.12.0 (tested: 22.13.1) |
| npm | 11.21.3 (project package-manager version) |
| Angular CLI | 21.2.31 via the local project dependencies |
| Docker Desktop | Running Linux containers, with Docker Compose v2 |
| EF Core CLI | `dotnet-ef` 10.0.15, matching the project's EF Core packages |

Prefer supported, security-patched SDK and Node releases in the compatible version lines. A global Angular CLI is not required; commands use the local CLI after dependency installation.

Check your tools:

```powershell
dotnet --version
node --version
npm --version
docker compose version
dotnet ef --version
```

If `dotnet-ef` is missing, install it once:

```powershell
dotnet tool install --global dotnet-ef --version 10.0.15
```

## 4. Local setup

### 4.1 Clone and start the database

```powershell
git clone https://github.com/Singh-Nirbhay/helpdesk-app.git
cd helpdesk-app
Copy-Item .env.example .env
```

Open `.env` locally and replace the `MSSQL_SA_PASSWORD` placeholder with a unique, strong SQL Server password. Do not commit the file. Start Docker Desktop and run:

```powershell
docker compose up -d
docker compose ps
docker compose logs --tail=30 sqlserver
```

Wait for SQL Server to report that it is ready for client connections. The local SQL Server endpoint is `localhost,1433`, the container is `helpdesk-sql`, and the persistent named volume is `helpdesk_sql_data` (Compose may prefix the volume name with the project name).

The Compose instance and port are intended for local development. Do not expose them to untrusted networks. If reusing an existing SQL Server volume, changing `.env` alone does not reset the existing SA password. Use the password already configured for that instance.

### 4.2 Configure backend User Secrets

Run from the repository root:

```powershell
cd backend\HelpDesk.Api
dotnet restore
```

The project already has a `UserSecretsId`. Configure these three values on a new development machine:

| User Secret | Purpose |
| --- | --- |
| `ConnectionStrings:DefaultConnection` | SQL Server connection string |
| `Jwt:SigningKey` | Unique, randomly generated signing key (at least 32 characters) |
| `Seed:DefaultPassword` | Password used to create the four development accounts |

Use the SQL Server password configured above. Choose a separate seed password of at least 12 characters containing uppercase, lowercase, a digit and a non-alphanumeric character.

```powershell
$sqlPassword = Read-Host 'SQL Server SA password' -AsSecureString
$seedPassword = Read-Host 'Development account password' -AsSecureString
$sqlCredential = [PSCredential]::new('sa', $sqlPassword)
$seedCredential = [PSCredential]::new('seed', $seedPassword)
$connection = [System.Data.Common.DbConnectionStringBuilder]::new()
$connection['Server'] = 'localhost,1433'
$connection['Database'] = 'HelpDeskDb'
$connection['User Id'] = 'sa'
$connection['Password'] = $sqlCredential.GetNetworkCredential().Password
$connection['Encrypt'] = $true
$connection['TrustServerCertificate'] = $true

@{
    'ConnectionStrings:DefaultConnection' = $connection.ConnectionString
    'Jwt:SigningKey' = ([Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N'))
    'Seed:DefaultPassword' = $seedCredential.GetNetworkCredential().Password
} | ConvertTo-Json -Compress | dotnet user-secrets set

Remove-Variable sqlPassword, seedPassword, sqlCredential, seedCredential, connection
```

`HelpDeskDb` is the suggested database name for a new setup. Use your existing intended development database name if you already have one. The script sets all three User Secrets through standard input without embedding literal passwords in commands. If a project with the same `UserSecretsId` is already configured on this machine, reuse or deliberately isolate its configuration rather than overwriting its secrets just because you made a new clone.

The non-secret defaults in `appsettings.json` are `Jwt:Issuer = HelpDesk.Api`, `Jwt:Audience = HelpDesk.Client` and `Jwt:ExpirationMinutes = 60`. No duplicate User Secrets are necessary for these defaults.

User Secrets are for local development, not a production secret vault. `TrustServerCertificate=True` is a local SQL Server convenience, not a production TLS configuration.

### 4.3 Apply database migrations and trust HTTPS

Still in `backend/HelpDesk.Api`, run:

```powershell
dotnet ef database update -- --environment Development
dotnet dev-certs https --trust
```

Approve the certificate trust prompt if shown. Migrations create the database schema and lookup data. The API seeds development accounts when started in the Development environment.

## 5. Run the application

Keep SQL Server running. Open two terminals from the repository root.

**Terminal 1 — Backend**

```powershell
cd backend\HelpDesk.Api
dotnet run --launch-profile https
```

| Resource | URL |
| --- | --- |
| API HTTPS | https://localhost:7092 |
| API HTTP | http://localhost:5211 |
| Health endpoint | https://localhost:7092/api/health |
| Scalar API reference | https://localhost:7092/scalar/v1 |
| OpenAPI document | https://localhost:7092/openapi/v1.json |

Use the `https` launch profile explicitly so that the backend matches the Angular development API URL. Scalar and OpenAPI are exposed only in Development.

**Terminal 2 — Frontend**

```powershell
cd frontend
npm ci
npx ng serve
```

Open http://localhost:4200. `npm ci` is preferred to `npm install` for fresh clones because it installs the committed lockfile. Use `npm install` when deliberately changing dependencies.

The development frontend calls `https://localhost:7092/api`; the API permits the local Angular origin `http://localhost:4200`. The production build uses `/api`, which assumes a deployment that routes same-origin API requests to the backend. No production hosting configuration is implied by this local setup.

## 6. Seeded development accounts

| Email | Role |
| --- | --- |
| `customer@helpdesk.local` | Customer |
| `agent@helpdesk.local` | Agent |
| `manager@helpdesk.local` | Manager |
| `admin@helpdesk.local` | Admin |

All four accounts use the `Seed:DefaultPassword` value when first created. Seeding is Development-only and does not reset the passwords of existing users. Never use these demo accounts or a shared seed password in production.

## 7. Core capabilities & security rules

### Ticket access and field-level permissions

| Role | View | Create | Content (title, description) | Classification (category, priority) | Workflow (status, assignment) |
| --- | --- | --- | --- | --- | --- |
| Customer | Own tickets | Yes | Own `New` only | Own `New` only | No |
| Agent | All tickets | No | No | Yes | Yes |
| Manager | All tickets | No | No | Yes | Yes |
| Admin | All tickets | Yes | Yes | Yes | Yes |

All edits remain subject to input validation and business rules. Creation sets server-owned fields, including creator, initial status and ticket number. Frontend permissions improve UX; backend checks are the authority.

- **Authentication:** ASP.NET Core Identity and signed JWTs with issuer, audience, lifetime and signature validation. The frontend uses sessionStorage, restores valid sessions, expires invalid sessions and guards against stale authentication responses. Browser-accessible storage carries an XSS exposure trade-off; no tokens are automatically attached to login/registration or unrelated URLs.
- **Authorization / BOLA protection:** Ticket queries are scoped to the caller. Unauthorized access to another customer's ticket ID returns `404`, rather than exposing its existence. Restricted operations are rejected server-side.
- **Concurrency:** EF Core uses SQL Server `RowVersion`; PATCH requests carry the loaded Base64 version. Stale updates return `409 Conflict` instead of overwriting a newer edit. The frontend supports reloading after a conflict.
- **Error contract:** RFC 7807-style `ProblemDetails` responses carry a `traceId`; validation errors are field-specific, and unexpected server details are masked. Network/5xx failures are handled globally, while validation and conflict errors are handled in their feature context.

### Known dependency security status (December 2, 2026)

The latest recorded NuGet audit reported no vulnerable packages. The frontend audit excluding dev dependencies reported zero findings. The `cross-spawn` critical advisory was resolved by updating to 7.1.2; `tar` was updated to 7.5.24 but remains affected. The full npm audit still reported **1 high and 10 moderate findings**, associated with Angular CLI tooling (`tar`, `glob`, `minimatch` and dependent packages). Compatible fixes were not established in the investigated dependency ranges; a forced Angular CLI downgrade or unsupported major overrides were not applied. This is a residual local-development risk requiring explicit acceptance before the foundation release, not production security approval. Re-audit before release and revisit when compatible upstream fixes are available.

## 8. Running tests & verification

Last recorded successful test results: **106 backend tests** (Milestone 6A) and **338 frontend tests across 25 spec files** (after dependency remediation). These are test counts, not code-coverage percentages.

### Backend — complete suite with an isolated SQL Server database

Use a dedicated PowerShell terminal. Keep Docker SQL Server running, but do not launch the development API from this terminal. From the repository root:

```powershell
cd backend

$dbName = 'HelpDeskTests_' + [Guid]::NewGuid().ToString('N')
$env:HELPDESK_TEST_DATABASE = $dbName

$securePassword = Read-Host 'SQL Server SA password' -AsSecureString
$credential = [PSCredential]::new('sa', $securePassword)
$connection = [System.Data.Common.DbConnectionStringBuilder]::new()
$connection['Server'] = 'localhost,1433'
$connection['Database'] = $dbName
$connection['User Id'] = 'sa'
$connection['Password'] = $credential.GetNetworkCredential().Password
$connection['Encrypt'] = $true
$connection['TrustServerCertificate'] = $true
$env:ConnectionStrings__DefaultConnection = $connection.ConnectionString
$env:Jwt__SigningKey = [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')
$env:Jwt__Issuer = 'HelpDesk.Api'
$env:Jwt__Audience = 'HelpDesk.Client'
Remove-Variable securePassword, credential, connection

Write-Host "Integration test database: $dbName"
try {
    dotnet test
    if ($LASTEXITCODE -ne 0) { throw 'Backend tests failed.' }
} finally {
    Remove-Item Env:HELPDESK_TEST_DATABASE -ErrorAction SilentlyContinue
    Remove-Item Env:ConnectionStrings__DefaultConnection -ErrorAction SilentlyContinue
    Remove-Item Env:Jwt__SigningKey -ErrorAction SilentlyContinue
    Remove-Item Env:Jwt__Issuer -ErrorAction SilentlyContinue
    Remove-Item Env:Jwt__Audience -ErrorAction SilentlyContinue
}
```

The fixture uses the Testing environment, validates the exact local server and `HelpDeskTests_` + 32 lowercase hexadecimal characters, rejects existing test databases, applies migrations and seeds synthetic test users. Generate a fresh name for every full run. SQLite in-memory tests cover service logic and simulated concurrency; SQL Server integration tests verify actual SQL Server behaviour.

Close the dedicated terminal when finished. The fixture retains its test database for inspection. To reclaim space, connect to `master` on the local SQL Server instance and review:

```sql
SELECT name, create_date, state_desc
FROM sys.databases
WHERE LEFT(name, 14) COLLATE Latin1_General_100_BIN2 = N'HelpDeskTests_'
  AND DATALENGTH(name) = 92
  AND SUBSTRING(name, 15, 32) COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9a-f]%'
ORDER BY create_date DESC;
```

Delete only a database you recognize as belonging to a completed, disposable test run, with all its test connections closed. Verify its exact name before deleting it through your SQL client. Never delete the development database or run `docker compose down -v` to clean up tests. `docker compose stop` stops the service without removing its persistent data.

### Frontend — isolated HTTP and component tests

From the repository root, after `npm ci`:

```powershell
cd frontend
npx ng test --watch=false
npx tsc --noEmit -p tsconfig.spec.json
npx ng build --configuration production
```

Frontend tests use mocked HTTP responses; the running API and SQL Server are not required for this suite.

### Release checks

From `backend/`, run `dotnet build --no-incremental`, `dotnet list package --vulnerable --include-transitive`, and the isolated backend test procedure above. From `frontend/`, run `npm audit`, `npm audit --omit=dev`, and the frontend test/build commands above. Review any audit findings and build warnings before release; do not use `npm audit fix --force` blindly.
