import type { InferResponse, ObjectDesc } from './descriptor';

export const SEARCH_AGENT_TIERS = ['auto', 'low', 'medium', 'high'] as const;
export const SEARCH_AGENT_ROLES = ['system', 'user', 'assistant'] as const;

// Key names only: message content (a string or text blocks) and response_format.schema (any JSON Schema)
// can't be described here, so their values go to the API unchecked.
export const SearchAgentRequestDesc = {
  t: 'object',
  fields: {
    messages: {
      t: 'array',
      required: true,
      items: {
        t: 'object',
        fields: {
          role: { t: 'string', enum: SEARCH_AGENT_ROLES, required: true },
          content: { t: 'string', required: true },
        },
      },
    },
    previous_task_id: { t: 'string' },
    tier: { t: 'string', enum: SEARCH_AGENT_TIERS },
    response_format: {
      t: 'object',
      fields: {
        type: { t: 'string', enum: ['text', 'json_schema'] },
        schema: { t: 'map', values: { t: 'string' } },
      },
    },
  },
} as const satisfies ObjectDesc;

export type SearchAgentTextContentBlock = { type: 'text'; text?: string | undefined };

export type SearchAgentMessage = {
  role: (typeof SEARCH_AGENT_ROLES)[number];
  content: string | readonly SearchAgentTextContentBlock[];
};

export type SearchAgentResponseFormat =
  | { type?: 'text' | undefined }
  | { type: 'json_schema'; schema: Readonly<Record<string, unknown>> };

export type SearchAgentCreateParams = {
  messages: readonly SearchAgentMessage[];
  /** `auto` (the API default) is billed by actual usage; `low`, `medium` and `high` add depth, cost and time. */
  tier?: (typeof SEARCH_AGENT_TIERS)[number] | undefined;
  /** `{ type: 'json_schema', schema }` returns the answer as JSON text in `message.content`. */
  response_format?: SearchAgentResponseFormat | undefined;
  /** The `task_id` of an earlier task, to ask a follow-up. */
  previous_task_id?: string | undefined;
};

// Enums are plain strings so values added later still type-check.
export const SearchAgentResponseDesc = {
  t: 'object',
  fields: {
    request_id: { t: 'string', required: true },
    task_id: { t: 'string' },
    tier: { t: 'string' },
    status: { t: 'string' },
    created_at: { t: 'integer' },
  },
} as const satisfies ObjectDesc;

export const SearchAgentTaskDesc = {
  t: 'object',
  fields: {
    request_id: { t: 'string', required: true },
    task_id: { t: 'string' },
    tier: { t: 'string' },
    status: { t: 'string' },
    previous_task_id: { t: 'string', nullable: true },
    stop_reason: { t: 'string', nullable: true },
    choices: {
      t: 'array',
      items: {
        t: 'object',
        fields: {
          message: {
            t: 'object',
            fields: {
              role: { t: 'string' },
              content: { t: 'string' },
              annotations: {
                t: 'array',
                items: {
                  t: 'object',
                  fields: {
                    type: { t: 'string' },
                    url_citation: {
                      t: 'object',
                      fields: {
                        url: { t: 'string' },
                        title: { t: 'string' },
                        start_index: { t: 'integer' },
                        end_index: { t: 'integer' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    error: { t: 'object', fields: { code: { t: 'string' }, message: { t: 'string' } } },
    created_at: { t: 'integer' },
    completed_at: { t: 'integer' },
    meta: {
      t: 'object',
      fields: { latency: { t: 'integer' }, billed_tier: { t: 'string' }, cost: { t: 'number' } },
    },
  },
} as const satisfies ObjectDesc;

export type SearchAgentResponse = InferResponse<typeof SearchAgentResponseDesc>;
export type SearchAgentTask = InferResponse<typeof SearchAgentTaskDesc>;
