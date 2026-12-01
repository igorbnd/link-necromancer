/* eslint-disable @typescript-eslint/require-await -- fake fetch is async by contract */
import { describe, expect, it } from 'vitest';
import { NecroConfig } from '../config/schema.js';
import { createOpenAiLlm, MalformedResponseError, ModelValidationError } from './llm-openai.js';
import type { PageDigest } from './types.js';

const MODELS = ['big/verifier-v1', 'small/classifier-v1', 'other/model'];
const llmCfg = { classifierModel: 'small/classifier-v1', verifierModel: 'big/verifier-v1' };
const config = NecroConfig.parse({ llm: llmCfg }).llm!;
const verifyCfg = { repairRetries: 1 };

interface Sent {
  path: string;
  body?: Record<string, unknown>;
  auth?: string | null;
}

/** A fake OpenAI endpoint. `replies` are consumed per chat completion, in order. */
function server(replies: (string | { status: number; message?: string })[], models = MODELS) {
  const sent: Sent[] = [];
  let i = 0;
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const path = new URL(url).pathname;
    const headers = new Headers(init.headers);
    sent.push({
      path,
      ...(typeof init.body === 'string'
        ? { body: JSON.parse(init.body) as Record<string, unknown> }
        : {}),
      auth: headers.get('authorization'),
    });
    if (path.endsWith('/models')) {
      return Response.json({
        object: 'list',
        data: models.map((id) => ({ id, object: 'model', created: 0, owned_by: 'x' })),
      });
    }
    const reply = replies[Math.min(i++, replies.length - 1)]!;
    if (typeof reply !== 'string') {
      return Response.json(
        { error: { message: reply.message ?? 'bad', type: 'invalid_request_error' } },
        { status: reply.status },
      );
    }
    return Response.json({
      id: 'c1',
      object: 'chat.completion',
      created: 0,
      model: 'm',
      choices: [
        { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: reply } },
      ],
    });
  };
  const chats = () => sent.filter((s) => s.path.endsWith('/chat/completions'));
  return { fetch, sent, chats };
}

const make = (s: ReturnType<typeof server>, over = {}) =>
  createOpenAiLlm({
    apiKey: 'sk-test-secret-123',
    config: { ...config, ...over },
    verify: verifyCfg,
    fetch: s.fetch,
  });

const digest = (url: string): PageDigest => ({
  url,
  title: 'T',
  headings: ['H'],
  excerpt: 'Some page text for the model to read.',
});
const verifyInput = {
  linkText: 'API',
  original: digest('https://old.example/a'),
  candidate: digest('https://new.example/a'),
};
const goodVerify = JSON.stringify({
  match_score: 0.93,
  reason: 'Same reference, new path.',
  old_quote: 'Every function is stable across minor versions',
  new_quote: 'Every function is stable across minor versions',
  same_topic_different_content: false,
  anchor_suggestion: null,
});

describe('listModels and model validation', () => {
  it('lists model IDs sorted', async () => {
    expect(await make(server([])).listModels()).toEqual([...MODELS].sort());
  });

  it('fails on first use naming the missing ID and listing the available ones', async () => {
    const s = server([goodVerify]);
    const llm = make(s, { verifierModel: 'nope/model' });
    const err = await llm.verify(verifyInput).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelValidationError);
    expect((err as Error).message).toContain('nope/model');
    for (const id of MODELS) expect((err as Error).message).toContain(id);
    expect(s.chats()).toHaveLength(0);
  });

  it('validates once, not per call', async () => {
    const s = server([goodVerify]);
    const llm = make(s);
    await llm.verify(verifyInput);
    await llm.verify(verifyInput);
    expect(s.sent.filter((x) => x.path.endsWith('/models'))).toHaveLength(1);
  });

  it('skips validation when disabled', async () => {
    const s = server([goodVerify]);
    await make(s, { validateModels: false }).verify(verifyInput);
    expect(s.sent.some((x) => x.path.endsWith('/models'))).toBe(false);
  });

  it('sends the key as a bearer token', async () => {
    const s = server([goodVerify]);
    await make(s).verify(verifyInput);
    expect(s.sent.every((x) => x.auth === 'Bearer sk-test-secret-123')).toBe(true);
  });
});

describe('verify', () => {
  it('maps the wire answer to VerifyOutput, using the verifier model and a strict schema', async () => {
    const s = server([goodVerify]);
    const out = await make(s).verify(verifyInput);
    expect(out).toEqual({
      matchScore: 0.93,
      reason: 'Same reference, new path.',
      oldQuote: 'Every function is stable across minor versions',
      newQuote: 'Every function is stable across minor versions',
      sameTopicDifferentContent: false,
    });
    const body = s.chats()[0]!.body!;
    expect(body.model).toBe('big/verifier-v1');
    expect(body.temperature).toBe(0);
    const rf = body.response_format as {
      type: string;
      json_schema: {
        strict: boolean;
        schema: { required: string[]; additionalProperties: boolean };
      };
    };
    expect(rf.type).toBe('json_schema');
    expect(rf.json_schema.strict).toBe(true);
    expect(rf.json_schema.schema.additionalProperties).toBe(false);
    expect(rf.json_schema.schema.required).toContain('anchor_suggestion');
  });

  it('puts the link text, fragment and both pages in the prompt, and asks for rejection', async () => {
    const s = server([goodVerify]);
    await make(s).verify({ ...verifyInput, fragment: 'legacy-options' });
    const msgs = s.chats()[0]!.body!.messages as { role: string; content: string }[];
    expect(msgs[0]!.content).toMatch(/reason to REJECT/);
    expect(msgs[0]!.content).toMatch(/VERBATIM/);
    expect(msgs[1]!.content).toContain('"API"');
    expect(msgs[1]!.content).toContain('#legacy-options');
    expect(msgs[1]!.content).toContain('https://old.example/a');
    expect(msgs[1]!.content).toContain('https://new.example/a');
  });

  it('returns an anchor suggestion when present', async () => {
    const wire = JSON.stringify({
      ...JSON.parse(goodVerify),
      anchor_suggestion: 'Deprecated options',
    });
    expect((await make(server([wire])).verify(verifyInput)).anchorSuggestion).toBe(
      'Deprecated options',
    );
  });

  it('repairs malformed JSON once, telling the model what was wrong', async () => {
    const s = server(['Sure! Here you go: {oops', goodVerify]);
    const out = await make(s).verify(verifyInput);
    expect(out.matchScore).toBe(0.93);
    expect(s.chats()).toHaveLength(2);
    const msgs = s.chats()[1]!.body!.messages as { role: string; content: string }[];
    expect(msgs.at(-1)!.content).toMatch(/rejected \(not valid JSON\)/);
    expect(msgs.at(-2)).toMatchObject({ role: 'assistant', content: 'Sure! Here you go: {oops' });
  });

  it('repairs a schema violation, naming the field', async () => {
    const bad = JSON.stringify({ ...JSON.parse(goodVerify), match_score: 7 });
    const s = server([bad, goodVerify]);
    await make(s).verify(verifyInput);
    expect((s.chats()[1]!.body!.messages as { content: string }[]).at(-1)!.content).toMatch(
      /match_score/,
    );
  });

  it('throws MalformedResponseError after the repair retry also fails', async () => {
    const s = server(['nope', 'still nope']);
    await expect(make(s).verify(verifyInput)).rejects.toBeInstanceOf(MalformedResponseError);
    expect(s.chats()).toHaveLength(2);
  });

  it('rejects a quote that is too short', async () => {
    const short = JSON.stringify({ ...JSON.parse(goodVerify), old_quote: 'too short' });
    await expect(make(server([short, short])).verify(verifyInput)).rejects.toBeInstanceOf(
      MalformedResponseError,
    );
  });

  it('accepts JSON wrapped in a code fence', async () => {
    const out = await make(server(['```json\n' + goodVerify + '\n```'])).verify(verifyInput);
    expect(out.matchScore).toBe(0.93);
  });

  it('falls back to json_object when json_schema is rejected, and remembers', async () => {
    const s = server([
      { status: 400, message: 'response_format json_schema unsupported' },
      goodVerify,
      goodVerify,
    ]);
    const llm = make(s);
    expect((await llm.verify(verifyInput)).matchScore).toBe(0.93);
    const formats = s.chats().map((c) => (c.body!.response_format as { type: string }).type);
    expect(formats).toEqual(['json_schema', 'json_object']);
    const sys = (s.chats()[1]!.body!.messages as { content: string }[])[0]!.content;
    expect(sys).toContain('JSON Schema');
    await llm.verify(verifyInput);
    expect(s.chats().at(-1)!.body!.response_format).toEqual({ type: 'json_object' });
    expect(s.chats()).toHaveLength(3);
  });

  it('does not put the API key in errors', async () => {
    const s = server([{ status: 401, message: 'Incorrect API key provided' }]);
    const err = await make(s)
      .verify(verifyInput)
      .catch((e: unknown) => e as Error);
    expect(String((err as Error).message)).not.toContain('sk-test-secret-123');
  });
});

describe('classify', () => {
  const input = {
    archived: digest('https://old.example/a'),
    live: digest('https://old.example/a'),
  };
  it.each([
    ['same_content', 'same'],
    ['different_content', 'drifted'],
    ['error_page', 'soft_404'],
    ['parked', 'parked'],
    ['unclear', 'unclear'],
  ])('maps %s to %s using the classifier model', async (wire, label) => {
    const s = server([JSON.stringify({ label: wire, reason: 'because' })]);
    expect(await make(s).classify(input)).toEqual({ label, reason: 'because' });
    expect(s.chats()[0]!.body!.model).toBe('small/classifier-v1');
  });

  it('rejects a label outside the five', async () => {
    const bad = JSON.stringify({ label: 'maybe', reason: 'x' });
    await expect(make(server([bad, bad])).classify(input)).rejects.toBeInstanceOf(
      MalformedResponseError,
    );
  });
});
