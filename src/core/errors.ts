// instanceof breaks across duplicated modules (one ESM copy, one CJS copy), so identify errors by a global Symbol marker.
const OCTEN_ERROR_MARK = Symbol.for('octen.error');

// Literal names: consumers' bundlers rename classes when minifying, so new.target.name is unreliable.
function setName(cls: { prototype: Error }, name: string): void {
  Object.defineProperty(cls.prototype, 'name', { value: name, writable: true, configurable: true });
}

export class OctenError extends Error {
  static {
    setName(this, 'OctenError');
  }

  constructor(message?: string, options?: { cause?: unknown }) {
    super(message, options);
  }
}
Object.defineProperty(OctenError.prototype, OCTEN_ERROR_MARK, { value: true });

export function isOctenError(x: unknown): x is OctenError {
  return typeof x === 'object' && x !== null && (x as Record<symbol, unknown>)[OCTEN_ERROR_MARK] === true;
}

export type APIErrorInit = {
  status: number;
  code: number | null;
  message: string;
  requestId: string | null;
  body: unknown;
};

// A Monitor create or update body carries a new webhook signing secret; an error built from it
// must not keep the secret, since errors end up in logs.
const WEBHOOK_SECRET = /octen_whsec_[0-9A-Za-z]+/g;

function leaf(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(WEBHOOK_SECRET, 'octen_whsec_***');
  if (Array.isArray(value)) return [];
  if (value !== null && typeof value === 'object') return {};
  return value;
}

// Iterative, so a deeply nested error body can't turn into a RangeError that hides the API error;
// objects already copied are reused, so a cyclic body built by hand terminates.
function redactSecrets(value: unknown): unknown {
  const top = leaf(value);
  const copies = new Map<object, unknown>();
  const stack: Array<[unknown, unknown]> = [[value, top]];
  if (value !== null && typeof value === 'object') copies.set(value, top);
  while (stack.length > 0) {
    const [src, dst] = stack.pop() as [unknown, unknown];
    if (src === null || typeof src !== 'object') continue;
    for (const [key, item] of Object.entries(src)) {
      const isObject = item !== null && typeof item === 'object';
      const seen = isObject && copies.has(item);
      const copy = seen ? copies.get(item) : leaf(item);
      if (Array.isArray(dst)) dst.push(copy);
      // defineProperty keeps a literal "__proto__" key as an own property.
      else Object.defineProperty(dst, leaf(key) as string, { value: copy, enumerable: true, writable: true, configurable: true });
      if (isObject && !seen) {
        copies.set(item, copy);
        stack.push([item, copy]);
      }
    }
  }
  return top;
}

export class OctenAPIError extends OctenError {
  static {
    setName(this, 'OctenAPIError');
  }

  readonly status: number;
  readonly code: number | null;
  readonly requestId: string | null;
  /** The response body (parsed JSON, else the raw text), with any webhook signing secret masked. */
  readonly body: unknown;

  constructor(init: APIErrorInit) {
    super(redactSecrets(init.message) as string);
    this.status = init.status;
    this.code = init.code;
    this.requestId = init.requestId;
    this.body = redactSecrets(init.body);
  }
}

export class OctenAuthenticationError extends OctenAPIError {
  static {
    setName(this, 'OctenAuthenticationError');
  }
}
export class OctenPermissionDeniedError extends OctenAPIError {
  static {
    setName(this, 'OctenPermissionDeniedError');
  }
}
export class OctenBadRequestError extends OctenAPIError {
  static {
    setName(this, 'OctenBadRequestError');
  }
}
export class OctenServerError extends OctenAPIError {
  static {
    setName(this, 'OctenServerError');
  }
}

export class OctenRateLimitError extends OctenAPIError {
  static {
    setName(this, 'OctenRateLimitError');
  }

  // Seconds; null when the response has no Retry-After or it cannot be parsed.
  readonly retryAfter: number | null;

  constructor(init: APIErrorInit & { retryAfter: number | null }) {
    super(init);
    this.retryAfter = init.retryAfter;
  }
}

export class OctenTimeoutError extends OctenError {
  static {
    setName(this, 'OctenTimeoutError');
  }

  constructor(message = 'Request timed out.', options?: { cause?: unknown }) {
    super(message, options);
  }
}

export class OctenConnectionError extends OctenError {
  static {
    setName(this, 'OctenConnectionError');
  }

  constructor(message = 'Connection error.', options?: { cause?: unknown }) {
    super(message, options);
  }
}

export class OctenAbortError extends OctenError {
  static {
    setName(this, 'OctenAbortError');
  }

  constructor(message = 'Request was aborted.', options?: { cause?: unknown }) {
    super(message, options);
  }
}

/** A Monitor webhook request failed signature or timestamp verification; reject it. */
export class OctenWebhookVerificationError extends OctenError {
  static {
    setName(this, 'OctenWebhookVerificationError');
  }

  constructor(message = 'Webhook verification failed.', options?: { cause?: unknown }) {
    super(message, options);
  }
}

export class OctenValidationError extends OctenError {
  static {
    setName(this, 'OctenValidationError');
  }

  readonly field: string;

  constructor(field: string, message?: string) {
    super(message ?? `Invalid value for "${field}".`);
    this.field = field;
  }
}
