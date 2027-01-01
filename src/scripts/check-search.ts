/**
 * Checks the Cloudflare vectors: a stored passage used as a question should
 * find itself first. Also prints the top sources for some questions.
 */
import * as dotenv from "dotenv";
import {
  PostgresEmbeddingRepository,
  vectorTable,
} from "../repositories/postgres-embedding.repository";
import { EmbeddingService } from "../services/embedding.service";
import { getPostgresShardManager } from "../services/postgres-shard.service";

dotenv.config();

const PER_SHARD = 10;
const REQUIRED = 18;

const QUESTIONS = [
  "How do I perform wudu?",
  "What breaks the fast in Ramadan?",
  "Who must pay zakat?",
  "How should I treat my parents?",
  "What did Satan do that made Allah send him out of paradise?",
];

async function main(): Promise<void> {
  const embeddings = new EmbeddingService();
  const database = new PostgresEmbeddingRepository();
  const shards = getPostgresShardManager();
  console.log(`Searching ${vectorTable()}`);

  let found = 0;
  let tried = 0;
  for (const shardId of shards.getSearchShardIds()) {
    const { rows } = await shards.runOnShard(
      shardId,
      `SELECT text FROM document_embeddings
        WHERE length(text) BETWEEN 200 AND 1000 ORDER BY md5(id::text) LIMIT ${PER_SHARD}`
    );
    for (const row of rows) {
      const top = await database.searchNearest(
        await embeddings.embedQuery(row.text),
        3
      );
      tried += 1;
      // Identical passages can appear more than once, so compare the text.
      if (top.some((m) => m.text === row.text)) found += 1;
    }
  }

  for (const question of QUESTIONS) {
    console.log(`\n${question}`);
    const top = await database.searchNearest(
      await embeddings.embedQuery(question),
      5
    );
    for (const m of top) {
      console.log(`  ${m.source}: ${m.text.slice(0, 100)}`);
    }
  }

  const passed = found >= REQUIRED;
  console.log(
    `\nPassages that found themselves: ${found}/${tried}: ${passed ? "PASS" : "FAIL"}`
  );
  process.exit(passed ? 0 : 1);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
