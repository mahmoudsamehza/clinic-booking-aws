import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  DeleteCommand,
  PutCommand,
  TransactWriteCommand,
  UpdateCommand,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { config } from '../config';

const base = new DynamoDBClient({
  region: config.region,
  ...(config.dynamoEndpoint
    ? { endpoint: config.dynamoEndpoint, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } }
    : {}),
});

export const ddb = DynamoDBDocumentClient.from(base, {
  marshallOptions: { removeUndefinedValues: true },
});

export const TABLE = () => config.tableName;

export class ConditionFailed extends Error {
  constructor(public readonly index: number) {
    super('Condition check failed');
  }
}

type TxItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

/**
 * Atomic multi-item write. In AWS (and DynamoDB Local in CI) this is a real
 * TransactWriteItems call. dynalite, used only for quick local dev, lacks
 * transactions, so a sequential shim with best-effort rollback is used there.
 */
export async function transactWrite(items: TxItem[]): Promise<void> {
  if (!config.transactShim) {
    for (let attempt = 0; ; attempt++) {
      try {
        await ddb.send(new TransactWriteCommand({ TransactItems: items }));
        return;
      } catch (err: any) {
        if (err?.name !== 'TransactionCanceledException') throw err;
        const reasons: any[] = err.CancellationReasons ?? [];
        const idx = reasons.findIndex((r) => r?.Code === 'ConditionalCheckFailed');
        if (idx >= 0) throw new ConditionFailed(idx);
        // TransactionConflict: another transaction touched the same item; retry with jitter
        if (attempt < 3 && reasons.some((r) => r?.Code === 'TransactionConflict')) {
          await new Promise((r) => setTimeout(r, 20 + Math.random() * 80 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
  }

  const done: TxItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    try {
      if (it.Put) await ddb.send(new PutCommand(it.Put as any));
      else if (it.Update) await ddb.send(new UpdateCommand(it.Update as any));
      else if (it.Delete) await ddb.send(new DeleteCommand(it.Delete as any));
      done.push(it);
    } catch (err: any) {
      // rollback puts we already made (enough for the shapes used in this app)
      for (const d of done) {
        if (d.Put) {
          const item = d.Put.Item as Record<string, unknown>;
          await ddb.send(new DeleteCommand({ TableName: d.Put.TableName, Key: { PK: item.PK, SK: item.SK } }));
        }
      }
      if (err?.name === 'ConditionalCheckFailedException') throw new ConditionFailed(i);
      throw err;
    }
  }
}
