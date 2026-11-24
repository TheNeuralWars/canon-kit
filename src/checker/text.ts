/** Text utilities shared by the rule engine. Pure, allocation-light, no I/O. */

export interface Clause {
  index: number;
  text: string;
  lower: string;
  start: number;
  end: number;
}

export interface Span {
  start: number;
  end: number;
  text: string;
}

/** Sentence-ish clauses with absolute offsets, so rules never bleed across sentences. */
export function splitClauses(text: string): Clause[] {
  const out: Clause[] = [];
  const re = /[^.!?;\n]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (!m[0].trim()) continue;
    out.push({ index: out.length, text: m[0], lower: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length });
  }
  return out;
}

export function span(text: string, start: number, end: number): Span {
  const raw = text.slice(start, end);
  const lead = raw.length - raw.trimStart().length;
  const trimmed = raw.trim();
  return { start: start + lead, end: start + lead + trimmed.length, text: trimmed };
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Phrase → regex that tolerates spaces/underscores/hyphens between words, with letter boundaries. */
export function phraseRegex(phrase: string, flags = 'giu'): RegExp {
  const body = phrase
    .trim()
    .toLowerCase()
    .split(/[\s_-]+/)
    .map(escapeRegex)
    .join('[\\s_-]+');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])`, flags);
}

export function containsPhrase(haystackLower: string, phrase: string): boolean {
  return phraseRegex(phrase, 'iu').test(haystackLower);
}

export function wordSet(lower: string): Set<string> {
  return new Set(lower.match(/[\p{L}\p{N}']+/gu) ?? []);
}
