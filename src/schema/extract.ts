import type { Infer, InferResponse, ObjectDesc } from './descriptor';
import { requestId, stringArray } from './common';

// urls takes 1 to 20 URLs of at most 2048 characters each; the resource checks those limits before sending.
export const ExtractRequestDesc = {
  t: 'object',
  fields: {
    urls: { ...stringArray, required: true },
    mode: { t: 'string', enum: ['standard', 'advanced', 'auto'] },
    query: { t: 'string' },
    max_age_seconds: { t: 'integer' },
    format: { t: 'string', enum: ['markdown', 'text'] },
    timeout: { t: 'integer' },
    include_images: { t: 'boolean' },
    include_videos: { t: 'boolean' },
    include_audio: { t: 'boolean' },
    include_links: {
      t: 'object',
      fields: {
        scope: { t: 'string', enum: ['prefer_internal', 'prefer_external'] },
        max_links: { t: 'integer' },
      },
    },
    // {} means type raw, the HTML as fetched; sanitized removes scripts and script-related content.
    include_html: { t: 'object', fields: { type: { t: 'string', enum: ['raw', 'sanitized'] } } },
    // No fields: {} turns brand detection on.
    include_brand: { t: 'object', fields: {} },
  },
} as const satisfies ObjectDesc;

const media = { t: 'array', items: { t: 'object', fields: { url: { t: 'string' } } } } as const;

// The spec documents null for page_structure and category in prose only; see testdata/known_diffs.json.
const classification = {
  t: 'object',
  nullable: true,
  fields: { primary: { t: 'string' }, secondary: { t: 'string', nullable: true } },
} as const satisfies ObjectDesc;

// #RRGGBB in upper case, or null when it cannot be determined.
const hexColor = { t: 'string', nullable: true } as const;

const brand = {
  t: 'object',
  fields: {
    name: { t: 'string', nullable: true },
    color_scheme: { t: 'string', nullable: true },
    // A data URI when the logo is an inline SVG
    logo: { t: 'object', nullable: true, fields: { url: { t: 'string' } } },
    colors: {
      t: 'object',
      fields: {
        primary: hexColor,
        secondary: hexColor,
        accent: hexColor,
        background: hexColor,
        text: hexColor,
        link: hexColor,
      },
    },
    fonts: {
      t: 'array',
      items: { t: 'object', fields: { family: { t: 'string' }, role: { t: 'string', nullable: true } } },
    },
    confidence: { t: 'object', fields: { overall: { t: 'string' } } },
  },
} as const satisfies ObjectDesc;

const extractResult = {
  t: 'object',
  fields: {
    url: { t: 'string' },
    status: { t: 'string' },
    resolved_mode: { t: 'string' },
    title: { t: 'string', nullable: true },
    full_content: { t: 'string', nullable: true },
    highlights: { t: 'array', items: { t: 'string' }, nullable: true },
    time_published: { t: 'string', nullable: true },
    time_last_crawled: { t: 'string' },
    page_structure: classification,
    category: classification,
    favicon: { t: 'string', nullable: true },
    cover_image: { t: 'object', nullable: true, fields: { url: { t: 'string' } } },
    images: media,
    videos: media,
    audio: media,
    links: {
      t: 'array',
      items: {
        t: 'object',
        fields: { url: { t: 'string' }, anchor_text: { t: 'string' }, is_external: { t: 'boolean' } },
      },
    },
    // Up to 10 MiB per URL; omitted when not asked for or unavailable, with the reason in meta.warning.
    html: { t: 'object', fields: { content: { t: 'string' } } },
    // Omitted when not asked for or when no brand is detected; meta.warning then names the URL.
    brand,
    error_message: { t: 'string' },
  },
} as const satisfies ObjectDesc;

export const ExtractResponseDesc = {
  t: 'object',
  fields: {
    code: { t: 'integer' },
    msg: { t: 'string' },
    request_id: requestId,
    data: { t: 'object', fields: { results: { t: 'array', items: extractResult } } },
    meta: {
      t: 'object',
      fields: {
        usage: {
          t: 'object',
          fields: {
            total_urls: { t: 'integer' },
            successful_urls: { t: 'integer' },
            successful_by_mode: {
              t: 'object',
              fields: { standard_urls: { t: 'integer' }, advanced_urls: { t: 'integer' } },
            },
          },
        },
        latency: { t: 'integer' },
        warning: { t: 'string' },
      },
    },
  },
} as const satisfies ObjectDesc;

export type ExtractParams = Infer<typeof ExtractRequestDesc>;
export type ExtractResponse = InferResponse<typeof ExtractResponseDesc>;
