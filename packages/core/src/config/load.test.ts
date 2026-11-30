import { describe, expect, it } from 'vitest';

import { ConfigError, describeDegradation, findCredentialKeys, resolveConfig } from './load.js';

const MODELS = { classifierModel: 'small/model', verifierModel: 'big/model' };

describe('defaults', () => {
  it('resolves a full config from nothing', () => {
    const { config } = resolveConfig();

    expect(config.probe.maxRedirects).toBe(10);
    expect(config.probe.maxBodyBytes).toBe(512 * 1024);
    expect(config.probe.perHostConcurrency).toBe(2);
    expect(config.probe.perHostMinIntervalMs).toBe(500);
    expect(config.probe.globalConcurrency).toBe(16);
    expect(config.probe.retries).toBe(3);
    expect(config.autopsy.aliveAt).toBe(0.65);
    expect(config.autopsy.driftedBelow).toBe(0.35);
    expect(config.autopsy.thinContentFloorChars).toBe(200);
    expect(config.resurrect.maxCandidates).toBe(5);
    expect(config.verify.confidenceThreshold).toBe(0.85);
    expect(config.deliver.archiveFallback).toBe(true);
    expect(config.extraction.codeComments).toBe(false);
    expect(config.failOn).toEqual([]);
  });

  it('defaults the LLM base URL to Nebius Token Factory when models are given', () => {
    const { config } = resolveConfig({ options: { llm: MODELS } });
    expect(config.llm?.baseUrl).toBe('https://api.tokenfactory.nebius.com/v1/');
  });

  it('leaves the llm block absent by default, which is degraded but valid', () => {
    const { config, degraded } = resolveConfig();
    expect(config.llm).toBeUndefined();
    expect(degraded.llm).toBe(true);
  });
});

describe('precedence', () => {
  it('lets env override the file, and options override env', () => {
    const { config } = resolveConfig({
      file: { verify: { confidenceThreshold: 0.5 }, cacheMode: 'live' },
      env: { NECRO_THRESHOLD: '0.7', NECRO_CACHE_MODE: 'replay' },
      options: { verify: { confidenceThreshold: 0.95 } },
    });

    expect(config.verify.confidenceThreshold).toBe(0.95);
    // Not overridden by options, so env wins over the file.
    expect(config.cacheMode).toBe('replay');
  });

  it('merges nested objects rather than replacing them wholesale', () => {
    const { config } = resolveConfig({
      file: { probe: { retries: 1, timeoutMs: 9000 } },
      options: { probe: { retries: 5 } },
    });

    expect(config.probe.retries).toBe(5);
    expect(config.probe.timeoutMs).toBe(9000);
    expect(config.probe.maxRedirects).toBe(10);
  });

  it('replaces arrays instead of concatenating them', () => {
    const { config } = resolveConfig({
      file: { failOn: ['DRIFTED'] },
      options: { failOn: ['UNRESOLVED'] },
    });
    expect(config.failOn).toEqual(['UNRESOLVED']);
  });

  it('reads failOn from a space- or comma-separated env var', () => {
    expect(resolveConfig({ env: { NECRO_FAIL_ON: 'DRIFTED UNRESOLVED' } }).config.failOn).toEqual([
      'DRIFTED',
      'UNRESOLVED',
    ]);
    expect(resolveConfig({ env: { NECRO_FAIL_ON: 'PARKED,SOFT_404' } }).config.failOn).toEqual([
      'PARKED',
      'SOFT_404',
    ]);
  });

  it('converts the budget env var from seconds to milliseconds', () => {
    const { config } = resolveConfig({ env: { NECRO_BUDGET_SECONDS: '90' } });
    expect(config.limits.budgetMs).toBe(90_000);
  });
});

describe('credentials never come from a config file', () => {
  it.each([
    ['apiKey', { apiKey: 'x' }],
    ['llm.apiKey', { llm: { ...MODELS, apiKey: 'x' } }],
    ['nebius_api_key', { nebius_api_key: 'x' }],
    ['githubToken', { githubToken: 'x' }],
    ['providers.0.secret', { providers: [{ secret: 'x' }] }],
  ])('rejects a config file containing %s', (path, file) => {
    expect(() => resolveConfig({ file })).toThrow(ConfigError);
    try {
      resolveConfig({ file });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).problems.join('\n')).toContain(path);
    }
  });

  it('reports the path but never the value', () => {
    try {
      resolveConfig({ file: { apiKey: 'the-actual-secret-value' } });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect((error as ConfigError).message).not.toContain('the-actual-secret-value');
    }
  });

  it('finds nothing in a clean config', () => {
    expect(findCredentialKeys({ probe: { retries: 2 }, llm: MODELS })).toEqual([]);
  });

  it('reads credentials from the environment only', () => {
    const { credentials } = resolveConfig({
      env: { NEBIUS_API_KEY: 'n-key', TAVILY_API_KEY: 'tv-key', GITHUB_TOKEN: 'gh-key' },
    });
    expect(credentials).toEqual({
      nebiusApiKey: 'n-key',
      tavilyApiKey: 'tv-key',
      githubToken: 'gh-key',
    });
  });

  it('treats an empty env var as absent', () => {
    const { credentials } = resolveConfig({ env: { NEBIUS_API_KEY: '' } });
    expect(credentials.nebiusApiKey).toBeUndefined();
  });
});

describe('validation', () => {
  it('rejects a config file that is not an object', () => {
    expect(() => resolveConfig({ file: 'nope' })).toThrow(/must export an object/);
  });

  it('rejects an out-of-range threshold', () => {
    expect(() => resolveConfig({ options: { verify: { confidenceThreshold: 1.5 } } })).toThrow(
      ConfigError,
    );
  });

  it('rejects a non-numeric number from the environment, naming the variable', () => {
    expect(() => resolveConfig({ env: { NECRO_THRESHOLD: 'high' } })).toThrow(/NECRO_THRESHOLD/);
  });

  it('rejects similarity weights that do not sum to 1', () => {
    expect(() =>
      resolveConfig({
        options: { autopsy: { weights: { shingles: 0.5, title: 0.2, headings: 0.1 } } },
      }),
    ).toThrow(/sum to 1/);
  });

  it('rejects driftedBelow at or above aliveAt, which would leave no ambiguous band', () => {
    expect(() =>
      resolveConfig({ options: { autopsy: { aliveAt: 0.4, driftedBelow: 0.4 } } }),
    ).toThrow(/must be below/);
  });

  it('rejects a threshold that similarity-only verification could reach with no LLM', () => {
    // Requirement 7.7: degraded verification caps its score at aliveAt so it cannot auto-fix.
    // A threshold at or below that cap would let a fix ship with no quoted evidence.
    expect(() =>
      resolveConfig({
        options: { autopsy: { aliveAt: 0.9 }, verify: { confidenceThreshold: 0.8 } },
      }),
    ).toThrow(/without quoted evidence/);
  });

  it('allows that same pairing once an LLM is configured', () => {
    expect(() =>
      resolveConfig({
        options: {
          llm: MODELS,
          autopsy: { aliveAt: 0.9 },
          verify: { confidenceThreshold: 0.8 },
        },
      }),
    ).not.toThrow();
  });

  it('requires both model IDs when an llm block is present', () => {
    expect(() =>
      resolveConfig({ options: { llm: { classifierModel: 'only-one' } as never } }),
    ).toThrow(ConfigError);
  });

  it('lists every problem at once rather than failing on the first', () => {
    try {
      resolveConfig({
        options: {
          verify: { confidenceThreshold: 2 },
          probe: { maxRedirects: -1 },
        },
      });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect((error as ConfigError).problems.length).toBeGreaterThan(1);
    }
  });
});

describe('degraded mode is always described', () => {
  it('explains a missing Nebius key and that no fix will be applied', () => {
    const { degraded } = resolveConfig({ env: { TAVILY_API_KEY: 'tv' }, options: { llm: MODELS } });
    expect(degraded.llm).toBe(true);
    expect(degraded.search).toBe(false);
    expect(degraded.reasons.join(' ')).toMatch(/NEBIUS_API_KEY/);
    expect(degraded.reasons.join(' ')).toMatch(/No fix will be applied automatically/);
  });

  it('explains a missing Tavily key and the narrowed candidate sources', () => {
    const { degraded } = resolveConfig({
      env: { NEBIUS_API_KEY: 'n' },
      options: { llm: MODELS },
    });
    expect(degraded.search).toBe(true);
    expect(degraded.reasons.join(' ')).toMatch(/redirect target and the archive snapshot/);
  });

  it('reports not degraded when both keys and models are present', () => {
    const { degraded } = resolveConfig({
      env: { NEBIUS_API_KEY: 'n', TAVILY_API_KEY: 'tv' },
      options: { llm: MODELS },
    });
    expect(degraded).toEqual({ llm: false, search: false, reasons: [] });
  });

  it('flags a key present but no models configured, which is a config mistake not a missing key', () => {
    const { degraded } = resolveConfig({
      env: { NEBIUS_API_KEY: 'n', TAVILY_API_KEY: 'tv' },
    });
    expect(degraded.llm).toBe(true);
    expect(degraded.reasons.join(' ')).toMatch(/No llm block in config/);
  });

  it('never puts a credential value in a degradation reason', () => {
    const { degraded } = describeDegradationFixture();
    expect(degraded.reasons.join(' ')).not.toContain('n-key');
  });
});

function describeDegradationFixture() {
  const { config, credentials } = resolveConfig({
    env: { NEBIUS_API_KEY: 'n-key' },
  });
  return { degraded: describeDegradation(config, credentials) };
}
