import type { Infer, InferResponse, ObjectDesc } from './descriptor';

// Monitor API (/monitors*). Generated from the public OpenAPI spec (2026-11-30) and checked against it by
// test/contract/openapi.test.ts. Differences from the spec are listed in testdata/known_diffs.json.

export const MonitorCreateRequestDesc = {
  t: 'object',
  fields: {
    type: { t: 'string', enum: ['topic', 'page'], required: true },
    topic: {
      t: 'object',
      fields: {
        query: { t: 'string', required: true },
        include_domains: { t: 'array', items: { t: 'string' } },
        exclude_domains: { t: 'array', items: { t: 'string' } },
        highlight: {
          t: 'object',
          fields: {
            enable: { t: 'boolean' },
            max_tokens: { t: 'integer' },
          },
        },
        full_content: {
          t: 'object',
          fields: {
            enable: { t: 'boolean' },
            max_tokens: { t: 'integer' },
          },
        },
        include_images: { t: 'boolean' },
        output_schema: { t: 'array', items: {
          t: 'object',
          fields: {
            field_name: { t: 'string', required: true },
            field_type: { t: 'string', enum: ['string', 'number', 'boolean'], required: true },
            field_desc: { t: 'string' },
          },
        } },
      },
    },
    page: {
      t: 'object',
      fields: {
        urls: { t: 'array', items: { t: 'string' }, required: true },
        output_schema: { t: 'array', items: {
          t: 'object',
          fields: {
            field_name: { t: 'string', required: true },
            field_type: { t: 'string', enum: ['string', 'number', 'boolean'], required: true },
            field_desc: { t: 'string' },
          },
        } },
      },
    },
    name: { t: 'string' },
    condition: { t: 'string', nullable: true },
    schedule: {
      t: 'object',
      fields: {
        interval: { t: 'string' },
        cron: { t: 'string' },
        timezone: { t: 'string' },
      },
    },
    webhook: {
      t: 'object',
      fields: {
        url: { t: 'string', required: true },
      },
    },
    email: {
      t: 'object',
      fields: {
        to: { t: 'array', items: { t: 'string' }, required: true },
      },
    },
    metadata: { t: 'map', values: { t: 'string' } },
  },
} as const satisfies ObjectDesc;

export const MonitorUpdateRequestDesc = {
  t: 'object',
  fields: {
    // Can't be changed: the current type is a no-op, a different one returns 400100
    type: { t: 'string' },
    status: { t: 'string', enum: ['active', 'paused'] },
    // null or '' regenerates the name from the updated settings
    name: { t: 'string', nullable: true },
    condition: { t: 'string', nullable: true },
    topic: {
      t: 'object',
      fields: {
        query: { t: 'string' },
        include_domains: { t: 'array', items: { t: 'string' }, nullable: true },
        exclude_domains: { t: 'array', items: { t: 'string' }, nullable: true },
        highlight: {
          t: 'object',
          fields: {
            enable: { t: 'boolean' },
            max_tokens: { t: 'integer' },
          },
          nullable: true,
        },
        full_content: {
          t: 'object',
          fields: {
            enable: { t: 'boolean' },
            max_tokens: { t: 'integer' },
          },
          nullable: true,
        },
        include_images: { t: 'boolean', nullable: true },
        output_schema: { t: 'array', items: {
          t: 'object',
          fields: {
            field_name: { t: 'string', required: true },
            field_type: { t: 'string', enum: ['string', 'number', 'boolean'], required: true },
            field_desc: { t: 'string' },
          },
        }, nullable: true },
      },
    },
    page: {
      t: 'object',
      fields: {
        urls: { t: 'array', items: { t: 'string' } },
        output_schema: { t: 'array', items: {
          t: 'object',
          fields: {
            field_name: { t: 'string', required: true },
            field_type: { t: 'string', enum: ['string', 'number', 'boolean'], required: true },
            field_desc: { t: 'string' },
          },
        } },
      },
    },
    schedule: {
      t: 'object',
      fields: {
        interval: { t: 'string' },
        cron: { t: 'string' },
        timezone: { t: 'string' },
      },
    },
    webhook: {
      t: 'object',
      fields: {
        url: { t: 'string' },
        rotate_secret: { t: 'boolean' },
      }, nullable: true,
    },
    email: {
      t: 'object',
      fields: {
        to: { t: 'array', items: { t: 'string' }, required: true },
      }, nullable: true,
    },
    metadata: { t: 'map', values: { t: 'string' }, nullable: true },
  },
} as const satisfies ObjectDesc;

export const MonitorCreateResponseDesc = {
  t: 'object',
  fields: {
    code: { t: 'integer' },
    msg: { t: 'string' },
    request_id: { t: 'string', required: true },
    data: {
      t: 'object',
      fields: {
        monitor_id: { t: 'string' },
        name: { t: 'string' },
        type: { t: 'string' },
        topic: {
          t: 'object',
          fields: {
            query: { t: 'string' },
            include_domains: { t: 'array', items: { t: 'string' } },
            exclude_domains: { t: 'array', items: { t: 'string' } },
            highlight: {
              t: 'object',
              fields: {
                enable: { t: 'boolean' },
                max_tokens: { t: 'integer' },
              },
            },
            full_content: {
              t: 'object',
              fields: {
                enable: { t: 'boolean' },
                max_tokens: { t: 'integer' },
              },
            },
            include_images: { t: 'boolean' },
            output_schema: { t: 'array', items: {
              t: 'object',
              fields: {
                field_name: { t: 'string' },
                field_type: { t: 'string' },
                field_desc: { t: 'string' },
              },
            } },
          },
        },
        page: {
          t: 'object',
          fields: {
            urls: { t: 'array', items: { t: 'string' } },
            output_schema: { t: 'array', items: {
              t: 'object',
              fields: {
                field_name: { t: 'string' },
                field_type: { t: 'string' },
                field_desc: { t: 'string' },
              },
            } },
          },
        },
        condition: { t: 'string', nullable: true },
        schedule: {
          t: 'object',
          fields: {
            interval: { t: 'string' },
            cron: { t: 'string' },
            timezone: { t: 'string' },
          },
        },
        webhook: {
          t: 'object',
          fields: {
            url: { t: 'string' },
            secret: { t: 'string' },
          },
        },
        email: {
          t: 'object',
          fields: {
            to: { t: 'array', items: { t: 'string' } },
          },
        },
        metadata: { t: 'map', values: { t: 'string' } },
        status: { t: 'string' },
        next_run_at: { t: 'string' },
        last_notified_at: { t: 'string', nullable: true },
        created_at: { t: 'string' },
        notifications_7d: { t: 'integer' },
        first_run_id: { t: 'string' },
      },
    },
  },
} as const satisfies ObjectDesc;

export const MonitorListResponseDesc = {
  t: 'object',
  fields: {
    code: { t: 'integer' },
    msg: { t: 'string' },
    request_id: { t: 'string', required: true },
    data: {
      t: 'object',
      fields: {
        monitors: { t: 'array', items: {
          t: 'object',
          fields: {
            monitor_id: { t: 'string' },
            name: { t: 'string' },
            type: { t: 'string' },
            status: { t: 'string' },
            created_at: { t: 'string' },
            schedule: {
              t: 'object',
              fields: {
                interval: { t: 'string' },
                cron: { t: 'string' },
                timezone: { t: 'string' },
              },
            },
            condition: { t: 'string', nullable: true },
            query: { t: 'string' },
            urls: { t: 'array', items: { t: 'string' } },
            pause_reason: { t: 'string' },
            last_run: {
              t: 'object',
              fields: {
                run_id: { t: 'string' },
                status: { t: 'string' },
                at: { t: 'string' },
              },
            },
          },
        } },
        next_cursor: { t: 'string' },
        total: { t: 'integer' },
      },
    },
  },
} as const satisfies ObjectDesc;

export const MonitorGetResponseDesc = {
  t: 'object',
  fields: {
    code: { t: 'integer' },
    msg: { t: 'string' },
    request_id: { t: 'string', required: true },
    data: {
      t: 'object',
      fields: {
        monitor_id: { t: 'string' },
        name: { t: 'string' },
        type: { t: 'string' },
        topic: {
          t: 'object',
          fields: {
            query: { t: 'string' },
            include_domains: { t: 'array', items: { t: 'string' } },
            exclude_domains: { t: 'array', items: { t: 'string' } },
            highlight: {
              t: 'object',
              fields: {
                enable: { t: 'boolean' },
                max_tokens: { t: 'integer' },
              },
            },
            full_content: {
              t: 'object',
              fields: {
                enable: { t: 'boolean' },
                max_tokens: { t: 'integer' },
              },
            },
            include_images: { t: 'boolean' },
            output_schema: { t: 'array', items: {
              t: 'object',
              fields: {
                field_name: { t: 'string' },
                field_type: { t: 'string' },
                field_desc: { t: 'string' },
              },
            } },
          },
        },
        page: {
          t: 'object',
          fields: {
            urls: { t: 'array', items: { t: 'string' } },
            output_schema: { t: 'array', items: {
              t: 'object',
              fields: {
                field_name: { t: 'string' },
                field_type: { t: 'string' },
                field_desc: { t: 'string' },
              },
            } },
          },
        },
        condition: { t: 'string', nullable: true },
        schedule: {
          t: 'object',
          fields: {
            interval: { t: 'string' },
            cron: { t: 'string' },
            timezone: { t: 'string' },
          },
        },
        webhook: {
          t: 'object',
          fields: {
            url: { t: 'string' },
          },
        },
        email: {
          t: 'object',
          fields: {
            to: { t: 'array', items: { t: 'string' } },
          },
        },
        metadata: { t: 'map', values: { t: 'string' } },
        status: { t: 'string' },
        pause_reason: { t: 'string' },
        next_run_at: { t: 'string' },
        last_run: {
          t: 'object',
          fields: {
            run_id: { t: 'string' },
            status: { t: 'string' },
            at: { t: 'string' },
          },
        },
        last_notified_at: { t: 'string', nullable: true },
        created_at: { t: 'string' },
        notifications_7d: { t: 'integer' },
      },
    },
  },
} as const satisfies ObjectDesc;

export const MonitorUpdateResponseDesc = {
  t: 'object',
  fields: {
    code: { t: 'integer' },
    msg: { t: 'string' },
    request_id: { t: 'string', required: true },
    data: {
      t: 'object',
      fields: {
        monitor_id: { t: 'string' },
        name: { t: 'string' },
        type: { t: 'string' },
        topic: {
          t: 'object',
          fields: {
            query: { t: 'string' },
            include_domains: { t: 'array', items: { t: 'string' } },
            exclude_domains: { t: 'array', items: { t: 'string' } },
            highlight: {
              t: 'object',
              fields: {
                enable: { t: 'boolean' },
                max_tokens: { t: 'integer' },
              },
            },
            full_content: {
              t: 'object',
              fields: {
                enable: { t: 'boolean' },
                max_tokens: { t: 'integer' },
              },
            },
            include_images: { t: 'boolean' },
            output_schema: { t: 'array', items: {
              t: 'object',
              fields: {
                field_name: { t: 'string' },
                field_type: { t: 'string' },
                field_desc: { t: 'string' },
              },
            } },
          },
        },
        page: {
          t: 'object',
          fields: {
            urls: { t: 'array', items: { t: 'string' } },
            output_schema: { t: 'array', items: {
              t: 'object',
              fields: {
                field_name: { t: 'string' },
                field_type: { t: 'string' },
                field_desc: { t: 'string' },
              },
            } },
          },
        },
        condition: { t: 'string', nullable: true },
        schedule: {
          t: 'object',
          fields: {
            interval: { t: 'string' },
            cron: { t: 'string' },
            timezone: { t: 'string' },
          },
        },
        webhook: {
          t: 'object',
          fields: {
            url: { t: 'string' },
            secret: { t: 'string' },
          },
        },
        email: {
          t: 'object',
          fields: {
            to: { t: 'array', items: { t: 'string' } },
          },
        },
        metadata: { t: 'map', values: { t: 'string' } },
        status: { t: 'string' },
        pause_reason: { t: 'string' },
        next_run_at: { t: 'string' },
        last_run: {
          t: 'object',
          fields: {
            run_id: { t: 'string' },
            status: { t: 'string' },
            at: { t: 'string' },
          },
        },
        last_notified_at: { t: 'string', nullable: true },
        created_at: { t: 'string' },
        notifications_7d: { t: 'integer' },
      },
    },
  },
} as const satisfies ObjectDesc;

export const MonitorDeleteResponseDesc = {
  t: 'object',
  fields: {
    code: { t: 'integer' },
    msg: { t: 'string' },
    request_id: { t: 'string', required: true },
    data: {
      t: 'object',
      fields: {
        monitor_id: { t: 'string' },
        status: { t: 'string' },
      },
    },
  },
} as const satisfies ObjectDesc;

export const MonitorTriggerResponseDesc = {
  t: 'object',
  fields: {
    code: { t: 'integer' },
    msg: { t: 'string' },
    request_id: { t: 'string', required: true },
    data: {
      t: 'object',
      fields: {
        run_id: { t: 'string' },
        status: { t: 'string' },
      },
    },
  },
} as const satisfies ObjectDesc;

export const MonitorRunListResponseDesc = {
  t: 'object',
  fields: {
    code: { t: 'integer' },
    msg: { t: 'string' },
    request_id: { t: 'string', required: true },
    data: {
      t: 'object',
      fields: {
        runs: { t: 'array', items: {
          t: 'object',
          fields: {
            run_id: { t: 'string' },
            kind: { t: 'string' },
            status: { t: 'string' },
            scheduled_at: { t: 'string' },
            started_at: { t: 'string' },
            finished_at: { t: 'string' },
            skip_reason: { t: 'string' },
            error_code: { t: 'string' },
            items_total: { t: 'integer' },
            items_changed: { t: 'integer' },
            items_notified: { t: 'integer' },
            usage: {
              t: 'object',
              fields: {
                num_queries: { t: 'integer' },
                num_urls: { t: 'integer' },
                cost: { t: 'number' },
              },
            },
          },
        } },
        next_cursor: { t: 'string' },
      },
    },
  },
} as const satisfies ObjectDesc;

export const MonitorRunResponseDesc = {
  t: 'object',
  fields: {
    code: { t: 'integer' },
    msg: { t: 'string' },
    request_id: { t: 'string', required: true },
    data: {
      t: 'object',
      fields: {
        run_id: { t: 'string' },
        monitor_id: { t: 'string' },
        kind: { t: 'string' },
        status: { t: 'string' },
        scheduled_at: { t: 'string' },
        started_at: { t: 'string' },
        finished_at: { t: 'string' },
        skip_reason: { t: 'string' },
        error_code: { t: 'string' },
        items_total: { t: 'integer' },
        items_changed: { t: 'integer' },
        items_notified: { t: 'integer' },
        usage: {
          t: 'object',
          fields: {
            num_queries: { t: 'integer' },
            num_urls: { t: 'integer' },
            cost: { t: 'number' },
          },
        },
        items: { t: 'array', items: {
          t: 'object',
          fields: {
            url: { t: 'string' },
            title: { t: 'string' },
            change_status: { t: 'string' },
            notified: { t: 'boolean' },
            delivered: { t: 'boolean' },
            event_id: { t: 'string' },
            filtered: { t: 'string' },
            error: { t: 'string' },
            rule: {
              t: 'object',
              fields: {
                satisfied: { t: 'boolean' },
                unknown: { t: 'string' },
              },
            },
            fields: {
              t: 'object',
              fields: {

              },
            },
            changed: {
              t: 'map',
              values: {
                t: 'object',
                fields: {
                  previous: { t: 'string', nullable: true },
                  current: { t: 'string', nullable: true },
                  changed: { t: 'boolean' },
                  delta: { t: 'number' },
                  pct: { t: 'number' },
                },
              },
            },
            previous_detected_at: { t: 'string' },
            full_content: { t: 'string' },
            images: { t: 'array', items: {
              t: 'object',
              fields: {
                url: { t: 'string' },
                description: { t: 'string' },
              },
            } },
            highlight: { t: 'string' },
            authors: { t: 'string' },
            time_published: { t: 'string' },
            judgment: {
              t: 'object',
              fields: {
                meaningful: { t: 'boolean' },
                confidence: { t: 'string' },
                reason: { t: 'string' },
              },
            },
          },
        } },
      },
    },
  },
} as const satisfies ObjectDesc;

export const MonitorEventListResponseDesc = {
  t: 'object',
  fields: {
    code: { t: 'integer' },
    msg: { t: 'string' },
    request_id: { t: 'string', required: true },
    data: {
      t: 'object',
      fields: {
        events: { t: 'array', items: {
          t: 'object',
          fields: {
            event_id: { t: 'string' },
            event_type: { t: 'string' },
            monitor_id: { t: 'string' },
            run_id: { t: 'string' },
            url: { t: 'string' },
            title: { t: 'string' },
            change_status: { t: 'string' },
            fields: {
              t: 'object',
              fields: {

              },
            },
            changed: {
              t: 'map',
              values: {
                t: 'object',
                fields: {
                  previous: { t: 'string', nullable: true },
                  current: { t: 'string', nullable: true },
                  changed: { t: 'boolean' },
                  delta: { t: 'number' },
                  pct: { t: 'number' },
                },
              },
            },
            previous_detected_at: { t: 'string' },
            content_preview: { t: 'string' },
            highlight: { t: 'string' },
            images: { t: 'array', items: {
              t: 'object',
              fields: {
                url: { t: 'string' },
                description: { t: 'string' },
              },
            } },
            authors: { t: 'string' },
            time_published: { t: 'string' },
            judgment: {
              t: 'object',
              fields: {
                meaningful: { t: 'boolean' },
                confidence: { t: 'string' },
                reason: { t: 'string' },
              },
            },
            delivered: { t: 'boolean' },
            detected_at: { t: 'string' },
          },
        } },
        next_cursor: { t: 'string' },
      },
    },
  },
} as const satisfies ObjectDesc;

export const MonitorWebhookPayloadDesc = {
  t: 'object',
  fields: {
    event_type: { t: 'string' },
    monitor_id: { t: 'string' },
    run_id: { t: 'string' },
    items: { t: 'array', items: {
      t: 'object',
      fields: {
        event_type: { t: 'string' },
        run_id: { t: 'string' },
        detected_at: { t: 'string' },
        event_id: { t: 'string' },
        url: { t: 'string' },
        title: { t: 'string' },
        change_status: { t: 'string' },
        fields: {
          t: 'object',
          fields: {

          },
        },
        changed: {
          t: 'map',
          values: {
            t: 'object',
            fields: {
              previous: { t: 'string', nullable: true },
              current: { t: 'string', nullable: true },
              changed: { t: 'boolean' },
              delta: { t: 'number' },
              pct: { t: 'number' },
            },
          },
        },
        previous_detected_at: { t: 'string' },
        full_content: { t: 'string' },
        full_content_truncated: { t: 'boolean' },
        highlight: { t: 'string' },
        highlight_truncated: { t: 'boolean' },
        authors: { t: 'string' },
        time_published: { t: 'string' },
        images: { t: 'array', items: {
          t: 'object',
          fields: {
            url: { t: 'string' },
            description: { t: 'string' },
          },
        } },
        judgment: {
          t: 'object',
          fields: {
            meaningful: { t: 'boolean' },
            confidence: { t: 'string' },
            reason: { t: 'string' },
          },
        },
      },
    } },
    metadata: { t: 'map', values: { t: 'string' } },
    detected_at: { t: 'string' },
  },
} as const satisfies ObjectDesc;

type MonitorCreateFields = Infer<typeof MonitorCreateRequestDesc>;
/** Create parameters; `type` decides whether `topic` or `page` is required. */
export type MonitorCreateParams =
  | (MonitorCreateFields & { type: 'topic'; topic: NonNullable<MonitorCreateFields['topic']> })
  | (MonitorCreateFields & { type: 'page'; page: NonNullable<MonitorCreateFields['page']> });
export type MonitorUpdateParams = Infer<typeof MonitorUpdateRequestDesc>;
export type MonitorCreateResponse = InferResponse<typeof MonitorCreateResponseDesc>;
export type MonitorListResponse = InferResponse<typeof MonitorListResponseDesc>;
export type MonitorGetResponse = InferResponse<typeof MonitorGetResponseDesc>;
export type MonitorUpdateResponse = InferResponse<typeof MonitorUpdateResponseDesc>;
export type MonitorDeleteResponse = InferResponse<typeof MonitorDeleteResponseDesc>;
export type MonitorTriggerResponse = InferResponse<typeof MonitorTriggerResponseDesc>;
export type MonitorRunListResponse = InferResponse<typeof MonitorRunListResponseDesc>;
export type MonitorRunResponse = InferResponse<typeof MonitorRunResponseDesc>;
export type MonitorEventListResponse = InferResponse<typeof MonitorEventListResponseDesc>;
export type MonitorWebhookPayload = InferResponse<typeof MonitorWebhookPayloadDesc>;

/** Query parameters of GET /monitors. */
export type MonitorListParams = {
  status?: 'active' | 'paused' | undefined;
  /** 1-100. */
  limit?: number | undefined;
  /** next_cursor from the previous page; can't be combined with page_no. */
  cursor?: string | undefined;
  /** Fuzzy, case-insensitive match on the name. */
  name?: string | undefined;
  /** 1-10000, for page-based pagination. */
  page_no?: number | undefined;
};

/** Query parameters of GET /monitors/{id}/runs. */
export type MonitorListRunsParams = {
  status?: 'queued' | 'processing' | 'completed' | 'skipped' | 'failed' | undefined;
  order_by?: 'time_desc' | 'time_asc' | undefined;
  /** Only runs with changes (`items_changed` greater than 0). */
  only_changed?: boolean | undefined;
  /** Only runs that met the notify condition and generated events (`items_notified` greater than 0). */
  only_notified?: boolean | undefined;
  /** 1-100. */
  limit?: number | undefined;
  cursor?: string | undefined;
};

/** Query parameters of GET /monitors/{id}/events. */
export type MonitorListEventsParams = {
  run_id?: string | undefined;
  order_by?: 'time_desc' | 'time_asc' | undefined;
  /** 1-20. */
  limit?: number | undefined;
  cursor?: string | undefined;
};
