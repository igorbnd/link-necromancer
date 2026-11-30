import { describe, expect, it } from 'vitest';

import { REDACTED, Redactor } from './redact.js';

describe('Redactor.text', () => {
  it('redacts a registered literal anywhere it appears', () => {
    const r = new Redactor();
    r.add('super-secret-value-123');

    const out = r.text('calling api with super-secret-value-123 as the key');
    expect(out).not.toContain('super-secret-value-123');
    expect(out).toContain(REDACTED);
  });

  it('ignores short literals, which would mangle ordinary text', () => {
    const r = new Redactor();
    r.add('abc');
    expect(r.text('abcdef is fine')).toBe('abcdef is fine');
  });

  it('redacts the longer of two overlapping secrets completely', () => {
    const r = new Redactor();
    r.add('secret-value');
    r.add('secret-value-extended');
    // Registered shortest-first; redaction must still not leave "-extended" dangling.
    expect(r.text('token=secret-value-extended')).not.toContain('extended');
  });

  // These are deliberately credential-shaped fixtures, not real keys. The repository secret
  // scanner is told so per line; see scripts/hooks/check-secrets.sh.
  it.each([
    ['tavily key', 'tvly-abcdef1234567890'], // check-secrets:allow
    ['github token', 'ghp_abcdefghijklmnopqrstuvwxyz0123'], // check-secrets:allow
    ['jwt', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig'], // check-secrets:allow
  ])('redacts a %s by shape with no registration', (_label, secret) => {
    const r = new Redactor();
    const out = r.text(`value is ${secret} ok`);
    expect(out).not.toContain(secret);
    expect(out).toContain(REDACTED);
  });

  it('redacts a bearer header', () => {
    const r = new Redactor();
    const out = r.text('Authorization: Bearer abcdef1234567890xyz'); // check-secrets:allow
    expect(out).not.toContain('abcdef1234567890xyz');
  });

  it('redacts a private key block including its body', () => {
    const r = new Redactor();
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIBOgIBAAJBAKj\n-----END PRIVATE KEY-----';
    expect(r.text(pem)).toBe(REDACTED);
  });

  it('redacts a value by its key name even when the value looks ordinary', () => {
    const r = new Redactor();
    expect(r.text('api_key=plainlookingvalue')).not.toContain('plainlookingvalue');
    expect(r.text('NEBIUS_API_KEY: abcdefghijkl')).not.toContain('abcdefghijkl');
  });

  it('leaves text with no credentials untouched', () => {
    const r = new Redactor();
    const input = 'Scanned 42 links in docs/setup.md and found 3 dead ones.';
    expect(r.text(input)).toBe(input);
  });
});

describe('Redactor.value', () => {
  it('replaces any sensitive-looking key outright', () => {
    const r = new Redactor();
    const out = r.value({ apiKey: 'anything', nested: { authToken: 'x' }, keep: 'visible' });
    expect(out).toEqual({ apiKey: REDACTED, nested: { authToken: REDACTED }, keep: 'visible' });
  });

  it('walks arrays', () => {
    const r = new Redactor();
    r.add('leaked-secret-value');
    expect(r.value(['ok', 'leaked-secret-value'])).toEqual(['ok', REDACTED]);
  });

  it('redacts an Error message and stack without losing the name', () => {
    const r = new Redactor();
    r.add('leaked-secret-value');
    const out = r.value(new Error('failed with leaked-secret-value')) as Record<string, unknown>;
    expect(out.name).toBe('Error');
    expect(out.message).not.toContain('leaked-secret-value');
  });

  it('survives a cycle instead of overflowing the stack', () => {
    const r = new Redactor();
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    expect(r.value(cyclic)).toEqual({ a: 1, self: '[circular]' });
  });

  it('passes primitives through', () => {
    const r = new Redactor();
    expect(r.value(7)).toBe(7);
    expect(r.value(null)).toBe(null);
    expect(r.value(true)).toBe(true);
  });
});
