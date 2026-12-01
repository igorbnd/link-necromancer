#!/usr/bin/env node
/**
 * `necro` entry point.
 *
 * This is the only place in the CLI that calls `process.exit`; commands return a
 * result and this file maps it to an exit code. See `.kiro/specs/necro-cli/design.md`.
 */
import { run } from './program.js';

const code = await run(process.argv.slice(2));
process.exit(code);
