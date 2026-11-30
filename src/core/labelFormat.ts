/**
 * KiCad-style active-low / negated signal overbar label parser (`~{SIGNAL}`).
 * Pure DOM-independent TypeScript so it can be shared across core, Canvas, React, SVG, and HDL export.
 *
 * Examples:
 * - "~{RST}"       -> [{ text: "RST", overbar: true }]
 * - "WR_~{EN}"     -> [{ text: "WR_", overbar: false }, { text: "EN", overbar: true }]
 * - "~{CS}/~{WE}"  -> [{ text: "CS", overbar: true }, { text: "/", overbar: false }, { text: "WE", overbar: true }]
 * - "~{DATA}[8]"   -> [{ text: "DATA", overbar: true }, { text: "[8]", overbar: false }]
 * - "~{UNCLOSED"   -> [{ text: "~{UNCLOSED", overbar: false }] (literal fallback while typing)
 */

export interface LabelSegment {
  text: string;
  overbar: boolean;
}

export function parseOverbarLabel(input: string): LabelSegment[] {
  if (!input) return [];
  if (!input.includes('~{')) {
    return [{ text: input, overbar: false }];
  }

  const segments: LabelSegment[] = [];
  let plainStart = 0;
  let i = 0;

  const pushPlain = (end: number) => {
    if (end > plainStart) {
      const chunk = input.slice(plainStart, end);
      const prev = segments[segments.length - 1];
      if (prev && !prev.overbar) {
        prev.text += chunk;
      } else {
        segments.push({ text: chunk, overbar: false });
      }
    }
  };

  while (i < input.length) {
    if (input[i] === '~' && input[i + 1] === '{') {
      // Find matching closing brace with nesting support
      let depth = 1;
      let j = i + 2;
      while (j < input.length && depth > 0) {
        if (input[j] === '{') depth++;
        else if (input[j] === '}') depth--;
        if (depth > 0) j++;
      }

      if (depth === 0) {
        pushPlain(i);
        const inner = input.slice(i + 2, j);
        if (inner.length > 0) {
          segments.push({ text: inner, overbar: true });
        }
        i = j + 1;
        plainStart = i;
        continue;
      }
      // Unclosed "~{" -> treat remaining text literally so in-progress edits stay visible
      break;
    }
    i++;
  }

  pushPlain(input.length);
  return segments;
}

export function hasOverbarMarkup(input: string): boolean {
  if (!input.includes('~{')) return false;
  return parseOverbarLabel(input).some((seg) => seg.overbar);
}

export function stripOverbarMarkup(input: string): string {
  if (!input.includes('~{')) return input;
  return parseOverbarLabel(input)
    .map((seg) => seg.text)
    .join('');
}

/**
 * Convert `~{SIG}` notation into an active-low identifier form (`SIG_n`)
 * for clean Verilog / netlist identifier sanitization without losing negation semantics.
 */
export function overbarToIdentString(input: string): string {
  if (!input.includes('~{')) return input;
  return parseOverbarLabel(input)
    .map((seg) => (seg.overbar ? `${seg.text}_n` : seg.text))
    .join('');
}
