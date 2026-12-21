# Frontend Dependency Security Record

## SEC-001 — Angular Development Tooling Vulnerabilities

| Property | Value |
|---|---|
| Recorded | 2026-12-12 |
| Status | Open — Compatible remediation unverified |
| Priority | High |
| Classification | Production release blocker |
| Verified baseline | `f6667d4` |
| Local development risk approval | Approved — Controlled local development only |
| Remediation status | Unresolved |

## 1. Context

The frontend dependency audit identified vulnerabilities in transitive development tooling dependencies associated with Angular CLI and Angular Build.

The affected dependency graph could not be safely remediated within the verified Angular 21 baseline. Candidate Angular 22 upgrades either introduced dependency-resolution conflicts or retained unresolved security findings.

The application remains on its verified Angular 21 baseline. No forced dependency installation, unsupported override or framework migration has been accepted.

## 2. Verified Environment

| Component | Version |
|---|---|
| Angular Framework | 21.2.26 |
| Angular CLI | 21.2.33 |
| Angular Build | 21.2.33 |
| Node.js | 22.24.0 |
| npm | 11.21.3 |
| TypeScript | 5.9.3 |
| Vitest | 4.1.12 |

## 3. Security Audit Evidence

The last complete valid audit of the retained dependency graph, recorded on 2026-12-12, reported:

- 15 affected package entries: 14 moderate and 1 high severity.
- 29 individual advisory records across four underlying libraries.
- All 15 affected package entries were development dependencies.
- The production-only dependency audit reported zero vulnerabilities at the time of verification.

| Affected library | Version | Advisory records |
|---|---|---:|
| tar | 7.5.24 | 22 |
| css-what | 7.0.0 | 3 |
| glob | 13.0.7 | 2 |
| minimatch | 10.2.6 | 2 |

The principal dependency chains originate from:

- `@angular/cli@21.2.33` through `pacote@21.5.1` and its transitive dependencies.
- `@angular/build@21.2.33` through `beasties@0.4.1` and its CSS-processing dependencies.

The identified risks include archive extraction, path containment and Windows-related archive handling.

A clean production-only dependency audit does not establish the absence of build-time, supply-chain or runtime security risks.

No evidence of exploitation has been identified.

These results represent a historical audit snapshot, not a continuously verified security assessment.

## 4. Remediation Investigation

| Candidate | Observed outcome | Decision |
|---|---|---|
| Angular 21 compatible dependency updates | Updated 80 lockfile entries without reducing the reported audit findings | Rejected |
| Angular 22.3.1 | Strict dependency resolution failed because of incompatible optional OXC WASI and EMNAPI peer requirements | Rejected |
| Angular 22.2.0 | Dependency resolution succeeded, but six affected package entries remained: one low and five high severity | Rejected |
| Angular 22.2.5 | Strict dependency resolution failed because of incompatible optional WASM runtime peer requirements | Rejected |

The audit performed after the failed Angular 22.3.1 resolution reflected the previous Angular 21 lockfile and is not valid evidence of the Angular 22 candidate's security posture.

No Angular 22 candidate was installed into the application's retained dependency baseline.

Node.js was upgraded from 22.13.1 to 22.24.0. Functional regression verification subsequently passed.

## 5. Prohibited Workarounds

The following approaches are not approved:

- Forced remediation using `npm audit fix --force`.
- Bypassing peer-dependency validation using `--legacy-peer-deps`.
- Unsupported cross-major dependency overrides.
- Repeated dependency experiments without relevant new upstream evidence.
- Disabling or weakening tests to accommodate incompatible dependencies.
- Concealing unresolved findings from release documentation.

## 6. Temporary Development Controls

Controlled local development may continue only following explicit project-owner risk acceptance and subject to these controls:

- Retain the verified Angular 21 dependency baseline.
- Preserve and review changes to `package-lock.json`.
- Use reproducible dependency installation through `npm ci` when installation is required.
- Restrict development servers to loopback interfaces.
- Use trusted source code, packages and archive inputs.
- Do not expose production credentials or secrets to development tooling.
- Review dependency changes before integration.
- Do not approve arbitrary package lifecycle scripts.
- Do not deploy production releases while SEC-001 remains an unresolved release blocker.

These controls reduce exposure but do not remediate the underlying vulnerabilities.

## 7. Review Policy and Re-Evaluation

Review this risk weekly and before any production release.

Reopen the remediation investigation when relevant upstream evidence becomes available, including:

- Angular CLI or Angular Build releases with updated affected dependency chains.
- Resolution of the documented Angular 22 peer-dependency conflicts.
- New or materially changed security advisories.
- Vulnerabilities reported in the production dependency graph.

Candidate remediation must be evaluated outside the working application before adoption.

Review exact published dependency manifests, compatibility requirements and official security advisories before attempting another upgrade.

## 8. Remediation and Production Release Gate

SEC-001 must remain open until a compatible remediation is verified.

Closure requires:

- Successful strict dependency resolution without unsupported overrides.
- Successful reproducible installation.
- Verification of the complete dependency audit and production-only audit.
- Confirmation that the SEC-001 findings have been remediated.
- Successful Angular CLI smoke verification.
- Successful TypeScript compilation.
- Successful full frontend regression suite.
- Successful production build.
- Review and approval of the resulting dependency changes.

Any unresolved release-blocking finding must be escalated to the project owner or mentor for formal review.

A successful production build or zero production-only audit findings must not independently be interpreted as production security clearance.

## 9. Functional Verification

The retained baseline was functionally verified on 2026-12-12:

| Verification | Result |
|---|---|
| Frontend test files | 25/25 passed |
| Frontend tests | 361/361 passed |
| Production build | Passed |

Functional verification confirms that the retained environment supported the tested application behavior. It does not establish remediation of SEC-001.

## 10. Risk Acceptance Record

- Project owner: Nirbhay Singh
- Decision date: 2026-12-12
- Decision: Proceed with controlled local development.
- Controlled local development approval: Granted
- Production release approval: Not granted
- Security risk closure: Pending verified remediation

### Decision Rationale

Previous remediation attempts did not establish a secure,
compatible and functionally verified dependency graph.

To preserve application stability and maintain development
progress, the project owner has approved temporary controlled
local development on the verified Angular 21 baseline.

This approval is conditional upon compliance with the
development controls, review policy and release gate
documented in this record.

The approval must be reassessed if the dependency baseline
changes, the documented controls cannot be maintained,
or materially new security evidence becomes available.

This decision does not waive the requirement to remediate
the identified vulnerabilities before production release.

SEC-001 remains open, high priority, unresolved and a
production release blocker.


## 11. Weekly review — 2026-12-21

### Audit results

| Audit | Findings |
|---|---|
| NuGet — direct and transitive | 0 |
| npm — production dependencies | 0 |
| npm — complete dependency graph | 16 |
| Severity distribution | 15 moderate, 1 high |

The complete npm audit contains 30 underlying advisory
records across five libraries.

| Library | Installed version | Advisory records |
|---|---|---:|
| tar | 7.5.24 | 22 |
| css-what | 7.0.0 | 3 |
| glob | 13.0.7 | 2 |
| minimatch | 10.2.6 | 2 |
| semver | 7.7.4 | 1 |

### Change since the previous review

One additional moderate package finding was identified.

The new advisory is CVE-2026-137201
(GHSA-rfgr-cjwv-66j6), published on 2026-12-15.

It affects version-range parsing in semver and may cause
denial of service through excessive CPU consumption.

Reference:
https://github.com/advisories/GHSA-rfgr-cjwv-66j6

The installed semver version is 7.7.4.
The patched version in the 7.x line is 7.8.6.

Angular CLI and Angular Build 21.2.33 both pin semver 7.7.4.
The affected package is development-only in the committed
lockfile.

### Baseline assessment

The package manifest and lockfile remain unchanged.
All affected package entries are development dependencies
in the retained lockfile.

No dependency installation, override or framework upgrade
was performed during this review.

Angular CLI 21.2.34 is a candidate for isolated evaluation.
Its compatibility and remediation effectiveness have not
yet been verified.

### Decision and follow-up

- Project owner: Nirbhay Singh
- Controlled local-development risk acceptance: Reaffirmed.
- Development milestone integration: Permitted.
- Production release approval: Not granted.
- SEC-001 remediation status: Open and unresolved.
- Follow-up: Evaluate compatible tooling updates separately
  from the P1 integration.
- Next weekly review: 2026-12-28, or earlier if relevant
  upstream evidence becomes available.

The existing development controls remain mandatory.
A successful production build or milestone merge does not
establish production security clearance.
~~~~