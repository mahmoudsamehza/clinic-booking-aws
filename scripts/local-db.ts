// Local DynamoDB for dev/tests: dynalite (in-memory) unless DYNAMODB_ENDPOINT is
// already set (e.g. DynamoDB Local in CI). Creates the same table shape as template.yaml.
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';

export async function startLocalDb(port = 8000) {
  let server: any;
  if (!process.env.DYNAMODB_ENDPOINT) {
    const dynalite = (await import('dynalite')).default;
    server = dynalite({ createTableMs: 0, deleteTableMs: 0, updateTableMs: 0 });
    await new Promise<void>((r) => server.listen(port, r));
    process.env.DYNAMODB_ENDPOINT = `http://127.0.0.1:${port}`;
    process.env.DDB_TRANSACT_SHIM = '1';
  }
  return { close: () => new Promise<void>((r) => (server ? server.close(() => r()) : r())) };
}

export async function createTable(name: string) {
  const c = new DynamoDBClient({
    region: 'eu-central-1', endpoint: process.env.DYNAMODB_ENDPOINT,
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  });
  await c.send(new DeleteTableCommand({ TableName: name })).catch(() => undefined);
  await c.send(new CreateTableCommand({
    TableName: name,
    BillingMode: 'PROVISIONED',
    ProvisionedThroughput: { ReadCapacityUnits: 10, WriteCapacityUnits: 10 },
    AttributeDefinitions: [
      { AttributeName: 'PK', AttributeType: 'S' }, { AttributeName: 'SK', AttributeType: 'S' },
      { AttributeName: 'GSI1PK', AttributeType: 'S' }, { AttributeName: 'GSI1SK', AttributeType: 'S' },
    ],
    KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }, { AttributeName: 'SK', KeyType: 'RANGE' }],
    GlobalSecondaryIndexes: [{
      IndexName: 'GSI1',
      KeySchema: [{ AttributeName: 'GSI1PK', KeyType: 'HASH' }, { AttributeName: 'GSI1SK', KeyType: 'RANGE' }],
      Projection: { ProjectionType: 'ALL' },
      ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 },
    }],
  }));
}
