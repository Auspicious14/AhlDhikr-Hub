/**
 * Embeds a few stored passages with the current provider and compares them with
 * their stored vectors. A different model or format would score far lower.
 */
import * as dotenv from "dotenv";
import { EmbeddingService } from "../services/embedding.service";
import { getPostgresShardManager } from "../services/postgres-shard.service";

dotenv.config();

const PER_SHARD = 5;
const REQUIRED = 0.95;

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / Math.sqrt(normA * normB);
}

async function main(): Promise<void> {
  const embeddings = new EmbeddingService();
  const shards = getPostgresShardManager();
  let lowest = 1;

  for (const shardId of shards.getSearchShardIds()) {
    const { rows } = await shards.runOnShard(
      shardId,
      `SELECT id, text, embedding::real[] AS embedding FROM document_embeddings
        WHERE length(text) BETWEEN 100 AND 1000 ORDER BY id LIMIT ${PER_SHARD}`
    );
    for (const row of rows) {
      // Passages may have been stored with or without the query prefix.
      const plain = await embeddings.embedContent(row.text);
      const prefixed = await embeddings.embedQuery(row.text);
      const scores = [plain, prefixed].map((v) => {
        if (v.length !== row.embedding.length) {
          throw new Error(`Length ${v.length}, stored ${row.embedding.length}`);
        }
        return cosine(v, row.embedding);
      });
      const best = Math.max(...scores);
      lowest = Math.min(lowest, best);
      console.log(
        `passage ${row.id}: plain ${scores[0].toFixed(4)}, prefixed ${scores[1].toFixed(4)}`
      );
    }
  }

  const passed = lowest >= REQUIRED;
  console.log(`\nLowest best match ${lowest.toFixed(4)}: ${passed ? "PASS" : "FAIL"}`);
  process.exit(passed ? 0 : 1);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
