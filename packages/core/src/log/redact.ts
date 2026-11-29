/**
 * Credential redaction (requirement 11.4).
 *
 * Every log line and every error message passes through here. The pipeline handles API keys and
 * fetches pages from the open internet, so a stack trace or a cached response is a realistic way
 * for a secret to reach a terminal, a CI log or a GitHub PR body.
 */

/** Patterns that look like a credential regardless of surrounding context. */
const VALUE_PATTERNS: readonly RegExp[] = [
  /tvly-[A-Za-z0-9]{8,}/g,
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g,
  /-----BEGIN[A-Z ]*PRIVATE KEY-----[\s\S]*?-----END[A-Z ]*PRIVATE KEY-----/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
];

/** Key names whose value is always redacted, wherever they appear. */
const SENSITIVE_KEY = /(api[\s_-]?key|secret|token|password|credential|authorization)/i;

export const REDACTED = '[redacted]';

/**
 * Registers a literal secret so it is redacted even when it matches no pattern.
 *
 * Call this with each credential as it is read from the environment. A key from a provider we
 * have never seen has no recognisable shape, so pattern matching alone would miss it.
 */
export class Redactor {
  private readonly literals = new Set<string>();

  /** Short values are ignored: redacting a 6-character string would mangle ordinary text. */
  add(secret: string | undefined): void {
    if (secret !== undefined && secret.length >= 8) this.literals.add(secret);
  }

  addAll(secrets: readonly (string | undefined)[]): void {
    for (const s of secrets) this.add(s);
  }

  /** Redacts a string: known literals first, then shaped patterns, then key=value pairs. */
  text(input: string): string {
    let out = input;

    // Longest first, so a secret that contains another is not partially replaced.
    for (const literal of [...this.literals].sort((a, b) => b.length - a.length)) {
      out = out.split(literal).join(REDACTED);
    }

    for (const pattern of VALUE_PATTERNS) {
      out = out.replace(pattern, REDACTED);
    }

    // key: value / key=value, where the key name itself signals a secret.
    out = out.replace(
      /\b([A-Za-z0-9_-]*(?:api[\s_-]?key|secret|token|password|credential|authorization))\b(\s*[:=]\s*)(["']?)([^\s"',}]{6,})\3/gi,
      (_m, key: string, sep: string, quote: string) => `${key}${sep}${quote}${REDACTED}${quote}`,
    );

    return out;
  }

  /**
   * Redacts a value of any shape, for structured logging and report serialization.
   *
   * Replaces the value of any sensitive-looking key outright rather than pattern-matching it,
   * because a key named `apiKey` is a secret whatever its value happens to look like.
   */
  value(input: unknown, seen = new WeakSet<object>()): unknown {
    if (typeof input === 'string') return this.text(input);
    if (input === null || typeof input !== 'object') return input;

    // Cycles are possible once we start redacting arbitrary error objects.
    if (seen.has(input)) return '[circular]';
    seen.add(input);

    if (Array.isArray(input)) return input.map((item) => this.value(item, seen));

    if (input instanceof Error) {
      return {
        name: input.name,
        message: this.text(input.message),
        stack: input.stack === undefined ? undefined : this.text(input.stack),
      };
    }

    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input)) {
      out[key] = SENSITIVE_KEY.test(key) ? REDACTED : this.value(val, seen);
    }
    return out;
  }
}

/** A redactor with no registered literals, for call sites with no credentials in scope. */
export const patternRedactor = new Redactor();
