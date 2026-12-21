# Getting started

[Back to README](../README.md)

## Prerequisites

Use PowerShell on Windows for the commands below. Install the following before setting up the project:

| Tool | Requirement / tested version |
| --- | --- |
| .NET SDK | 10.0 (tested: 10.0.404; runtime 10.0.15) |
| Node.js | Supported Node 22.x, at least 22.12.0 (retained baseline tested: 22.24.0 on December 12) |
| npm | 11.21.3 (project package-manager version) |
| Angular CLI | Angular 21 via the committed lockfile (retained baseline: 21.2.33 on December 12) |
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

## Local setup

### Clone and start the database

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

### Configure backend User Secrets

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

### Apply database migrations and trust HTTPS

For an existing foundation database, create and verify a SQL Server backup before applying the workflow/history migration. It converts legacy Pending and Resolved tickets to InProgress and cannot be reversed automatically. Restore a verified backup if recovery is needed; do not delete the development volume to perform the upgrade.

Still in `backend/HelpDesk.Api`, run:

```powershell
dotnet ef database update -- --environment Development
dotnet dev-certs https --trust
```

Approve the certificate trust prompt if shown. Migrations create the database schema and lookup data. The API seeds development accounts when started in the Development environment.

## Run the application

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

## Seeded development accounts

| Email | Role |
| --- | --- |
| `customer@helpdesk.local` | Customer |
| `agent@helpdesk.local` | Agent |
| `manager@helpdesk.local` | Manager |
| `admin@helpdesk.local` | Admin |

All four accounts use the `Seed:DefaultPassword` value when first created. Seeding is Development-only and does not reset the passwords of existing users. Never use these demo accounts or a shared seed password in production.

