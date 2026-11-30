/**
 * Minimal structured logger.
 *
 * Writes nowhere by default. A library that logs on its own initiative is a nuisance, and core
 * must not assume a console: it runs on Cloudflare Workers as well as Node. The host injects a
 * sink — the CLI writes to stderr, the Worker to `console`, tests to an array.
 *
 * Everything passes through the redactor on the way out, so a sink cannot leak a credential
 * even if it is handed one (requirement 11.4).
 */

import { Redactor } from './redact.js';

export const LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type Level = (typeof LEVELS)[number];

const RANK: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export interface LogRecord {
  readonly level: Level;
  readonly message: string;
  readonly fields?: Readonly<Record<string, unknown>>;
}

export type LogSink = (record: LogRecord) => void;

export interface LoggerOptions {
  readonly sink?: LogSink;
  readonly level?: Level;
  readonly redactor?: Redactor;
}

export class Logger {
  private readonly sink: LogSink;
  private readonly min: number;
  private readonly redactor: Redactor;

  constructor(options: LoggerOptions = {}) {
    this.sink = options.sink ?? (() => undefined);
    this.min = RANK[options.level ?? 'info'];
    this.redactor = options.redactor ?? new Redactor();
  }

  /** Registers a secret for redaction. Call once per credential at startup. */
  protect(...secrets: readonly (string | undefined)[]): void {
    this.redactor.addAll(secrets);
  }

  private emit(level: Level, message: string, fields?: Record<string, unknown>): void {
    if (RANK[level] < this.min) return;
    this.sink({
      level,
      message: this.redactor.text(message),
      fields:
        fields === undefined ? undefined : (this.redactor.value(fields) as Record<string, unknown>),
    });
  }

  debug(message: string, fields?: Record<string, unknown>): void {
    this.emit('debug', message, fields);
  }

  info(message: string, fields?: Record<string, unknown>): void {
    this.emit('info', message, fields);
  }

  warn(message: string, fields?: Record<string, unknown>): void {
    this.emit('warn', message, fields);
  }

  error(message: string, fields?: Record<string, unknown>): void {
    this.emit('error', message, fields);
  }
}

/** Collects records in memory. For tests and for the dashboard's per-scan log. */
export function arraySink(into: LogRecord[]): LogSink {
  return (record) => void into.push(record);
}
