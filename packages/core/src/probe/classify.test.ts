import { describe, expect, it } from 'vitest';
import type { NetworkErrorKind } from '../model/types.js';
import { classifyError } from './classify.js';

const coded = (code: string, name = 'Error'): Error =>
  Object.assign(new Error(`failed ${code}`), { code, name });
/** How undici surfaces failures: a generic TypeError whose cause holds the code. */
const wrapped = (code: string): TypeError => new TypeError('fetch failed', { cause: coded(code) });

const rows: [string, unknown, NetworkErrorKind][] = [
  ['ENOTFOUND', wrapped('ENOTFOUND'), 'dns'],
  ['EAI_AGAIN', wrapped('EAI_AGAIN'), 'dns'],
  ['EAI_NODATA', wrapped('EAI_NODATA'), 'dns'],
  ['CERT_HAS_EXPIRED', wrapped('CERT_HAS_EXPIRED'), 'tls'],
  ['CERT_UNTRUSTED prefix', wrapped('CERT_UNTRUSTED'), 'tls'],
  ['ERR_TLS_CERT_ALTNAME_INVALID', wrapped('ERR_TLS_CERT_ALTNAME_INVALID'), 'tls'],
  ['ERR_SSL_WRONG_VERSION_NUMBER', wrapped('ERR_SSL_WRONG_VERSION_NUMBER'), 'tls'],
  ['EPROTO', wrapped('EPROTO'), 'tls'],
  ['DEPTH_ZERO_SELF_SIGNED_CERT', wrapped('DEPTH_ZERO_SELF_SIGNED_CERT'), 'tls'],
  ['UND_ERR_HEADERS_TIMEOUT', wrapped('UND_ERR_HEADERS_TIMEOUT'), 'timeout'],
  ['UND_ERR_BODY_TIMEOUT', wrapped('UND_ERR_BODY_TIMEOUT'), 'timeout'],
  ['UND_ERR_CONNECT_TIMEOUT', wrapped('UND_ERR_CONNECT_TIMEOUT'), 'timeout'],
  ['ETIMEDOUT', wrapped('ETIMEDOUT'), 'timeout'],
  ['TimeoutError by name', Object.assign(new Error('x'), { name: 'TimeoutError' }), 'timeout'],
  ['ECONNRESET', wrapped('ECONNRESET'), 'connection-reset'],
  ['ECONNREFUSED', wrapped('ECONNREFUSED'), 'connection-reset'],
  ['UND_ERR_SOCKET', wrapped('UND_ERR_SOCKET'), 'connection-reset'],
  ['ERR_TOO_MANY_REDIRECTS', coded('ERR_TOO_MANY_REDIRECTS'), 'too-many-redirects'],
  ['unknown code', wrapped('EWHATEVER'), 'other'],
  ['plain error', new Error('boom'), 'other'],
  ['non-error value', 'oops', 'other'],
  ['undefined', undefined, 'other'],
  // Workers expose no codes, only messages.
  ['message: getaddrinfo', new Error('getaddrinfo ENOTFOUND x.invalid'), 'dns'],
  ['message: certificate', new Error('unable to verify the first certificate'), 'tls'],
  ['message: timed out', new Error('The operation timed out'), 'timeout'],
  ['message: connection reset', new Error('Network connection lost.'), 'connection-reset'],
  ['message: redirects', new Error('too many redirects'), 'too-many-redirects'],
  [
    'AggregateError of refusals',
    new AggregateError([coded('ECONNREFUSED'), coded('ECONNREFUSED')]),
    'connection-reset',
  ],
];

describe('classifyError', () => {
  it.each(rows)('%s', (_name, err, kind) => {
    expect(classifyError(err)).toBe(kind);
  });

  it('survives a cyclic cause chain', () => {
    const a: Error & { cause?: unknown } = new Error('a');
    a.cause = a;
    expect(classifyError(a)).toBe('other');
  });

  it('prefers the specific cause over the generic wrapper message', () => {
    // "fetch failed" matches nothing; the cause decides.
    expect(classifyError(wrapped('ENOTFOUND'))).toBe('dns');
  });
});
