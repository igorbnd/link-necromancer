import { describe, expect, it } from 'vitest';

import { arraySink, Logger } from './logger.js';
import type { LogRecord } from './logger.js';
import { REDACTED } from './redact.js';

function capture(level?: 'debug' | 'info' | 'warn' | 'error') {
  const records: LogRecord[] = [];
  const logger = new Logger({ sink: arraySink(records), ...(level ? { level } : {}) });
  return { logger, records };
}

describe('Logger', () => {
  it('writes nowhere by default, so the library stays quiet unless asked', () => {
    const logger = new Logger();
    expect(() => logger.error('boom')).not.toThrow();
  });

  it('filters below the configured level', () => {
    const { logger, records } = capture('warn');
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    expect(records.map((r) => r.level)).toEqual(['warn', 'error']);
  });

  it('defaults to info, dropping debug', () => {
    const { logger, records } = capture();
    logger.debug('d');
    logger.info('i');
    expect(records.map((r) => r.level)).toEqual(['info']);
  });

  it('redacts a protected secret from the message', () => {
    const { logger, records } = capture();
    logger.protect('super-secret-key-value');
    logger.info('calling with super-secret-key-value');
    expect(records[0]?.message).not.toContain('super-secret-key-value');
    expect(records[0]?.message).toContain(REDACTED);
  });

  it('redacts sensitive field names in structured fields', () => {
    const { logger, records } = capture();
    logger.info('request', { url: 'https://example.com', apiKey: 'whatever' });
    expect(records[0]?.fields).toEqual({ url: 'https://example.com', apiKey: REDACTED });
  });

  it('redacts a credential-shaped value even when nobody registered it', () => {
    const { logger, records } = capture();
    logger.warn('upstream said tvly-abcdef1234567890 was invalid'); // check-secrets:allow
    expect(records[0]?.message).not.toContain('tvly-abcdef1234567890'); // check-secrets:allow
  });

  it('ignores undefined secrets passed to protect', () => {
    const { logger, records } = capture();
    expect(() => logger.protect(undefined)).not.toThrow();
    logger.info('fine');
    expect(records).toHaveLength(1);
  });

  it('omits fields entirely when none were given', () => {
    const { logger, records } = capture();
    logger.info('plain');
    expect(records[0]?.fields).toBeUndefined();
  });
});
