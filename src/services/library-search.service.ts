import { Passage, toMetadata } from "../library/passage";
import { Metadata } from "../models/types";
import { LibraryRepository } from "../repositories/library.repository";
import { CloudflareService } from "./cloudflare.service";
import { GeminiService } from "./gemini.service";

const PER_LIST = 30;
const POOL = 60;
const MAX_TAFSIR_PER_SECTION = 2;
const SECTIONS_TO_EXPAND = 2;
/** More than this crowds out the hadiths when a hadith holds the answer. */
const MAX_SUGGESTED_VERSES = 3;
const MAX_PARTS = 3;
/** Passages kept for each part, so that one part of the answer doesn't crowd out the others. */
const PER_PART = 2;

const REWRITE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const RETRY_AFTER_MS = 2000;
const MODEL_TIMEOUT_MS = 5000;
const RERANK_MODEL = "@cf/baai/bge-reranker-base";

const REWRITE_INSTRUCTIONS =
  "You write search queries for a library of English translations of the Quran, tafsir and hadith. " +
  "Given a question, write 4 short queries, one per line, without numbering. Use the names, events and " +
  "wording such texts use, including Arabic terms and alternative names. Describe the event or rule that " +
  "answers the question. Do not quote any text. Then, only if a complete answer has parts beyond that, such as " +
  "the steps in order, amounts and rates, conditions or exceptions, write up to 3 lines that each start with " +
  "PART: and hold a query for one such part, in the words a hadith about it would use. For how to perform Hajj, " +
  "one could be PART: he circled the Ka'ba seven times, then walked between Safa and Marwa. Then write one last line that starts with VERSES: and " +
  "lists up to 3 Quran verses that answer the question directly, the best first, like 2:255, 112:1-4. " +
  "Write VERSES: none if you are not sure of any.";

interface Rewrite {
  queries: string[];
  /** Queries for the separate parts of a complete answer, such as an amount or a condition. */
  parts: string[];
  /** Only used to look up stored passages, which are then scored like the rest. */
  verses: string[];
}

/**
 * Finds the passages that answer a question: rephrases it, searches by meaning
 * and by words, then scores the results against the question. Cloudflare's free
 * daily allowance can run out, so without it the search goes on by words alone,
 * with Gemini rephrasing the question.
 */
export class LibrarySearchService {
  private library = new LibraryRepository();
  private cloudflare = new CloudflareService();

  async search(question: string, limit: number): Promise<Metadata[]> {
    return (await this.findPassages(question, limit)).map(toMetadata);
  }

  async findPassages(question: string, limit: number): Promise<Passage[]> {
    const timings: string[] = [];
    const timed = async <T>(step: string, work: Promise<T>): Promise<T> => {
      const startedAt = Date.now();
      const result = await work;
      timings.push(`${step} ${Date.now() - startedAt} ms`);
      return result;
    };

    // The plain question is searched while it is being rephrased. This also wakes
    // the databases, which sleep when the site is quiet.
    const searchFor = async (texts: string[], words: string[]): Promise<string[][]> =>
      texts.length === 0
        ? []
        : this.library.search(await this.embed(texts), words, PER_LIST);
    const rewriting = timed("rephrase", this.rewrite(question));
    if (process.env.SHOW_SEARCH_QUERIES === "true") rewriting.then((r) => console.log(JSON.stringify(r)));
    const [plain, rephrased, byPart, suggested] = await Promise.all([
      timed("search question", searchFor([question], [question])),
      rewriting.then(({ queries }) =>
        timed("search rephrased", searchFor(queries, [queries.join(" ")]))
      ),
      rewriting.then(({ parts }) => timed("search parts", this.searchParts(parts, searchFor))),
      rewriting.then(({ verses }) => this.passagesFor(verses)),
    ]);
    const lists = [...plain, ...rephrased, suggested, suggested];
    const pool = await timed("fetch", this.library.byIds([
      ...new Set([...fuse(lists).slice(0, POOL), ...byPart.flatMap((ids) => ids.slice(0, PER_PART * 3))]),
    ]));
    const ranked = await timed("score", this.rerank(question, pool, suggested));
    const chosen = withParts(withoutRepeats(ranked), byPart, limit);
    const passages = await timed("verses", this.addVerses(chosen, limit));
    console.log(`Library search: ${timings.join(", ")}`);
    return passages;
  }

  /** Some requests take many times longer than usual, so a second one then races the first. */
  private async runWithRetry<T>(model: string, input: unknown): Promise<T> {
    const first = this.cloudflare.run<T>(model, input, MODEL_TIMEOUT_MS);
    const quick = await Promise.race([
      first.catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), RETRY_AFTER_MS)),
    ]);
    if (quick) return quick;
    const second = this.cloudflare.run<T>(model, input, MODEL_TIMEOUT_MS);
    return Promise.race([first.catch(() => second), second.catch(() => first)]);
  }

  /** One list of passages for each part, the best first. */
  private async searchParts(
    parts: string[],
    searchFor: (texts: string[], words: string[]) => Promise<string[][]>
  ): Promise<string[][]> {
    const lists = await searchFor(parts, parts);
    // The lists by meaning come before those by words, and are missing if embedding failed.
    return parts.map((_, i) => fuse(lists.filter((_list, n) => n % parts.length === i)));
  }

  /** Empty if this fails, which leaves the search by words. */
  private async embed(texts: string[]): Promise<number[][]> {
    try {
      return await this.cloudflare.embedTexts(texts);
    } catch (error) {
      console.warn("Could not embed the question:", reasonFor(error));
      return [];
    }
  }

  /** The Quran passage covering each verse, in the order given. */
  private async passagesFor(verses: string[]): Promise<string[]> {
    if (verses.length === 0) return [];
    const found = await this.library.quranCovering(verses);
    const ids = verses.map((verse) => bestCover(found, [verse])?.id);
    return [...new Set(ids.filter((id): id is string => !!id))];
  }

  /** Search still works with the question alone if this fails. */
  async rewrite(question: string): Promise<Rewrite> {
    try {
      const result = await this.runWithRetry<{ response: unknown }>(REWRITE_MODEL, {
        max_tokens: 300,
        temperature: 0,
        messages: [
          { role: "system", content: REWRITE_INSTRUCTIONS },
          { role: "user", content: question.slice(0, 1000) },
        ],
      });
      return readRewrite(String(result.response));
    } catch (error) {
      console.warn("Could not rephrase the question with Cloudflare:", reasonFor(error));
    }
    try {
      const prompt = `${REWRITE_INSTRUCTIONS}\n\nQuestion: ${question.slice(0, 1000)}`;
      return readRewrite(
        await Promise.race([
          new GeminiService().generateAnswer(prompt),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timed out")), MODEL_TIMEOUT_MS)
          ),
        ])
      );
    } catch (error) {
      console.warn("Could not rephrase the question with Gemini:", reasonFor(error));
      return { queries: [], parts: [], verses: [] };
    }
  }

  private async rerank(question: string, pool: Passage[], suggested: string[]): Promise<Passage[]> {
    if (pool.length === 0) return [];
    try {
      const result = await this.runWithRetry<{ response: { id: number; score: number }[] }>(
        RERANK_MODEL,
        {
          query: question,
          contexts: pool.map((p) => ({ text: p.searchText.slice(0, 1500) })),
          top_k: pool.length,
        }
      );
      // The reranker is small, so its order is combined with the search order.
      const scored = [...result.response].sort((a, b) => b.score - a.score).map((r) => pool[r.id].id);
      const searched = pool.map((p) => p.id);
      const byId = new Map(pool.map((p) => [p.id, p]));
      return fuse([scored, scored, searched, suggested]).map((id) => byId.get(id)!);
    } catch (error) {
      console.warn("Could not score the results:", reasonFor(error));
      return pool;
    }
  }

  /** A tafsir section is about certain verses, so show those verses too. */
  private async addVerses(chosen: Passage[], limit: number): Promise<Passage[]> {
    const covered = new Set(chosen.filter((p) => p.type === "quran").flatMap((p) => p.verses));
    const missing = chosen
      .filter((p) => p.type === "tafsir" && !p.verses.some((v) => covered.has(v)))
      .slice(0, SECTIONS_TO_EXPAND);
    if (missing.length === 0) return chosen;

    const candidates = await this.library.quranCovering(missing.flatMap((p) => p.verses));
    const added = missing
      .map((section) => bestCover(candidates, section.verses))
      .filter((p): p is Passage => !!p);
    const unique = [...new Map(added.map((p) => [p.id, p])).values()];
    return [...chosen.slice(0, limit - unique.length), ...unique];
  }
}

const reasonFor = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function readRewrite(response: string): Rewrite {
  const lines = response.split("\n").map((line) => line.trim()).filter(Boolean);
  const isVerses = (line: string) => /^\W*verses\b/i.test(line);
  const isPart = (line: string) => /^\W*part\s*:/i.test(line);
  const queries = lines
    .filter((line) => !isVerses(line) && !isPart(line))
    .map((line) => line.replace(/^[\s\d.*-]+/, "").trim())
    .filter(Boolean)
    .slice(0, 4);
  const verses = [...lines.filter(isVerses).join(" ").matchAll(/(\d{1,3}):(\d{1,3})/g)]
    .map((match) => `${Number(match[1])}:${Number(match[2])}`)
    .slice(0, MAX_SUGGESTED_VERSES);
  const parts = lines
    .filter(isPart)
    .map((line) => line.replace(/^\W*part\s*:\s*/i, "").trim())
    .filter(Boolean)
    .slice(0, MAX_PARTS);
  return { queries, parts, verses };
}

const overlap = (a: string[], b: string[]): number => a.filter((v) => b.includes(v)).length;

function bestCover(candidates: Passage[], verses: string[]): Passage | undefined {
  return candidates
    .filter((c) => overlap(c.verses, verses) > 0)
    .sort((a, b) => overlap(b.verses, verses) - overlap(a.verses, verses))[0];
}

/** The best passages overall, with room kept for the best of each part. */
function withParts(ranked: Passage[], byPart: string[][], limit: number): Passage[] {
  const available = new Set(ranked.map((p) => p.id));
  const reserved = new Set(
    byPart.flatMap((ids) => ids.filter((id) => available.has(id)).slice(0, PER_PART))
  );
  const others = ranked.filter((p) => !reserved.has(p.id)).slice(0, limit - reserved.size);
  return ranked.filter((p) => reserved.has(p.id) || others.includes(p));
}

/** Joins lists of passage ids. Those ranked well by several lists come first. */
function fuse(lists: string[][]): string[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => scores.set(id, (scores.get(id) || 0) + 1 / (60 + rank)));
  }
  return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** Drops overlapping verse groups, repeated hadiths and extra tafsir parts. */
function withoutRepeats(passages: Passage[]): Passage[] {
  const kept: Passage[] = [];
  for (const passage of passages) {
    const repeated = kept.filter((other) => {
      if (other.type !== passage.type) return false;
      if (passage.type === "quran") {
        return overlap(passage.verses, other.verses) * 2 > passage.verses.length;
      }
      if (passage.type === "tafsir") return other.verses[0] === passage.verses[0];
      return ending(other.text) === ending(passage.text);
    }).length;
    if (repeated < (passage.type === "tafsir" ? MAX_TAFSIR_PER_SECTION : 1)) kept.push(passage);
  }
  return kept;
}

const ending = (text: string): string => text.toLowerCase().replace(/[^a-z]/g, "").slice(-100);
