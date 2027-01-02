/**
 * Loads the library into a new table, library_passages, in each search
 * database. The existing tables are not touched. Safe to run again: it
 * continues where it stopped and only loads what is new or changed.
 * To undo: DROP TABLE library_passages;
 */
import { createHash } from "crypto";
import * as dotenv from "dotenv";
import { buildDuas, buildQuran, buildSeerah, buildTafsir, fetchExplainedHadith, fetchHadith, fetchVerses } from "../library/build";
import { Passage } from "../library/passage";
import { DataRepository } from "../repositories/data.repository";
import { LibraryRepository } from "../repositories/library.repository";
import { CloudflareService } from "../services/cloudflare.service";

dotenv.config();

const BATCH = 40;
// Cloudflare counts every text in a request at the length of the longest one.
const MAX_BATCH_CHARS = 100000;
const MAX_TEXT_CHARS = 20000;
const PARALLEL = 4;
// Free Neon projects hold 1 GB, so stop well before that.
const MAX_DATABASE_BYTES = 900 * 1024 * 1024;

const hashOf = (p: Passage): string =>
  createHash("md5").update(p.citation + p.text + p.arabic + p.url + p.searchText).digest("hex");

async function collectPassages(): Promise<Passage[]> {
  const data = new DataRepository();
  const [verses, hadith, explained, tafsir, duas, seerah, oldVerses] = await Promise.all([
    fetchVerses(),
    fetchHadith(),
    fetchExplainedHadith(),
    data.getTafsir(),
    data.getDuas(),
    data.getSeerah(),
    data.getQuranVerses(),
  ]);
  const names = new Map(oldVerses.map((v) => [v.surah.number, v.surah.englishName]));
  return [
    ...buildQuran(verses, names),
    ...buildTafsir(tafsir, names),
    ...buildDuas(duas),
    ...buildSeerah(seerah),
    ...hadith,
    ...explained,
  ];
}

function toBatches(passages: Passage[]): Passage[][] {
  const batches: Passage[][] = [];
  // Similar lengths together, so short texts are not counted as long ones.
  const sorted = [...passages].sort((a, b) => a.searchText.length - b.searchText.length);
  let batch: Passage[] = [];
  for (const passage of sorted) {
    const length = Math.min(passage.searchText.length, MAX_TEXT_CHARS);
    if (batch.length === BATCH || (batch.length > 0 && (batch.length + 1) * length > MAX_BATCH_CHARS)) {
      batches.push(batch);
      batch = [];
    }
    batch.push(passage);
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

async function main(): Promise<void> {
  const library = new LibraryRepository();
  const cloudflare = new CloudflareService();

  const passages = await collectPassages();
  await library.createTable();
  const stored = await library.storedText();
  const todo = passages.filter((p) => stored.get(p.id) !== hashOf(p));
  console.log(`${passages.length} passages in the library, ${todo.length} to load.`);

  const batches = toBatches(todo);
  let done = 0;
  for (let i = 0; i < batches.length; i += PARALLEL) {
    await Promise.all(
      batches.slice(i, i + PARALLEL).map(async (batch) => {
        const embeddings = await cloudflare.embedTexts(
          batch.map((p) => p.searchText.slice(0, MAX_TEXT_CHARS))
        );
        await library.save(batch, embeddings);
        done += batch.length;
      })
    );
    if ((i / PARALLEL) % 20 === 0) {
      const largest = Math.max(...(await library.databaseSizes()));
      console.log(`${done} of ${todo.length} loaded, largest database ${Math.round(largest / 1048576)} MB`);
      if (largest > MAX_DATABASE_BYTES) throw new Error("A database is close to the free size limit.");
    }
  }

  console.log("Creating the indexes...");
  await library.createIndexes();
  const extra = (await library.storedText()).size - passages.length;
  console.log(await library.summary());
  console.log(`Complete.${extra > 0 ? ` ${extra} stored passages are no longer in the sources.` : ""}`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error.message);
  console.error("Run it again to continue from where it stopped.");
  process.exit(1);
});
