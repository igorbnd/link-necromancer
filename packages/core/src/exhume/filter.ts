/**
 * Which extracted URLs are worth probing (requirements 1.7 and 1.8).
 *
 * Exclusion is a result, not a failure: each dropped URL carries a reason so a report can say
 * how many links were skipped and why.
 */
export type SkipReason = 'relative' | 'scheme' | 'template' | 'local-host' | 'private-ip';

export type FilterResult =
  { readonly keep: true } | { readonly keep: false; readonly reason: SkipReason };

const TEMPLATE = /[{}$<>]|%s/;

function ipv4(host: string): [number, number, number, number] | undefined {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return undefined;
  const parts = m.slice(1).map(Number) as [number, number, number, number];
  return parts.every((p) => p <= 255) ? parts : undefined;
}

function isPrivateIpv4([a, b]: [number, number, number, number]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function isPrivateIpv6(host: string): boolean {
  const h = host.toLowerCase();
  if (h === '::1' || h === '::') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(h)) return true; // fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(h)) return true; // fe80::/10
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
  if (mapped) {
    const v4 = ipv4(mapped[1] as string);
    return v4 !== undefined && isPrivateIpv4(v4);
  }
  // The URL parser rewrites the dotted form to hex: ::ffff:7f00:1.
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (hex) {
    const hi = parseInt(hex[1] as string, 16);
    const lo = parseInt(hex[2] as string, 16);
    return isPrivateIpv4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  }
  return false;
}

export function filterUrl(raw: string): FilterResult {
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(raw);
  if (!scheme) return { keep: false, reason: 'relative' };
  const s = (scheme[1] as string).toLowerCase();
  if (s !== 'http' && s !== 'https') return { keep: false, reason: 'scheme' };
  if (TEMPLATE.test(raw)) return { keep: false, reason: 'template' };
  let host: string;
  try {
    host = new URL(raw).hostname;
  } catch {
    // Unparseable URLs are kept so normalization can mark them unprobeable (requirement 2.6).
    return { keep: true };
  }
  host = host
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost'))
    return { keep: false, reason: 'local-host' };
  const v4 = ipv4(host);
  if (v4 && isPrivateIpv4(v4)) return { keep: false, reason: 'private-ip' };
  if (host.includes(':') && isPrivateIpv6(host)) return { keep: false, reason: 'private-ip' };
  return { keep: true };
}
