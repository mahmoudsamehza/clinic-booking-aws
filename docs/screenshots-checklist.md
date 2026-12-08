# Evidence / screenshots checklist

Take these after deploying. Do not edit or fake any of them.

## Deployment
- [ ] CloudFormation stack `clinic-booking` in CREATE_COMPLETE / UPDATE_COMPLETE, Outputs tab showing AppUrl
- [ ] App opened in the browser at the `...lambda-url.eu-central-1.on.aws` URL (padlock visible)
- [ ] Lambda console: the two functions (arm64, Node.js 22)
- [ ] DynamoDB table: capacity 10/10 + GSI 5/5 provisioned, TTL enabled, encryption "Owned by Amazon DynamoDB"
- [ ] Cognito user pool: Lite tier, groups patient/doctor/admin

## Features
- [ ] Register with consent checkbox
- [ ] Patient booking a slot, then dashboard showing it
- [ ] Same slot shown as taken for another patient
- [ ] Doctor confirming the appointment; patient notification
- [ ] Doctor adding a record; patient seeing it
- [ ] Admin users page (create doctor, disable user)
- [ ] Patient JSON data export

## Security
- [ ] 403 page when a patient opens `/admin/users`
- [ ] Browser dev tools: cookie flags HttpOnly / Secure / SameSite=Strict
- [ ] Response headers (CSP, HSTS, X-Frame-Options)
- [ ] IAM role of the app function showing only the specific actions/resources
- [ ] Audit log page with login, denial and booking events
- [ ] GitHub Actions run with gitleaks passing

## Scalability and monitoring
- [ ] k6 summary output (VUs, requests, p95, error rate)
- [ ] Dashboard during the k6 run (invocations, concurrency, latency)
- [ ] An alarm in ALARM state + the alert email received
- [ ] Alarm history showing OK -> ALARM -> OK

## CI/CD
- [ ] GitHub Actions run: test, security-and-template, deploy all green
- [ ] Deploy job summary with the app URL and smoke test

## Cost
- [ ] Billing: Free Tier usage page / Bills showing $0.00
- [ ] Zero-spend budget configured
