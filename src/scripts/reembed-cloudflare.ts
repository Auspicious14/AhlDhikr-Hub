/**
 * Embeds every stored passage with Cloudflare into a new table,
 * document_vectors_cloudflare, in each search database. The existing tables are
 * only read. Safe to run again: it continues where it stopped.
 * To undo: DROP TABLE document_vectors_cloudflare;
 */
import * as dotenv from "dotenv";
import { CloudflareService } from "../services/cloudflare.service";
import { getPostgresShardManager } from "../services/postgres-shard.service";

dotenv.config();

const BATCH = 20;
// Cloudflare counts every text in a request at the length of the longest one,
// and allows 60,000 tokens in total.
const MAX_BATCH_CHARS = 100000;
// bge-m3 rejects texts over 8,192 tokens, so longer ones are searched by their
// first part (about 2.7 characters per token).
const MAX_TEXT_CHARS = 20000;
// Some passages were stored without any text and have nothing to search.
const HAS_TEXT = "d.text ~ '[^[:space:]]'";
const TABLE = "document_vectors_cloudflare";

async function main(): Promise<void> {
  const cloudflare = new CloudflareService();
  const shards = getPostgresShardManager();

  for (const shardId of shards.getSearchShardIds()) {
    const run = (sql: string, params: any[] = []) =>
      shards.runOnShard(shardId, sql, params);

    await run("CREATE EXTENSION IF NOT EXISTS vector");
    await run(`CREATE TABLE IF NOT EXISTS ${TABLE} (
      id BIGINT PRIMARY KEY REFERENCES document_embeddings(id) ON DELETE CASCADE,
      embedding halfvec(1024) NOT NULL
    )`);

    let done = 0;
    for (;;) {
      // Shortest first, so passages sent together have similar lengths.
      const { rows: next } = await run(
        `SELECT d.id, left(d.text, ${MAX_TEXT_CHARS}) AS text FROM document_embeddings d
          WHERE ${HAS_TEXT} AND NOT EXISTS (SELECT 1 FROM ${TABLE} v WHERE v.id = d.id)
          ORDER BY length(d.text), d.id LIMIT ${BATCH}`
      );
      if (next.length === 0) break;
      const rows = next.filter(
        (row, i) => i === 0 || (i + 1) * row.text.length <= MAX_BATCH_CHARS
      );

      const vectors = await cloudflare.embedTexts(rows.map((r) => r.text));
      await run(
        `INSERT INTO ${TABLE} (id, embedding)
         SELECT * FROM unnest($1::bigint[], $2::text[]::halfvec(1024)[])
         ON CONFLICT (id) DO NOTHING`,
        [rows.map((r) => r.id), vectors.map((v) => JSON.stringify(v))]
      );

      const before = done;
      done += rows.length;
      if (Math.floor(done / 1000) > Math.floor(before / 1000)) {
        console.log(`database ${shardId}: ${done} passages embedded`);
      }
    }

    await run(
      `CREATE INDEX IF NOT EXISTS idx_${TABLE} ON ${TABLE}
        USING hnsw (embedding halfvec_cosine_ops)`
    );
    // Look at more candidates per search, so results stay close to an exact search.
    await run(`DO $$ BEGIN
      EXECUTE format('ALTER DATABASE %I SET hnsw.ef_search = 100', current_database());
    END $$`);

    const { rows } = await run(
      `SELECT (SELECT count(*) FROM document_embeddings d WHERE ${HAS_TEXT}) AS passages,
              (SELECT count(*) FROM ${TABLE}) AS vectors,
              pg_size_pretty(pg_database_size(current_database())) AS size`
    );
    console.log(
      `database ${shardId}: ${rows[0].vectors} of ${rows[0].passages} passages with text, size ${rows[0].size}`
    );
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error.message);
  console.error("Run it again to continue from where it stopped.");
  process.exit(1);
});
