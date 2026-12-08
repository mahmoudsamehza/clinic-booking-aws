import { SNSClient, PublishCommand, SubscribeCommand } from '@aws-sdk/client-sns';
import { config } from '../config';
import { addNotification } from '../db/repo';
import { metric, log } from './metrics';

const sns = new SNSClient({ region: config.region });

/**
 * Every notification is stored in-app. If an SNS topic is configured it is
 * also published with a userId attribute; only that user's confirmed email
 * subscription (filter policy) receives it. SNS email: 1,000/month free.
 */
export async function notify(userId: string, subject: string, message: string) {
  await addNotification(userId, message);
  metric('NotificationsSent');
  if (!config.notifyTopicArn) return;
  try {
    await sns.send(new PublishCommand({
      TopicArn: config.notifyTopicArn,
      Subject: subject.slice(0, 99),
      Message: `${message}\n\n(Demo clinic system - synthetic data only.)`,
      MessageAttributes: { userId: { DataType: 'String', StringValue: userId } },
    }));
  } catch (err: any) {
    // email is best-effort; the in-app copy already exists
    log('warn', 'sns publish failed', { error: err?.name });
  }
}

/** Opt-in email: SNS sends a confirmation link the user must click. */
export async function subscribeEmail(userId: string, email: string) {
  if (!config.notifyTopicArn) return false;
  await sns.send(new SubscribeCommand({
    TopicArn: config.notifyTopicArn,
    Protocol: 'email',
    Endpoint: email,
    Attributes: { FilterPolicy: JSON.stringify({ userId: [userId] }) },
  }));
  return true;
}
