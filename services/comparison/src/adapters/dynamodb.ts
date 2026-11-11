// MetaStore over @aws-sdk/lib-dynamodb (Requirements 6.4, 6.7, 12.6, 13.1). Uses GetItem,
// one TransactWriteItems and Query on GSI1 only: no BatchGetItem, UpdateItem, DeleteItem or
// Scan. Default SDK retries only. Every call takes the handler's AbortSignal. Any SDK
// error that is not a modelled outcome becomes `StoreUnavailableError`.
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { ProjectId } from '../ids.js';
import { StoreUnavailableError, type Item, type Key, type MetaStore } from '../app/ports.js';
import type { RequestScope } from './scope.js';

/** The slice of `DynamoDBDocumentClient` this adapter uses; tests inject a stub. */
export interface DocSender {
  send(command: unknown, options?: { abortSignal?: AbortSignal }): Promise<unknown>;
}

export interface DynamoMetaConfig {
  client: DocSender;
  projectsTable: string;
  simulationsTable: string;
  scope: RequestScope;
  indexName?: string;
}

interface CancellationReason {
  Code?: string;
}

function isCanceled(
  error: unknown,
): error is { name: string; CancellationReasons?: CancellationReason[] } {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'TransactionCanceledException'
  );
}

const CONDITION_FAILED = 'ConditionalCheckFailed';

export class DynamoMetaStore implements MetaStore {
  private readonly indexName: string;
  constructor(private readonly config: DynamoMetaConfig) {
    this.indexName = config.indexName ?? 'GSI1';
  }

  private options(): { abortSignal?: AbortSignal } {
    const signal = this.config.scope.signal;
    return signal === undefined ? {} : { abortSignal: signal };
  }

  private async send(command: unknown): Promise<unknown> {
    try {
      return await this.config.client.send(command, this.options());
    } catch {
      throw new StoreUnavailableError();
    }
  }

  private table(table: 'projects' | 'simulations'): string {
    return table === 'projects' ? this.config.projectsTable : this.config.simulationsTable;
  }

  async get(
    table: 'projects' | 'simulations',
    key: { PK: string; SK: string },
    opts?: { consistent?: boolean },
  ): Promise<Item | null> {
    const out = (await this.send(
      new GetCommand({
        TableName: this.table(table),
        Key: { PK: key.PK, SK: key.SK },
        ConsistentRead: opts?.consistent === true,
      }),
    )) as { Item?: Item };
    return out.Item ?? null;
  }

  async putPointerIfProjectActive(
    item: Item,
    projectId: ProjectId,
  ): Promise<'written' | 'exists' | 'projectGone' | 'existsAndProjectGone'> {
    const TableName = this.config.projectsTable;
    const command = new TransactWriteCommand({
      TransactItems: [
        { Put: { TableName, Item: item, ConditionExpression: 'attribute_not_exists(PK)' } },
        {
          ConditionCheck: {
            TableName,
            Key: { PK: `PROJECT#${projectId}`, SK: 'META' },
            ConditionExpression:
              'attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)',
            ExpressionAttributeValues: { ':true': true },
          },
        },
      ],
    });
    try {
      await this.config.client.send(command, this.options());
      return 'written';
    } catch (error) {
      if (isCanceled(error)) {
        // Reasons come in item order: [pointer, project].
        const reasons = error.CancellationReasons ?? [];
        const pointerExists = reasons[0]?.Code === CONDITION_FAILED;
        const projectGone = reasons[1]?.Code === CONDITION_FAILED;
        if (pointerExists && projectGone) return 'existsAndProjectGone';
        if (pointerExists) return 'exists';
        if (projectGone) return 'projectGone';
      }
      throw new StoreUnavailableError();
    }
  }

  async queryGsi1(
    table: 'projects',
    q: { pk: string; forward: false; limit: number; startKey?: Key },
  ): Promise<{ items: Item[]; lastKey?: Key }> {
    const out = (await this.send(
      new QueryCommand({
        TableName: this.table(table),
        IndexName: this.indexName,
        KeyConditionExpression: 'GSI1PK = :pk',
        ExpressionAttributeValues: { ':pk': q.pk },
        ScanIndexForward: q.forward,
        Limit: q.limit,
        ...(q.startKey === undefined ? {} : { ExclusiveStartKey: q.startKey }),
      }),
    )) as { Items?: Item[]; LastEvaluatedKey?: Key };
    return {
      items: out.Items ?? [],
      ...(out.LastEvaluatedKey === undefined ? {} : { lastKey: out.LastEvaluatedKey }),
    };
  }
}
