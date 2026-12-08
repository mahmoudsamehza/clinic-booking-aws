import { config } from '../config';

export type MetricName = 'BookingsCreated' | 'LoginFailures' | 'Forbidden403' | 'NotificationsSent' | 'ServerErrors';

/**
 * CloudWatch Embedded Metric Format: a structured log line that CloudWatch
 * turns into a custom metric. No PutMetricData API calls, no extra IAM.
 * Kept to 5 metrics, no dimensions, to stay inside the 10 free custom metrics.
 */
export function metric(name: MetricName, value = 1) {
  if (process.env.NODE_ENV === 'test') return;
  console.log(JSON.stringify({
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [{ Namespace: config.metricsNamespace, Dimensions: [[]], Metrics: [{ Name: name, Unit: 'Count' }] }],
    },
    [name]: value,
  }));
}

/** Structured app log without personal data. */
export function log(level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown> = {}) {
  if (process.env.NODE_ENV === 'test' && level !== 'error') return;
  console.log(JSON.stringify({ level, msg, ...extra }));
}
