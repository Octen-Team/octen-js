// Every TypeScript block in README.md, one function per block so names do not clash.
// test/readmeExamples.test.ts checks that the README and this file stay in step.

import { generateText, stepCountIs, streamText } from 'ai';
import { anthropic } from '@ai-sdk/anthropic';
import {
  octenBroadSearch,
  octenDesignSearch,
  octenExtract,
  octenImageSearch,
  octenNewsSearch,
  octenPlaceSearch,
  octenSearchAgent,
  octenWebSearch,
  octenWebSearchPremier,
} from '@octen.ai/ai-sdk-tools';
import { Octen, OctenAPIError, isOctenError } from '@octen.ai/sdk';

// Stand-ins for the app's own code that the Search Agent examples call.
declare const conversationId: string;
declare function saveAgentTask(row: { taskId: string; toolCallId: string; conversationId: string }): Promise<void>;
declare function waitUntil(promise: Promise<unknown>): void;

export async function quickStart(): Promise<void> {
  const { text } = await generateText({
    model: anthropic('claude-opus-5-5'),
    tools: { webSearch: octenWebSearch() },
    stopWhen: stepCountIs(5),
    prompt: 'What changed in the latest Node.js LTS release? Cite your sources.',
  });
  console.log(text);
}

export async function premierSettings(): Promise<void> {
  // The model still only writes the query and may pick a time range; the rest is fixed here.
  const premier = octenWebSearchPremier({
    defaults: { count: 3, result_type: 'dynamic', include_domains: ['nature.com', 'science.org'] },
  });
}

export async function resultTypeSettings(): Promise<void> {
  const web = octenWebSearch({ defaults: { count: 5, result_type: 'dynamic' } });

  const broad = octenBroadSearch({
    defaults: { search_options: { result_type: 'dynamic', highlight: { enable: true, max_tokens: 300 } } },
  });
}

export async function userLocationSettings(): Promise<void> {
  const web = octenWebSearch({
    defaults: { user_location: { type: 'approximate', city: 'San Francisco', region: 'California', country: 'US' } },
  });

  const broad = octenBroadSearch({
    defaults: {
      search_options: { user_location: { type: 'approximate', country: 'US' }, highlight: { enable: true, max_tokens: 300 } },
    },
  });

  const images = octenImageSearch({ userLocation: { city: 'San Francisco', country: 'US' } });
}

export async function extractTool(): Promise<void> {
  // The model finds pages with web search, then reads up to three of them per call.
  const { text: summary } = await generateText({
    model: anthropic('claude-opus-5-5'),
    tools: {
      webSearch: octenWebSearch(),
      readPages: octenExtract({ maxUrls: 3, maxAgeSeconds: 3600, includeLinks: { maxLinks: 20 } }),
    },
    stopWhen: stepCountIs(8),
    prompt: 'Read the latest Node.js release announcement and list its three biggest changes.',
  });
  console.log(summary);
}

export async function imageSearchTool(): Promise<void> {
  // Up to eight images per call, from Wikimedia only; the model writes a query or passes an image URL.
  const { text: gallery } = await generateText({
    model: anthropic('claude-opus-5-5'),
    tools: { imageSearch: octenImageSearch({ count: 8, includeDomains: ['wikimedia.org'] }) },
    stopWhen: stepCountIs(5),
    prompt: 'Find three photos of the Golden Gate Bridge at sunset and list each image URL with its source page.',
  });
  console.log(gallery);
}

export async function designSearchTool(): Promise<void> {
  // Ten references per call with shorter code snippets, and no web results.
  const { text: ideas } = await generateText({
    model: anthropic('claude-opus-5-5'),
    tools: {
      designSearch: octenDesignSearch({ images: { count: 10, snippet: { maxTokens: 1000 } }, webSearch: { enable: false } }),
    },
    stopWhen: stepCountIs(5),
    prompt: 'Find pricing sections of SaaS landing pages and describe the three most common layouts.',
  });
  console.log(ideas);
}

export async function searchAgentTool(): Promise<void> {
  // One call waits up to 180 s; a longer task comes back with a task_id the model uses to keep waiting.
  const { text: report } = await generateText({
    model: anthropic('claude-opus-5-5'),
    tools: { research: octenSearchAgent({ tier: 'medium' }) },
    stopWhen: stepCountIs(6),
    prompt: 'Compare the battery warranties of the three best-selling electric cars in Europe this year. Cite your sources.',
  });
  console.log(report);
}

export async function searchAgentJsonSchema(): Promise<void> {
  // The answer is a JSON string that matches the schema; parse it after the call.
  const laureates = octenSearchAgent({
    maxWaitSeconds: 120,
    responseFormat: {
      type: 'json_schema',
      schema: {
        type: 'object',
        properties: { laureates: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } } } } },
        required: ['laureates'],
      },
    },
  });
}

export async function searchAgentTaskCreated(): Promise<void> {
  // Inside your request handler. saveAgentTask is your own database write; waitUntil comes from your
  // platform (for example @vercel/functions) and keeps the function alive until the write finishes.
  const research = octenSearchAgent({
    tier: 'medium',
    onTaskCreated: (taskId, { toolCallId }) => {
      waitUntil(saveAgentTask({ taskId, toolCallId, conversationId }).catch((err) => console.error('Saving the task id failed', err)));
    },
  });
}

export async function optionsAndPrecedence(): Promise<void> {
  // Reuse one client for several tools. `client` cannot be combined with apiKey, baseURL, timeout or maxRetries.
  const client = new Octen({ apiKey: process.env.OCTEN_API_KEY, timeout: 20_000 });

  const tools = {
    webSearch: octenWebSearch({
      client,
      description: 'Search the web for documentation and release notes.',
      defaults: { count: 8, include_domains: ['nodejs.org', 'github.com'] },
    }),
    // The model can no longer choose a time range: it is pinned to one week.
    newsSearch: octenNewsSearch({ client, defaults: { time_range: 'week' } }),
    // Pin the search area so the model only has to write the query.
    placeSearch: octenPlaceSearch({
      client,
      defaults: { latitude: 35.6595, longitude: 139.7005, radius: 2000 },
    }),
  };

  // Without `client`, the tool builds its own client from these four options.
  const lowLevel = octenWebSearch({ apiKey: 'sk-...', baseURL: 'https://api.octen.ai', timeout: 15_000, maxRetries: 1 });
}

export async function topLevelMerge(): Promise<void> {
  // The tool's default is highlight: { enable: true, max_tokens: 300 }.
  // Your object replaces it entirely, so the request carries only the fields you set here.
  const longerHighlights = octenWebSearch({ defaults: { highlight: { enable: true, max_tokens: 600 } } });

  // Broad Search takes its highlight option under search_options, which is replaced as a whole too.
  const broad = octenBroadSearch({
    defaults: { search_options: { count: 3, highlight: { enable: true, max_tokens: 300 } } },
  });
}

export async function describeError(): Promise<void> {
  // Use this wherever you catch an error that came out of a tool call.
  function describeError(err: unknown): string {
    if (isOctenError(err) && 'status' in err) {
      const api = err as OctenAPIError;
      return `Octen API error ${api.status} (request ${api.requestId}): ${api.message}`;
    }
    if (isOctenError(err)) {
      return `${err.name}: ${err.message}`; // timeout, connection, abort or validation error
    }
    throw err;
  }
}

export async function cancellation(): Promise<void> {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20_000);

  try {
    await generateText({
      model: anthropic('claude-opus-5-5'),
      tools: { webSearch: octenWebSearch() },
      stopWhen: stepCountIs(5),
      abortSignal: controller.signal,
      prompt: 'Summarize this week in open-source AI.',
    });
  } catch (err) {
    // The rejection is the signal's AbortError, not the tool's OctenAbortError.
    if (err instanceof Error && err.name === 'AbortError') console.log('Cancelled.');
    else throw err;
  }
}

export async function streamCancellation(): Promise<void> {
  const streamController = new AbortController();

  const result = streamText({
    model: anthropic('claude-opus-5-5'),
    tools: { webSearch: octenWebSearch() },
    stopWhen: stepCountIs(5),
    abortSignal: streamController.signal,
    prompt: 'Summarize this week in open-source AI.',
  });
  for await (const chunk of result.textStream) process.stdout.write(chunk);
}

export async function toolErrors(): Promise<void> {
  const result = await generateText({
    model: anthropic('claude-opus-5-5'),
    tools: { webSearch: octenWebSearch() },
    stopWhen: stepCountIs(5),
    prompt: 'What changed in the latest Node.js LTS release?',
  });
  for (const part of result.steps.flatMap((step) => step.content)) {
    if (part.type === 'tool-error' && isOctenError(part.error)) {
      const err = part.error as OctenAPIError;
      const api = 'status' in err ? ` (status ${err.status}, request ${err.requestId})` : '';
      console.error(`${part.toolName} failed: ${err.name}: ${err.message}${api}`);
    }
  }
}

export async function noRetries(): Promise<void> {
  // No automatic retries: a rate limit or timeout surfaces as an error instead of a second billed request.
  const strict = octenWebSearch({ maxRetries: 0 });
}
