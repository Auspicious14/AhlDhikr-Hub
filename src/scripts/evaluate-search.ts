/**
 * Measures whether search finds the verses that answer each test question, and
 * compares today's search with possible improvements. It only reads from the
 * databases and uses roughly 1,000 of Cloudflare's 10,000 free daily neurons.
 *
 * The references below are labels for scoring. They are never shown to users.
 */
import * as dotenv from "dotenv";
import { PostgresEmbeddingRepository } from "../repositories/postgres-embedding.repository";
import { DataRepository } from "../repositories/data.repository";
import { CloudflareService } from "../services/cloudflare.service";
import { getPostgresShardManager } from "../services/postgres-shard.service";

dotenv.config();

const TOP = 10;
const POOL = 40;
const WINDOW = 5;
const WINDOW_STEP = 3;

interface Passage {
  key: string;
  label: string;
  text: string;
  verses: string[];
}

/** "7:11-13" covers each verse in the range. */
const QUESTIONS: [string, string][] = [
  ["What did satan did that made Allah sent him away from paradise?", "7:11-13 2:34 15:31-35 17:61 18:50 38:74-78 20:116"],
  ["How do I perform wudu?", "5:6"],
  ["What breaks the fast in Ramadan?", "2:187"],
  ["Who can receive zakat?", "9:60"],
  ["How should I treat my parents?", "17:23-24 31:14-15 46:15 29:8"],
  ["Why did Allah create us?", "51:56"],
  ["Is it allowed to take interest on a loan?", "2:275-279 3:130 30:39"],
  ["Can a Muslim drink alcohol or gamble?", "5:90-91 2:219"],
  ["Which prophet was swallowed by a whale and why?", "37:139-148 21:87-88 68:48-50"],
  ["Is it a sin to talk about someone behind their back?", "49:12"],
  ["Will Allah forgive me if I have sinned a lot?", "39:53 4:110 25:70 66:8"],
  ["How long must a widow wait before she marries again?", "2:234"],
  ["Which women is a man not allowed to marry?", "4:22-24"],
  ["Who built the Kaaba?", "2:125-127 22:26 3:96"],
  ["Is suicide forbidden in Islam?", "4:29-30"],
  ["How did Pharaoh die?", "10:90-92 20:78 26:63-66 28:40 2:50 7:136 8:54 17:103 43:55 51:40"],
];

const expand = (refs: string): Set<string> => {
  const out = new Set<string>();
  for (const ref of refs.split(" ")) {
    const [surah, range] = ref.split(":");
    const [from, to = from] = range.split("-");
    for (let v = Number(from); v <= Number(to); v++) out.add(`${surah}:${v}`);
  }
  return out;
};

const dot = (a: number[], b: number[]): number => {
  let sum = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
    x += a[i] * a[i];
    y += b[i] * b[i];
  }
  return sum / Math.sqrt(x * y);
};

async function runModel(model: string, body: unknown): Promise<any> {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${model}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    }
  );
  const json: any = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${model} ${response.status}: ${json?.errors?.[0]?.message}`);
  }
  return json.result;
}

async function rewrite(question: string): Promise<string[]> {
  const result = await runModel("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
    max_tokens: 200,
    temperature: 0,
    messages: [
      {
        role: "system",
        content:
          "You write search queries for a library of English translations of the Quran, tafsir and hadith. " +
          "Given a question, write 4 short queries, one per line, without numbering. Use the names, events and " +
          "wording such texts use, including Arabic terms and alternative names. Describe the event or rule that " +
          "answers the question. Do not quote any text and do not give any reference numbers.",
      },
      { role: "user", content: question },
    ],
  });
  return String(result.response)
    .split("\n")
    .map((line) => line.replace(/^[\s\d.*-]+/, "").trim())
    .filter(Boolean)
    .slice(0, 4);
}

/** Passages ranked well by several lists come first. */
function fuse(lists: Passage[][]): Passage[] {
  const scores = new Map<string, { passage: Passage; score: number }>();
  for (const list of lists) {
    list.forEach((passage, rank) => {
      const entry = scores.get(passage.key) || { passage, score: 0 };
      entry.score += 1 / (60 + rank);
      scores.set(passage.key, entry);
    });
  }
  return [...scores.values()].sort((a, b) => b.score - a.score).map((e) => e.passage);
}

async function rerank(question: string, passages: Passage[]): Promise<Passage[]> {
  const pool = passages.slice(0, POOL);
  const result = await runModel("@cf/baai/bge-reranker-base", {
    query: question,
    contexts: pool.map((p) => ({ text: p.text.slice(0, 1500) })),
    top_k: pool.length,
  });
  return (result.response as { id: number; score: number }[])
    .sort((a, b) => b.score - a.score)
    .map((r) => pool[r.id]);
}

async function embedAll(cloudflare: CloudflareService, passages: Passage[]): Promise<number[][]> {
  const batches: Passage[][] = [];
  for (let i = 0; i < passages.length; i += 40) batches.push(passages.slice(i, i + 40));

  const vectors: number[][] = [];
  // A few requests at a time keeps the run short without hitting rate limits.
  for (let i = 0; i < batches.length; i += 5) {
    const group = await Promise.all(
      batches.slice(i, i + 5).map((batch) => cloudflare.embedTexts(batch.map((p) => p.text)))
    );
    vectors.push(...group.flat());
  }
  return vectors;
}

/** Groups of neighbouring verses, and the opening of each Ibn Kathir section. */
async function buildExtraPassages(): Promise<Passage[]> {
  const data = new DataRepository();
  const verses = await data.getQuranVerses();
  const passages: Passage[] = [];

  for (let s = 1; s <= 114; s++) {
    const surah = verses.filter((v) => v.surah.number === s);
    for (let i = 0; i < surah.length; i += WINDOW_STEP) {
      const group = surah.slice(i, i + WINDOW);
      const label = `Quran ${s}:${group[0].numberInSurah}-${group[group.length - 1].numberInSurah}`;
      passages.push({
        key: label,
        label,
        text: `${surah[0].surah.englishName} (${surah[0].surah.englishNameTranslation}). ${group.map((v) => v.text).join(" ")}`,
        verses: group.map((v) => `${s}:${v.numberInSurah}`),
      });
      if (i + WINDOW >= surah.length) break;
    }
  }

  // The same section is stored once for every verse it covers.
  const sections = new Map<string, Passage>();
  for (const doc of await data.getTafsir()) {
    const verse = doc.source.split("Surah ")[1];
    const section = sections.get(doc.text);
    if (section) section.verses.push(verse);
    else
      sections.set(doc.text, {
        key: doc.source,
        label: doc.source,
        text: doc.text.slice(0, 900),
        verses: [verse],
      });
  }
  return [...passages, ...sections.values()];
}

async function main(): Promise<void> {
  const cloudflare = new CloudflareService();
  const database = new PostgresEmbeddingRepository();
  const shards = getPostgresShardManager();

  for (const shardId of shards.getSearchShardIds()) {
    const { rows } = await shards.runOnShard(
      shardId,
      "SELECT type, count(*) AS passages FROM document_embeddings GROUP BY type ORDER BY type"
    );
    console.log(`Database ${shardId}:`, rows.map((r) => `${r.type} ${r.passages}`).join(", "));
  }

  const extra = await buildExtraPassages();
  console.log(`Embedding ${extra.length} extra passages in memory...`);
  const extraVectors = await embedAll(cloudflare, extra);

  const searchStored = async (vector: number[]): Promise<Passage[]> =>
    (await database.searchNearest(vector, POOL)).map((m) => ({
      key: String(m.id),
      label: m.source,
      text: m.text,
      verses:
        m.type === "quran"
          ? [`${m.surah?.number}:${m.verseNumberInSurah}`]
          : m.type === "tafsir"
            ? [m.source.split("Surah ")[1]]
            : [],
    }));
  const searchExtra = (vector: number[]): Passage[] =>
    extra
      .map((passage, i) => ({ passage, score: dot(vector, extraVectors[i]) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, POOL)
      .map((e) => e.passage);

  const totals: Record<string, { found: number; top3: number }> = {};
  for (const [question, refs] of QUESTIONS) {
    const gold = expand(refs);
    const queries = [question, ...(await rewrite(question))];
    const vectors = await cloudflare.embedTexts(queries);
    const stored = await Promise.all(vectors.map(searchStored));
    const added = vectors.map(searchExtra);

    const both = fuse([...stored, ...added]);
    const results: Record<string, Passage[]> = {
      "1 today": stored[0],
      "2 rewritten queries": fuse(stored),
      "3 rewritten + rerank": await rerank(question, fuse(stored)),
      "4 verse groups + tafsir only": fuse([stored[0], added[0]]),
      "5 all, no rerank": both,
      "6 all + rerank": await rerank(question, both),
    };

    console.log(`\n${question}\n  queries: ${queries.slice(1).join(" | ")}`);
    for (const [name, passages] of Object.entries(results)) {
      const rank = passages.slice(0, TOP).findIndex((p) => p.verses.some((v) => gold.has(v)));
      const total = (totals[name] ||= { found: 0, top3: 0 });
      if (rank >= 0) total.found += 1;
      if (rank >= 0 && rank < 3) total.top3 += 1;
      console.log(
        `  ${name}: ${rank < 0 ? "MISSED" : `found at ${rank + 1}`} [${passages.slice(0, 4).map((p) => p.label).join("; ")}]`
      );
    }
  }

  console.log(`\nOf ${QUESTIONS.length} questions, key verse in the top ${TOP} / top 3:`);
  for (const [name, total] of Object.entries(totals)) {
    console.log(`  ${name}: ${total.found} / ${total.top3}`);
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
