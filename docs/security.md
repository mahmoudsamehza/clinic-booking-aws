# Security design

Mapped to the evaluation form's security criterion. Each item says where it lives in the code.

## Authentication
- Amazon Cognito user pool (Lite tier). Password policy: 10+ characters with upper, lower, number, symbol (`template.yaml`)
- Login through `InitiateAuth` (USER_PASSWORD_AUTH) from the backend; the browser never sees AWS credentials
- The Cognito ID token is stored in a cookie with `HttpOnly`, `Secure`, `SameSite=Strict`, 1 hour lifetime (`src/middleware/security.ts`)
- Every request verifies the token signature, issuer, audience and expiry with `aws-jwt-verify` (`src/auth/provider.ts`)
- Cognito locks an account temporarily after repeated failed logins; failures are counted (LoginFailures metric + alarm) and audited
- `PreventUserExistenceErrors` stops attackers learning which emails are registered

## Authorization (RBAC)
- Roles are Cognito groups: `patient`, `doctor`, `admin`. Self-registration always gives `patient`; only admins create staff
- Permission matrix in `src/auth/rbac.ts`; routes check permissions, not just "logged in"
- Ownership checks: patients only see/cancel their own appointments; doctors only their own schedule; doctors read records only with a care relationship (patient booked them)
- Admins cannot read medical records (data minimisation)
- The profile is re-read each request: disabling a user or changing their role takes effect immediately, not after token expiry
- Every denial returns 403, is audited, and is counted (Forbidden403 metric + alarm)

## Transport and browser security
- HTTPS only: Lambda Function URLs do not serve plain HTTP
- HSTS, Content-Security-Policy (`default-src 'self'`, no inline scripts, `frame-ancestors 'none'`), X-Frame-Options DENY, Referrer-Policy no-referrer, Permissions-Policy
- CSRF: cross-origin form posts are rejected (Origin check) and cookies are SameSite=Strict
- Pages are `Cache-Control: no-store`

## Input validation and output encoding
- Every form and URL parameter validated with Zod (types, lengths, formats, UUIDs, allowed enum values)
- Booking times are re-validated on the server against the doctor's hours, slot grid, past/future limits
- JSX escapes all output (XSS test in `tests/auth.test.ts`); request body limit 64 KB

## Data protection
- Encryption at rest: DynamoDB server-side encryption (on by default, AWS owned key, no cost). Cognito encrypts user data at rest
- Encryption in transit: HTTPS to users; AWS SDK calls use TLS
- Retention: notifications 90 days, audit 1 year, via DynamoDB TTL; logs 7 days
- Synthetic data only, warning banner on every page

## Secrets and IAM
- No secrets in the repo. Config comes from CloudFormation outputs as environment variables; the Cognito app client has no secret
- Each Lambda has its own role with only the actions it uses on the specific table, index, user pool and topic (`template.yaml`)
- CI/CD uses GitHub OIDC: short-lived credentials, role only assumable from this repo's `main` branch; it can only drive CloudFormation and pass one execution role (`infra/github-oidc.yaml`)
- gitleaks secret scanning and `npm audit` run on every push

## Monitoring for security
- Audit log of logins, failed logins, bookings, record views/writes, role changes, denials (`/admin/audit`)
- Alarms: access-denied spike, login-failure spike, server errors, throttling

## Egypt PDPL (Law 151 of 2020) considerations
Design choices that follow the law's main ideas (consent, purpose limitation, minimisation, security, data subject rights). This is not a legal certification.
- Explicit consent for health data at registration, stored with version and timestamp, Arabic + English text
- Purpose stated in the privacy notice; only data needed for booking is collected
- Patients can export their data and request deletion; admins see deletion requests under Privacy requests and erase the account (Cognito login, profile, appointments, records, notifications), with an audit entry and the request marked completed
- Access limited by role and care relationship; access is logged
- Data is stored in Stockholm, Sweden (outside Egypt). The law restricts cross-border transfer; a real deployment would need the regulator's licence/permit or an in-country region. Stated openly in the privacy notice

## Known limits (honest)
- No WAF or API Gateway rate limiting (not free). Mitigations: Cognito lockout, fixed DynamoDB capacity, optional reserved concurrency, alarms
- Self-registered accounts are confirmed without email verification to avoid needing paid/limited email sending; acceptable for synthetic demo users only
- Default AWS-owned encryption keys rather than customer-managed KMS keys ($1/month each)
