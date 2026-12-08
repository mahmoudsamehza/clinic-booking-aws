# Architecture

See the diagram in the README.

## Request flow (booking)
1. Browser sends `POST /appointments` over HTTPS to the Lambda Function URL
2. The app Lambda checks the session cookie (Cognito JWT), loads the profile, checks the `appointments.book` permission
3. Zod validates the form; the server re-checks the slot against the doctor's hours
4. One DynamoDB transaction writes: slot lock (only if absent), appointment, patient copy, care relationship
5. On success: BookingsCreated metric, audit entry, in-app notifications for patient and doctor, SNS publish (email only to opted-in, confirmed subscribers via filter policy)
6. If another booking took the slot first, the transaction fails and the patient sees "slot just booked"

## Background job
EventBridge Scheduler triggers the reminder Lambda every 15 minutes. It queries each doctor's next-24-hour appointments through GSI1 and sends one reminder per appointment (a conditional update makes it idempotent).

## Scalability
- Lambda scales per request automatically (up to the account concurrency quota)
- DynamoDB is provisioned at 15 RCU / 15 WCU to stay free; beyond that requests are throttled and retried by the SDK, and an alarm fires. In a paid setup you would switch on auto scaling or on-demand
- No servers, no idle cost, no single instance to fail; AWS runs Lambda and DynamoDB across multiple availability zones in the region

## Monitoring
- Logs: structured JSON lines in CloudWatch Logs (7-day retention)
- Metrics: Lambda built-ins + 5 custom metrics via Embedded Metric Format (BookingsCreated, LoginFailures, Forbidden403, NotificationsSent, ServerErrors)
- Dashboard: requests/errors/throttles, latency (avg/p95/max), concurrency, business + security events, DynamoDB capacity, reminder job, alarm status
- 8 alarms to an SNS email topic

## CI/CD and IaC
- All infrastructure in `template.yaml` (AWS SAM, CloudFormation)
- GitHub Actions: typecheck, tests against DynamoDB Local, build, npm audit, gitleaks, cfn-lint, then deploy on `main` with OIDC and a `/health` smoke test
