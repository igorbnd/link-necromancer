/**
 * File discovery (requirements 1.1 and 1.2).
 *
 * The host's `FileSystem.list` applies `.gitignore`. This module adds the extension filter and the
 * user's include and exclude globs. Include globs add files to the default extension set; every
 * included file is parsed as Markdown. HTML and code-comment extraction are deferred
 * (see the spec's Deviations), so those extensions are not in the default set.
 */
import type { ExtractionConfig } from '../config/schema.js';
import type { FileSystem } from '../providers/types.js';
import type { z } from 'zod';

export const MARKDOWN_EXTENSIONS: readonly string[] = ['.md', '.markdown', '.mdx'];

/**
 * Compile a glob to a RegExp over repo-relative posix paths.
 * `**` crosses directories, `*` and `?` do not. A pattern with no `/` matches a basename at any
 * depth, the way a `.gitignore` entry does.
 */
export function globToRegExp(glob: string): RegExp {
  const anyDepth = !glob.includes('/');
  let src = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          src += '(?:.*/)?';
        } else src += '.*';
      } else src += '[^/]*';
    } else if (c === '?') src += '[^/]';
    else src += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${anyDepth ? '(?:.*/)?' : ''}${src}$`);
}

export function isMarkdownPath(path: string): boolean {
  const lower = path.toLowerCase();
  return MARKDOWN_EXTENSIONS.some((e) => lower.endsWith(e));
}

type Extraction = Pick<
  z.output<typeof ExtractionConfig>,
  'include' | 'exclude' | 'respectGitignore'
>;

export async function discoverFiles(
  fs: FileSystem,
  config: Extraction,
  only?: ReadonlySet<string>,
): Promise<string[]> {
  const all = await fs.list({ respectGitignore: config.respectGitignore });
  const include = config.include.map(globToRegExp);
  const exclude = config.exclude.map(globToRegExp);
  return all
    .filter((p) => (only ? only.has(p) : true))
    .filter((p) => isMarkdownPath(p) || include.some((r) => r.test(p)))
    .filter((p) => !exclude.some((r) => r.test(p)))
    .slice()
    .sort();
}
