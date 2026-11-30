/**
 * UTF-16 offset to UTF-8 byte offset conversion (requirement 1.3).
 *
 * remark reports UTF-16 code-unit offsets into a JavaScript string. Edits need byte offsets into
 * the file. The index stores the byte offset of each line start, so a lookup binary-searches the
 * line and measures only the part of that line before the offset.
 *
 * Line terminators are `\n`, `\r\n` and a lone `\r`, matching how markdown splits lines. A `\r`
 * belonging to `\r\n` stays on the line it ends, so it counts in that line's bytes.
 */

/** Byte length of `s` once encoded as UTF-8. Surrogate pairs count 4 bytes. */
export function utf8Length(s: string, from = 0, to = s.length): number {
  let bytes = 0;
  for (let i = from; i < to; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < to) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

export interface OffsetIndex {
  /** Byte offset in the original file for a UTF-16 offset in the parsed text. */
  toByte(offset: number): number;
  /** 1-based line and 1-based column (in UTF-16 code units, counted from the line start). */
  position(offset: number): { line: number; column: number };
}

/**
 * @param text the text that was parsed (without any BOM).
 * @param byteBase bytes that precede `text` in the file, i.e. 3 when a UTF-8 BOM was stripped.
 */
export function buildOffsetIndex(text: string, byteBase = 0): OffsetIndex {
  const lineStarts: number[] = [0];
  const lineBytes: number[] = [byteBase];
  let bytes = byteBase;
  let prev = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x0a || (c === 0x0d && text.charCodeAt(i + 1) !== 0x0a)) {
      bytes += utf8Length(text, prev, i + 1);
      prev = i + 1;
      lineStarts.push(i + 1);
      lineBytes.push(bytes);
    }
  }
  function lineOf(offset: number): number {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((lineStarts[mid] as number) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
  return {
    toByte(offset) {
      const l = lineOf(offset);
      return (lineBytes[l] as number) + utf8Length(text, lineStarts[l], offset);
    },
    position(offset) {
      const l = lineOf(offset);
      return { line: l + 1, column: offset - (lineStarts[l] as number) + 1 };
    },
  };
}
