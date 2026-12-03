# Testing and release checks

[Back to README](../README.md)

```mermaid
flowchart TB
    T[Automated verification]
    T --> B[Backend]
    T --> F[Frontend]
    B --> U[xUnit / Moq / SQLite]
    B --> I[SQL Server integration]
    F --> C[Vitest / Angular TestBed / mocked HTTP]
```

## Verification snapshot and commands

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
