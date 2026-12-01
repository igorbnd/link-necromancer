/**
 * `Llm` over any OpenAI-compatible API, by default Nebius Token Factory (tasks 10.1 to 10.4).
 *
 * - Model IDs come from config and are checked against `GET /v1/models` on first use. A wrong ID
 *   fails with the list of available ones (requirement 10.4); no model ID is hardcoded.
 * - Structured output asks for a strict `json_schema` first. A provider that rejects
 *   `response_format` gets `json_object` instead, validated with Zod, with a repair retry on
 *   malformed output (requirements 7.1 and 7.6).
 * - Malformed output after the retries throws `MalformedResponseError`. The verify stage turns
 *   that into an unverified candidate, never into a fix.
 *
 * The API key is read by the caller from the environment and passed in. It is never logged and
 * never appears in an error message from this module.
 */
import OpenAI from 'openai';
import type { z } from 'zod';
import { z as zod } from 'zod';
import type { ResolvedConfig } from '../config/schema.js';
import { classifyMessages, ClassifySchema, LABEL_MAP } from '../autopsy/classify.js';
import { verifyMessages, VerifySchema, type ChatMessage } from '../verify/prompt.js';
import type { ClassifyInput, ClassifyOutput, Llm, VerifyInput, VerifyOutput } from './types.js';

export class ModelValidationError extends Error {
  readonly available: readonly string[];
  constructor(missing: readonly string[], available: readonly string[]) {
    super(
      `Model ID not found: ${missing.join(', ')}.\n` +
        `Available models (${available.length}):\n  ${available.join('\n  ')}\n` +
        'Set llm.classifierModel and llm.verifierModel to IDs from this list.',
    );
    this.name = 'ModelValidationError';
    this.available = available;
  }
}

export class MalformedResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MalformedResponseError';
  }
}

export interface OpenAiLlmOptions {
  readonly apiKey: string;
  readonly config: NonNullable<ResolvedConfig['llm']>;
  readonly verify: Pick<ResolvedConfig['verify'], 'repairRetries'>;
  /** Injected for tests and for Workers. */
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

type ResponseFormat =
  | {
      type: 'json_schema';
      json_schema: { name: string; strict: true; schema: Record<string, unknown> };
    }
  | { type: 'json_object' };

export function createOpenAiLlm(o: OpenAiLlmOptions): Llm {
  const client = new OpenAI({
    apiKey: o.apiKey,
    baseURL: o.config.baseUrl,
    timeout: o.config.timeoutMs,
    maxRetries: 2,
    ...(o.fetch ? { fetch: o.fetch as unknown as typeof fetch } : {}),
  });

  async function listModels(): Promise<string[]> {
    const ids: string[] = [];
    for await (const m of client.models.list()) ids.push(m.id);
    return ids.sort();
  }

  let validated: Promise<void> | undefined;
  function ensureModels(): Promise<void> {
    if (!o.config.validateModels) return Promise.resolve();
    validated ??= (async () => {
      const available = await listModels();
      const missing = [o.config.classifierModel, o.config.verifierModel].filter(
        (id) => !available.includes(id),
      );
      if (missing.length > 0) throw new ModelValidationError([...new Set(missing)], available);
    })();
    // A failed validation must not be cached as success, and must not poison later calls.
    validated.catch(() => {
      validated = undefined;
    });
    return validated;
  }

  /** Once a provider rejects json_schema we stop asking for it. */
  let schemaSupported = true;

  async function complete(
    model: string,
    messages: readonly ChatMessage[],
    format: ResponseFormat,
  ): Promise<string> {
    const res = await client.chat.completions.create({
      model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: 0,
      response_format: format,
    });
    return res.choices[0]?.message.content ?? '';
  }

  function isFormatRejection(err: unknown): boolean {
    const status = (err as { status?: number } | null)?.status;
    return status === 400 || status === 422;
  }

  async function json<S extends z.ZodType>(
    model: string,
    name: string,
    schema: S,
    messages: ChatMessage[],
  ): Promise<z.output<S>> {
    await ensureModels();
    const jsonSchema = zod.toJSONSchema(schema) as Record<string, unknown>;
    delete jsonSchema['$schema'];
    let convo = [...messages];
    let format: ResponseFormat = schemaSupported
      ? { type: 'json_schema', json_schema: { name, strict: true, schema: jsonSchema } }
      : { type: 'json_object' };
    let lastProblem = 'empty response';

    for (let attempt = 0; attempt <= o.verify.repairRetries; attempt++) {
      let content: string;
      try {
        content = await complete(model, convo, format);
      } catch (err) {
        if (format.type === 'json_schema' && isFormatRejection(err)) {
          schemaSupported = false;
          format = { type: 'json_object' };
          // json_object mode needs the shape spelled out in the prompt.
          convo = [
            ...convo.slice(0, 1).map((m) => ({
              ...m,
              content: `${m.content}\n\nReply with a JSON object matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`,
            })),
            ...convo.slice(1),
          ];
          content = await complete(model, convo, format);
        } else throw err;
      }

      try {
        const parsed = schema.safeParse(JSON.parse(stripFence(content)));
        if (parsed.success) return parsed.data;
        lastProblem = parsed.error.issues
          .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
          .join('; ');
      } catch {
        lastProblem = 'not valid JSON';
      }
      convo = [
        ...convo,
        { role: 'assistant', content },
        {
          role: 'user',
          content: `Your reply was rejected (${lastProblem}). Reply again with only a JSON object that matches the schema exactly.`,
        },
      ];
    }
    throw new MalformedResponseError(`Model returned an unusable response: ${lastProblem}`);
  }

  return {
    listModels,
    ensureReady: ensureModels,

    async classify(input: ClassifyInput): Promise<ClassifyOutput> {
      const out = await json(
        o.config.classifierModel,
        'classification',
        ClassifySchema,
        classifyMessages(input),
      );
      return { label: LABEL_MAP[out.label], reason: out.reason };
    },

    async verify(input: VerifyInput): Promise<VerifyOutput> {
      const out = await json(
        o.config.verifierModel,
        'verification',
        VerifySchema,
        verifyMessages(input),
      );
      return {
        matchScore: out.match_score,
        reason: out.reason,
        oldQuote: out.old_quote,
        newQuote: out.new_quote,
        sameTopicDifferentContent: out.same_topic_different_content,
        ...(out.anchor_suggestion ? { anchorSuggestion: out.anchor_suggestion } : {}),
      };
    },
  };
}

/** Some providers wrap JSON in a markdown fence even in json_object mode. */
function stripFence(s: string): string {
  const m = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(s);
  return m ? (m[1] as string) : s;
}
