import { Client, SniffingTransport, type TransportOptions } from '@elastic/elasticsearch';
import { env } from '../config/env';
import { query } from '../db/pool';

class Es8CompatTransport extends SniffingTransport {
  constructor(opts: TransportOptions) {
    super({
      ...opts,
      vendoredHeaders: {
        jsonContentType: 'application/vnd.elasticsearch+json; compatible-with=8',
        ndjsonContentType: 'application/vnd.elasticsearch+x-ndjson; compatible-with=8',
        accept: 'application/vnd.elasticsearch+json; compatible-with=8,text/plain',
      },
    });
  }
}

export const esClient = new Client({
  node: env.ELASTICSEARCH_URL,
  requestTimeout: 4000,
  maxRetries: 0,
  Transport: Es8CompatTransport,
});

export interface EmailSearchDocument {
  id: string;
  campaignId: string | null;
  userId: string;
  senderId: string;
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  body: string;
  status: string;
  scheduledAt: string;
  sentAt: string | null;
  etherealPreviewUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

let indexInitialized = false;
let esUnavailableUntil = 0;

export function isEsCooldownActive(): boolean {
  return Date.now() < esUnavailableUntil;
}

function markEsUnavailable(): void {
  esUnavailableUntil = Date.now() + 10_000;
}

export async function ensureEmailIndex(): Promise<void> {
  if (isEsCooldownActive()) {
    throw new Error('Elasticsearch temporarily unavailable (cooldown active)');
  }

  try {
    const index = env.ELASTICSEARCH_EMAIL_INDEX;
    const exists = await esClient.indices.exists({ index });

    if (!exists) {
      await esClient.indices.create({
        index,
        mappings: {
          properties: {
            id: { type: 'keyword' },
            campaignId: { type: 'keyword' },
            userId: { type: 'keyword' },
            senderId: { type: 'keyword' },
            senderEmail: {
              type: 'text',
              fields: { keyword: { type: 'keyword' } },
            },
            recipientEmail: {
              type: 'text',
              fields: { keyword: { type: 'keyword' } },
            },
            subject: {
              type: 'text',
              fields: { keyword: { type: 'keyword' } },
            },
            body: { type: 'text' },
            status: { type: 'keyword' },
            scheduledAt: { type: 'date' },
            sentAt: { type: 'date' },
            etherealPreviewUrl: { type: 'keyword' },
            createdAt: { type: 'date' },
            updatedAt: { type: 'date' },
          },
        },
      });
    }

    indexInitialized = true;
    esUnavailableUntil = 0;
  } catch (error) {
    markEsUnavailable();
    throw error;
  }
}

export async function indexEmailDocument(doc: EmailSearchDocument): Promise<void> {
  if (isEsCooldownActive()) return;

  try {
    if (!indexInitialized) {
      await ensureEmailIndex();
    }
    await esClient.index({
      index: env.ELASTICSEARCH_EMAIL_INDEX,
      id: doc.id,
      document: doc,
    });
    esUnavailableUntil = 0;
  } catch (error) {
    markEsUnavailable();
    console.warn(
      `Elasticsearch index failed for email ${doc.id}:`,
      error instanceof Error ? error.message : error,
    );
  }
}

export async function bulkIndexEmailDocuments(docs: EmailSearchDocument[]): Promise<void> {
  if (docs.length === 0 || isEsCooldownActive()) return;

  try {
    if (!indexInitialized) {
      await ensureEmailIndex();
    }

    const operations = docs.flatMap((doc) => [
      { index: { _index: env.ELASTICSEARCH_EMAIL_INDEX, _id: doc.id } },
      doc,
    ]);

    await esClient.bulk({ operations });
    esUnavailableUntil = 0;
  } catch (error) {
    markEsUnavailable();
    console.warn(
      `Elasticsearch bulk index failed for ${docs.length} emails:`,
      error instanceof Error ? error.message : error,
    );
  }
}

export async function deleteEmailDocument(emailId: string): Promise<void> {
  if (isEsCooldownActive()) return;

  try {
    await esClient.delete({
      index: env.ELASTICSEARCH_EMAIL_INDEX,
      id: emailId,
    });
    esUnavailableUntil = 0;
  } catch (error) {
    // Ignore 404 if doc wasn't indexed yet
    const statusCode = (error as { meta?: { statusCode?: number } })?.meta?.statusCode;
    if (statusCode !== 404) {
      markEsUnavailable();
      console.warn(
        `Elasticsearch delete failed for email ${emailId}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
}

export interface SearchEmailsInput {
  userId: string;
  query: string;
  statuses?: string[];
  page?: number;
  limit?: number;
}

export interface SearchEmailsResult {
  hits: EmailSearchDocument[];
  total: number;
}

export async function searchEmailsInElasticsearch({
  userId,
  query,
  statuses,
  page = 1,
  limit = 25,
}: SearchEmailsInput): Promise<SearchEmailsResult> {
  if (isEsCooldownActive()) {
    throw new Error('Elasticsearch temporarily unavailable (cooldown active)');
  }
  if (!indexInitialized) {
    await ensureEmailIndex();
  }

  const from = (Math.max(1, page) - 1) * limit;
  const filter: Record<string, unknown>[] = [{ term: { userId } }];

  if (statuses && statuses.length > 0) {
    filter.push({ terms: { status: statuses } });
  }

  const trimmed = query.trim();
  const escapedWildcard = trimmed.toLowerCase().replace(/([*?\\])/g, '\\$1');
  const shouldClauses: Record<string, unknown>[] = [
    {
      multi_match: {
        query: trimmed,
        fields: ['recipientEmail^3', 'subject^2', 'body', 'senderEmail'],
        type: 'best_fields',
        fuzziness: 'AUTO',
      },
    },
    {
      multi_match: {
        query: trimmed,
        fields: ['recipientEmail^3', 'subject^2', 'body', 'senderEmail'],
        type: 'phrase_prefix',
      },
    },
    {
      wildcard: {
        'recipientEmail.keyword': {
          value: `*${escapedWildcard}*`,
          case_insensitive: true,
        },
      },
    },
    {
      wildcard: {
        'subject.keyword': {
          value: `*${escapedWildcard}*`,
          case_insensitive: true,
        },
      },
    },
    {
      wildcard: {
        'senderEmail.keyword': {
          value: `*${escapedWildcard}*`,
          case_insensitive: true,
        },
      },
    },
  ];

  if (!trimmed.includes(' ')) {
    shouldClauses.push({
      wildcard: {
        body: {
          value: `*${escapedWildcard}*`,
          case_insensitive: true,
        },
      },
    });
  }

  const must: Record<string, unknown>[] = trimmed
    ? [
        {
          bool: {
            minimum_should_match: 1,
            should: shouldClauses,
          },
        },
      ]
    : [{ match_all: {} }];

  const response = await esClient.search<EmailSearchDocument>({
    index: env.ELASTICSEARCH_EMAIL_INDEX,
    from,
    size: limit,
    query: {
      bool: {
        filter,
        must,
      },
    },
    sort: [{ scheduledAt: { order: 'desc' } }],
  });

  const total =
    typeof response.hits.total === 'number'
      ? response.hits.total
      : (response.hits.total?.value ?? 0);

  const hits = response.hits.hits
    .map((hit) => hit._source)
    .filter((source): source is EmailSearchDocument => Boolean(source));

  return { hits, total };
}

export async function syncAllEmailsToElasticsearch(): Promise<number> {
  if (isEsCooldownActive()) {
    throw new Error('Elasticsearch temporarily unavailable (cooldown active)');
  }
  if (!indexInitialized) {
    await ensureEmailIndex();
  }

  const res = await query<{
    id: string;
    campaign_id: string | null;
    user_id: string;
    sender_id: string;
    sender_email: string;
    recipient_email: string;
    subject: string;
    body: string;
    status: string;
    scheduled_at: Date;
    sent_at: Date | null;
    ethereal_preview_url: string | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT e.id, e.campaign_id, e.user_id, e.sender_id, s.email AS sender_email,
            e.recipient_email, e.subject, e.body, e.status,
            e.scheduled_at, e.sent_at, e.ethereal_preview_url, e.created_at, e.updated_at
     FROM emails e
     JOIN senders s ON s.id = e.sender_id`,
  );

  if (res.rows.length === 0) return 0;

  const docs: EmailSearchDocument[] = res.rows.map((row) => ({
    id: row.id,
    campaignId: row.campaign_id,
    userId: row.user_id,
    senderId: row.sender_id,
    senderEmail: row.sender_email,
    recipientEmail: row.recipient_email,
    subject: row.subject,
    body: row.body,
    status: row.status,
    scheduledAt: new Date(row.scheduled_at).toISOString(),
    sentAt: row.sent_at ? new Date(row.sent_at).toISOString() : null,
    etherealPreviewUrl: row.ethereal_preview_url,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  }));

  await bulkIndexEmailDocuments(docs);
  await esClient.indices.refresh({ index: env.ELASTICSEARCH_EMAIL_INDEX });
  return docs.length;
}

export async function checkElasticsearchHealth(): Promise<{ ok: boolean; error?: string }> {
  try {
    const alive = await esClient.ping();
    return { ok: Boolean(alive) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Unknown Elasticsearch error',
    };
  }
}
