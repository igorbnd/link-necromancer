import { describe, expect, it } from 'vitest';
import { filterUrl } from './filter.js';

const dropped: [string, string][] = [
  ['mailto:a@b.co', 'scheme'],
  ['tel:+123', 'scheme'],
  ['javascript:void(0)', 'scheme'],
  ['data:text/plain;base64,AAAA', 'scheme'],
  ['ftp://example.com/x', 'scheme'],
  ['../guide.md', 'relative'],
  ['/abs/path', 'relative'],
  ['//cdn.example.com/x', 'relative'],
  ['#anchor', 'relative'],
  ['https://example.com/{id}', 'template'],
  ['https://example.com/${VAR}', 'template'],
  ['https://example.com/<id>', 'template'],
  ['https://example.com/%s', 'template'],
  ['http://localhost:3000/x', 'local-host'],
  ['http://app.localhost/x', 'local-host'],
  ['http://127.0.0.1/x', 'private-ip'],
  ['http://10.1.2.3/x', 'private-ip'],
  ['http://172.16.0.1/x', 'private-ip'],
  ['http://172.31.255.255/x', 'private-ip'],
  ['http://192.168.1.1/x', 'private-ip'],
  ['http://169.254.169.254/latest', 'private-ip'],
  ['http://[::1]/x', 'private-ip'],
  ['http://[fd00::1]/x', 'private-ip'],
  ['http://[fe80::1]/x', 'private-ip'],
  ['http://[::ffff:127.0.0.1]/x', 'private-ip'],
];

describe('filterUrl', () => {
  it.each(dropped)('drops %s as %s', (url, reason) => {
    expect(filterUrl(url)).toEqual({ keep: false, reason });
  });

  it.each([
    'https://example.com/a',
    'HTTP://Example.com',
    'http://172.32.0.1/x',
    'http://192.169.0.1/x',
    'https://localhost.example.com/x',
    'https://example.com/a%20b',
  ])('keeps %s', (url) => {
    expect(filterUrl(url)).toEqual({ keep: true });
  });
});
