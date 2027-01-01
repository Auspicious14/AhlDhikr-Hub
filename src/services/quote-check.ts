const MIN_WORDS = 5;
const QUOTE = /"([^"]+)"|“([^”]+)”|«([^»]+)»/g;

const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/\[\d+\]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * Removes sentences whose quotations are not in the passages, so that no verse
 * or hadith is quoted in words that were never found. Text arrives in pieces
 * and is released one line at a time, once its quotations can be checked.
 */
export class QuoteChecker {
  private pending = "";
  private sources: string[];
  removed = 0;

  constructor(passages: string[], question: string) {
    this.sources = [...passages, question].map((text) => ` ${plain(text)} `);
  }

  push(chunk: string): string {
    this.pending += chunk;
    const end = this.pending.lastIndexOf("\n") + 1;
    const ready = this.pending.slice(0, end);
    this.pending = this.pending.slice(end);
    return this.check(ready);
  }

  end(): string {
    const rest = this.pending;
    this.pending = "";
    return this.check(rest);
  }

  private check(text: string): string {
    return text
      .split(/(?<=\n)/)
      .map((line) => this.checkLine(line))
      .join("");
  }

  private checkLine(line: string): string {
    const bad = [...line.matchAll(QUOTE)].filter((m) => !this.isFound(m[1] ?? m[2] ?? m[3]));
    if (bad.length === 0) return line;

    this.removed += bad.length;
    let result = "";
    let position = 0;
    for (const match of bad) {
      const from = match.index ?? 0;
      const [start, end] = sentenceAround(line, from, from + match[0].length);
      result += line.slice(position, Math.max(position, start));
      position = Math.max(position, end);
    }
    result += line.slice(position);
    // Nothing but a list marker or quote mark left
    return /[\p{L}\p{N}]/u.test(result.replace(/^\s*\d+\./, "")) ? result : "\n";
  }

  /** An ellipsis or an inserted [word] splits a quotation into parts. */
  private isFound(quote: string): boolean {
    return quote
      .split(/\.{3}|…|\[[^\]]*\]/)
      .map(plain)
      .filter((part) => part.split(" ").length >= MIN_WORDS)
      .every((part) => this.sources.some((source) => source.includes(` ${part} `)));
  }
}

function sentenceAround(line: string, from: number, to: number): [number, number] {
  const before = line.slice(0, from);
  const starts = [...before.matchAll(/[.!?]["”»]?(?:\s*\[\d+\])*\s+/g)];
  const last = starts[starts.length - 1];
  const marker = before.match(/^\s*(?:[-*>]|\d+\.)?\s*/)?.[0].length ?? 0;
  const start = last ? (last.index ?? 0) + last[0].length : marker;

  const after = line.slice(to);
  const endsInside = /[.!?]["”»]$/.test(line.slice(from, to));
  const close = after.match(endsInside ? /^(?:\s*\[\d+\])*\s*/ : /^.*?[.!?](?:\s*\[\d+\])*(?:\s+|$)/);
  return [start, close ? to + close[0].length : line.trimEnd().length];
}
