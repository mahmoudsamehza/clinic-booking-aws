// All runtime configuration comes from environment variables set by the SAM
// template (or by scripts/dev.ts locally). No secrets live in this file.

const env = process.env;

export type AuthMode = 'cognito' | 'local';

function authMode(): AuthMode {
  const mode = (env.AUTH_MODE ?? 'cognito') as AuthMode;
  // Hard guard: the local (fake) auth provider can never run inside Lambda.
  if (mode === 'local' && env.AWS_LAMBDA_FUNCTION_NAME) {
    throw new Error('AUTH_MODE=local is not allowed in AWS Lambda');
  }
  return mode;
}

export const config = {
  tableName: env.TABLE_NAME ?? 'clinic-local',
  region: env.AWS_REGION ?? 'eu-central-1',
  dynamoEndpoint: env.DYNAMODB_ENDPOINT, // only set locally / in CI
  transactShim: env.DDB_TRANSACT_SHIM === '1', // dynalite has no TransactWriteItems
  authMode: authMode(),
  userPoolId: env.USER_POOL_ID ?? '',
  userPoolClientId: env.USER_POOL_CLIENT_ID ?? '',
  notifyTopicArn: env.NOTIFY_TOPIC_ARN ?? '',
  clinicTimeZone: env.CLINIC_TZ ?? 'Africa/Cairo',
  secureCookies: env.SECURE_COOKIES !== '0',
  metricsNamespace: env.METRICS_NAMESPACE ?? 'ClinicBooking',
  auditRetentionDays: Number(env.AUDIT_RETENTION_DAYS ?? 365),
  notificationRetentionDays: 90,
  consentVersion: '2026-12',
};
