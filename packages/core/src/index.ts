/**
 * Link Necromancer core pipeline.
 *
 * The seven stages, and the task that builds each one
 * (see `.kiro/specs/core-pipeline/tasks.md`):
 *
 *   1 exhume      extract links with exact byte spans        task 6
 *   2 probe       fetch, classify failures, rate limit       task 7
 *   3 autopsy     zombie detection in escalating tiers       task 9
 *   4 resurrect   gather candidate successors                task 11
 *   5 verify      prove a candidate, grounded in quotes      task 12
 *   6 adjudicate  pure verdict precedence                    task 13
 *   7 deliver     reports, byte-exact edits, unified diff    task 14
 *
 * Two invariants hold across all of it (`.kiro/steering/product.md`):
 * no fix without two grounded quotes, and edits touch only the URL bytes.
 *
 * This file is the single public entry point. `scan()` lands in task 15.1.
 */

/** Marker export so the module has a value shape while the pipeline is unbuilt. */
export const CORE_PACKAGE = '@necro/core' as const;
