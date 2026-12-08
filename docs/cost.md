# Cost analysis

Goal: **$0**. Every service below is either always free (no 12-month limit) within the stated allowance, or flagged.

Account plans (accounts created on or after 15 July 2025): the **Free plan** cannot be charged at all (paid usage only uses the $100-$200 credits and the plan ends after 6 months or when credits run out); the **Paid plan** bills anything above free allowances. Always-free allowances apply on both. Credits are not counted as "free" below.

## Monthly estimate at demo scale

Assumed usage (generous for a class demo): 30 users, ~20,000 requests including a k6 run, ~300 bookings.

- **Lambda** (app + reminders): free 1M requests and 400,000 GB-seconds per month. Expected about 23,000 requests (20k app + 2,880 scheduler runs) and under 3,000 GB-s at 512 MB. Cost $0.
- **Lambda Function URL**: no charge beyond Lambda itself. $0.
- **DynamoDB**: free 25 GB storage and 25 provisioned RCU + 25 WCU (Standard table class, provisioned mode). Provisioned 15 RCU / 15 WCU (table 10/10, GSI 5/5). Storage well under 1 GB. TTL deletes are free. $0. On-demand mode would NOT be covered, so the template uses provisioned.
- **Cognito** (Lite tier): free 10,000 monthly active users. Expected about 30. $0.
- **SNS**: free 1M publishes and 1,000 email deliveries per month. Expected well under 1,000 emails (opt-in only). $0.
- **EventBridge Scheduler**: free 14M invocations per month. Expected 2,880. $0.
- **CloudWatch**: free 10 custom metrics, 10 alarms, 3 dashboards, 5 GB log ingestion and storage. Uses 5 custom metrics (EMF), 8 alarms, 1 dashboard, logs kept 7 days (well under 1 GB). $0.
- **IAM, CloudFormation (AWS resource types), OIDC provider**: no charge. $0.
- **GitHub Actions**: public repo unlimited minutes; private repo 2,000 minutes/month free. A full pipeline run is a few minutes. $0.

**Flagged, cannot be guaranteed $0: S3 for deployment artifacts.** SAM uploads the Lambda zip files (~0.6 MB) and template to S3 on each deploy. S3 is not an always-free service for new accounts. On the Free plan this uses credits (fractions of a cent) and cannot bill you. On a Paid plan it is about $0.00002/month for 1 MB plus a few cents per thousand PUT requests at most. The GitHub artifacts bucket expires objects after 1 day to keep storage near zero.

## What would create a bill (and is deliberately not used)

API Gateway (12-month only), EC2 / ALB / NAT Gateway, RDS / Aurora, SES (not always free), SMS (Paid plan only), KMS customer-managed keys ($1/key/month), WAF, Route 53 domain or hosted zone, X-Ray beyond free traces, DynamoDB on-demand, CloudWatch over 10 alarms or metrics.

## Guardrails

- Zero-spend budget alert (docs/deployment.md step 0)
- DynamoDB capacity is fixed at 15/15, so heavy load throttles instead of costing money (alarmed)
- Optional Lambda reserved concurrency cap
- Log retention 7 days
- `sam delete` teardown after grading

## Cost if this were a real clinic (simulation only)

At 5,000 patients and ~200,000 requests/month the same design still fits mostly in free allowances; the first likely costs would be DynamoDB capacity above 25 RCU/WCU (very roughly $0.50-0.60 per extra WCU-month and $0.10 per extra RCU-month; confirm on the DynamoDB pricing page for eu-central-1) and SNS email above 1,000/month. A production setup would also add a custom domain, WAF and backups (PITR), which cost money.
