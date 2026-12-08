# Deployment guide

Everything runs from **AWS CloudShell** (free, in the AWS console, already has AWS CLI, SAM CLI, Node and git). No access keys on laptops.

Region: `eu-north-1` (Stockholm). AWS Free plan accounts are limited to one region, and this account's is Stockholm. Pick it in the console's top-right region menu before opening CloudShell.

## 0. Before you start (cost safety)

- Check the account plan: Billing and Cost Management, then Free Tier / account plan. On the **Free plan** you cannot be charged.
- Create a zero-spend budget: Billing, then Budgets, then "Create budget", then the "Zero spend budget" template, with your email.
- Do not join the account to AWS Organizations (that upgrades a Free plan account to Paid).

## 1. First deploy (manual, CloudShell)

```bash
git clone https://github.com/<owner>/<repo>.git clinic && cd clinic
npm ci
npm run build
sam deploy --guided
```

Answers for `--guided`:

- Stack name: `clinic-booking`
- Region: `eu-north-1`
- Parameter AlertEmail: the email that should get alarms
- Parameter ReservedConcurrency: `0` (leave unset unless Service Quotas shows account concurrency of at least 100)
- Confirm changes before deploy: `y`
- Allow SAM CLI IAM role creation: `y`
- "AppFunction Function Url has no authentication. Is this okay?": `y` (the site is public; login happens inside the app)
- Save arguments to samconfig.toml: `y`

When it finishes, the Outputs show `AppUrl`, `UserPoolId`, `UserPoolClientId`, `TableName`, `DashboardUrl`.

Then:

1. Open the alert email inbox and click **Confirm subscription** from AWS Notifications (otherwise alarms send nothing).
2. Seed the synthetic demo users:

```bash
export TABLE_NAME=<TableName output>
export USER_POOL_ID=<UserPoolId output>
export USER_POOL_CLIENT_ID=<UserPoolClientId output>
export AWS_REGION=eu-north-1
read -s -p "Demo password: " SEED_PASSWORD; export SEED_PASSWORD; echo
npm run seed
```

   Alternative without cloning the repo (e.g. private repo): copy `scripts/seed-cloudshell.py` into CloudShell and run `python3 seed-cloudshell.py`. It generates and prints a random demo password.

3. Open `AppUrl` and log in as `admin@clinic.example`, `dr.salma@clinic.example` or `patient1@clinic.example` with that password.

## 2. Automatic deploys from GitHub (optional, recommended for the CI/CD mark)

One time, in CloudShell:

```bash
aws cloudformation deploy \
  --stack-name clinic-github-oidc \
  --template-file infra/github-oidc.yaml \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides GitHubRepo=<owner>/<repo> AppStackName=clinic-booking
aws cloudformation describe-stacks --stack-name clinic-github-oidc --query "Stacks[0].Outputs" --output table
```

If the account already has the GitHub OIDC provider, add `CreateOidcProvider=false`.

Newer GitHub repos send a subject with IDs (`repo:owner@ownerId/repo@repoId:...`). For this repo add `GitHubRepoWithIds=mahmoudsamehza@203452145/clinic-booking-aws@1488163180`. If a deploy fails with "Not authorized to perform sts:AssumeRoleWithWebIdentity", CloudTrail (event AssumeRoleWithWebIdentity) shows the exact subject GitHub sent.

In GitHub: Settings, then Secrets and variables, then Actions, then **Variables** tab, add:

- `AWS_DEPLOY_ROLE_ARN` = DeployRoleArn output
- `AWS_CFN_ROLE_ARN` = CfnExecutionRoleArn output
- `AWS_ARTIFACTS_BUCKET` = ArtifactsBucketName output
- `ALERT_EMAIL` = alarm email
- optional `AWS_REGION` (default eu-north-1), `STACK_NAME` (default clinic-booking)

These are not secrets (no keys). Also create an environment named `production` (Settings, then Environments) so you can add a manual approval if you want.

From now on every push to `main` runs tests, secret scan, template lint, then `sam deploy`, then a `/health` smoke test.

If a deploy fails with AccessDenied, the error names the missing action; add it to `CloudFormationExecutionRole` in `infra/github-oidc.yaml` and redeploy that stack.

## 3. Load test

Install k6 locally (free, open source) and run:

```bash
k6 run -e BASE_URL=<AppUrl> -e EMAIL=patient1@clinic.example -e PASSWORD='<demo password>' loadtest/k6-clinic.js
```

Watch the CloudWatch dashboard while it runs. Total requests are a few thousand, far inside the free tier.

## 4. Alarm test (evidence)

- Admin, then Monitoring, then press "Simulate server error" 5 times within 5 minutes, or
- As a patient, open `/admin/users` 10 times within 5 minutes.

The alarm goes to ALARM within about 5 minutes and emails the alert address. Screenshot the email and the alarm history.

## 5. Teardown (after grading)

```bash
sam delete --stack-name clinic-booking
aws cloudformation delete-stack --stack-name clinic-github-oidc   # empty the artifacts bucket first if it still has objects
```

If you used `sam deploy --guided`, SAM also made a stack `aws-sam-cli-managed-default` with a bucket. Empty that bucket in the S3 console, then delete the stack.
