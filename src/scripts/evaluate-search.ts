/**
 * Compares the search in use with the rebuilt library on questions whose
 * answers are known. It only reads from the databases.
 */
import * as dotenv from "dotenv";
import { TEST_QUESTIONS, TestQuestion } from "../library/test-questions";
import { PostgresEmbeddingRepository } from "../repositories/postgres-embedding.repository";
import { CloudflareService } from "../services/cloudflare.service";
import { LibrarySearchService } from "../services/library-search.service";

dotenv.config();

const TOP = 10;
const PARALLEL = 5;
const TIMED = 9;

interface Result {
  label: string;
  text: string;
  verses: string[];
}

/** "7:11-13" covers each verse in the range. */
const expand = (refs = ""): Set<string> => {
  const verses = new Set<string>();
  for (const ref of refs.split(" ").filter(Boolean)) {
    const [surah, range] = ref.split(":");
    const [from, to = from] = range.split("-");
    for (let v = Number(from); v <= Number(to); v++) verses.add(`${surah}:${v}`);
  }
  return verses;
};

function rankOfAnswer(test: TestQuestion, results: Result[]): number {
  const verses = expand(test.verses);
  return (
    results.findIndex(
      (r) => r.verses.some((v) => verses.has(v)) || (!!test.words && test.words.test(r.text))
    ) + 1
  );
}

async function main(): Promise<void> {
  const cloudflare = new CloudflareService();
  const current = new PostgresEmbeddingRepository();
  const library = new LibrarySearchService();

  const searchCurrent = async (question: string): Promise<Result[]> =>
    (await current.searchNearest(await cloudflare.embedQuery(question), TOP)).map((m) => ({
      label: m.source,
      text: m.text,
      verses:
        m.type === "quran"
          ? [`${m.surah?.number}:${m.verseNumberInSurah}`]
          : m.type === "tafsir"
            ? [m.source.split("Surah ")[1]]
            : [],
    }));
  const searchLibrary = async (question: string): Promise<Result[]> =>
    (await library.findPassages(question, TOP)).map((p) => ({
      label: p.citation,
      text: p.text,
      verses: p.verses,
    }));

  const searches: [string, (question: string) => Promise<Result[]>][] = [
    ["current", searchCurrent],
    ["library", searchLibrary],
  ];
  const ranks: Record<string, number[]> = { current: [], library: [] };

  for (let i = 0; i < TEST_QUESTIONS.length; i += PARALLEL) {
    const lines = await Promise.all(
      TEST_QUESTIONS.slice(i, i + PARALLEL).map(async (test) => {
        let output = `\n${test.question}`;
        for (const [name, search] of searches) {
          const results = await search(test.question);
          const rank = rankOfAnswer(test, results);
          ranks[name].push(rank);
          const top = results.slice(0, 5).map((r) => r.label).join("; ");
          output += `\n  ${name}: ${rank ? `found at ${rank}` : "MISSED"} [${top}]`;
        }
        return output;
      })
    );
    console.log(lines.join("\n"));
  }

  console.log(`\nOf ${TEST_QUESTIONS.length} questions, an answering source in the top ${TOP} / top 3 / first:`);
  for (const [name, list] of Object.entries(ranks)) {
    const within = (n: number) => list.filter((r) => r > 0 && r <= n).length;
    console.log(`  ${name}: ${within(TOP)} / ${within(3)} / ${within(1)}`);
  }

  // Timed one at a time, as a visitor would ask.
  const times: number[] = [];
  for (const { question } of TEST_QUESTIONS.slice(0, TIMED)) {
    const startedAt = Date.now();
    await library.findPassages(question, TOP);
    times.push(Date.now() - startedAt);
  }
  times.sort((a, b) => a - b);
  console.log(`Library search time, middle value: ${times[Math.floor(TIMED / 2)]} ms`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
