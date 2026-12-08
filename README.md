# Clinic Booking System on AWS (zero-cost serverless)

SET 472 Cloud Computing team project. Patients book doctor appointments, doctors manage their schedule and write records, admins manage accounts and monitoring. Synthetic data only.

Live URL: https://dy7zp4yi2gncgs65hw2cg2ttsa0vffze.lambda-url.eu-north-1.on.aws/ (Lambda Function URL, HTTPS, region eu-north-1)

## Architecture

```mermaid
flowchart LR
  U[Browser] -- HTTPS --> URL[Lambda Function URL]
  URL --> APP[App Lambda<br/>Node.js 22 + Hono]
  APP -- tokens --> COG[Cognito user pool<br/>Lite tier, groups: patient/doctor/admin]
  APP -- read/write --> DDB[(DynamoDB<br/>single table, provisioned 15 RCU/WCU)]
  APP -- publish --> SNS[SNS topic<br/>opt-in email]
  SCH[EventBridge Scheduler<br/>every 15 min] --> REM[Reminder Lambda]
  REM --> DDB
  REM --> SNS
  APP -. logs + EMF metrics .-> CW[CloudWatch<br/>dashboard + 8 alarms]
  REM -.-> CW
  CW -- alarm --> AL[SNS alert email]
  GH[GitHub Actions<br/>OIDC, no keys] -- sam deploy --> CFN[CloudFormation]
```

- **Service model:** FaaS / serverless (Lambda), managed NoSQL database (DynamoDB), identity as a service (Cognito). Mostly PaaS-style managed services; no servers to patch.
- **Deployment model:** public cloud, single region `eu-north-1` (Stockholm).
- **Why no API Gateway / RDS / EC2 / NAT / ALB:** none are always-free. Function URLs give HTTPS at no extra cost.

More detail: [docs/architecture.md](docs/architecture.md)

## Features

- Patient self-registration with recorded consent (English + Arabic), login, booking with live free-slot list, cancel, view own records, download own data (JSON), request deletion
- Doctor: weekly availability, schedule (confirm / complete / cancel), patient list, read and add records only for own patients
- Admin: create doctor/admin accounts, change roles, disable or permanently delete users, handle privacy (deletion) requests, audit log, monitoring test page. Admins cannot read medical records
- Double-booking is impossible: a DynamoDB transaction writes a slot lock with `attribute_not_exists`, so only one of two simultaneous bookings succeeds
- In-app notifications for every event; optional email through SNS; reminders 24 h before

## Security summary

- Cognito authentication; ID token kept in an `HttpOnly; Secure; SameSite=Strict` cookie and verified on every request (`aws-jwt-verify`)
- RBAC through Cognito groups + a permission matrix in code (`src/auth/rbac.ts`); disabled users and role changes take effect immediately
- HTTPS only (Function URL), HSTS, strict Content-Security-Policy, X-Frame-Options DENY, CSRF origin check
- Zod validation on every form, output escaping by JSX, 64 KB body limit
- Encryption at rest (DynamoDB default AWS-owned key), least-privilege IAM per function, no secrets in code, keyless CI (OIDC), gitleaks in CI
- Audit log with automatic expiry (DynamoDB TTL)

Full design: [docs/security.md](docs/security.md)

## Run locally (no AWS needed)

```bash
npm ci
npm run dev        # http://localhost:3000, prints demo logins
npm test           # 33 tests: auth, RBAC, CSRF, XSS, double booking, reminders, privacy requests, account erasure
npm run typecheck
```

Local mode uses an in-memory DynamoDB emulator (dynalite) and a local auth provider. The local provider refuses to start inside Lambda.

## Deploy to AWS

See [docs/deployment.md](docs/deployment.md). Short version from AWS CloudShell:

```bash
git clone <repo> && cd clinic-booking-aws
npm ci && npm run build
sam deploy --guided   # stack clinic-booking, region eu-north-1, AlertEmail=you@example.com
```

## Cost

Expected **$0/month** at demo scale on always-free allowances. One exception: deployment artifacts sit in S3 for a few MB (on the AWS Free plan this can only use credits, never charge you). Details: [docs/cost.md](docs/cost.md)

## Repo map

- `src/` app code (`app.tsx` routes, `db/repo.ts` data layer, `auth/` Cognito + RBAC, `reminder.ts` scheduled job)
- `template.yaml` all AWS resources (SAM / CloudFormation)
- `infra/github-oidc.yaml` one-time keyless CI/CD setup
- `.github/workflows/ci.yml` test, scan, lint, deploy
- `loadtest/k6-clinic.js` load test
- `tests/` automated tests
- `docs/` architecture, security, cost, deployment, data model, screenshot checklist

## Team

- Mahmoud Sameh (122300010): architecture, AWS deployment, infrastructure as code (SAM)
- Hussein Mohamed (192200112): booking logic and DynamoDB data model
- Omar Eslam (192200032): security (Cognito auth, RBAC, privacy / PDPL)
- Abdelrahman Ezzat (192200175): monitoring, alarms and k6 load test
- Hamed Mohamed (191900056): CI/CD pipeline, testing, report and demo

Each member explains their part in the demo.
