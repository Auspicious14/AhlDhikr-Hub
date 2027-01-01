import { Passage } from "../library/passage";
import { ShardId, getPostgresShardManager } from "../services/postgres-shard.service";

export const LIBRARY_TABLE = "library_passages";

const COLUMNS = `id, type, citation, text, arabic, url, search_text AS "searchText", verses`;

/** The rebuilt library. It sits beside the old tables and never touches them. */
export class LibraryRepository {
  private shards = getPostgresShardManager();

  private shardFor(id: string): ShardId {
    const ids = this.shards.getSearchShardIds();
    let hash = 0;
    for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return ids[hash % ids.length];
  }

  private async onEveryShard<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const results = await Promise.all(
      this.shards.getSearchShardIds().map((id) => this.shards.runOnShard(id, sql, params))
    );
    return results.flatMap((result) => result.rows as T[]);
  }

  async createTable(): Promise<void> {
    await this.onEveryShard("CREATE EXTENSION IF NOT EXISTS vector");
    await this.onEveryShard(`CREATE TABLE IF NOT EXISTS ${LIBRARY_TABLE} (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      citation TEXT NOT NULL,
      text TEXT NOT NULL,
      arabic TEXT NOT NULL,
      url TEXT NOT NULL,
      search_text TEXT NOT NULL,
      verses TEXT[] NOT NULL,
      embedding halfvec(1024) NOT NULL,
      keywords tsvector GENERATED ALWAYS AS (to_tsvector('english', search_text)) STORED
    )`);
  }

  async createIndexes(): Promise<void> {
    await this.onEveryShard(
      `CREATE INDEX IF NOT EXISTS idx_${LIBRARY_TABLE}_embedding
         ON ${LIBRARY_TABLE} USING hnsw (embedding halfvec_cosine_ops)`
    );
    await this.onEveryShard(
      `CREATE INDEX IF NOT EXISTS idx_${LIBRARY_TABLE}_keywords
         ON ${LIBRARY_TABLE} USING gin (keywords)`
    );
  }

  /** What is stored, so that a second run only loads what is new or changed. */
  async storedText(): Promise<Map<string, string>> {
    const rows = await this.onEveryShard<{ id: string; hash: string }>(
      `SELECT id, md5(citation || text || arabic || url || search_text) AS hash FROM ${LIBRARY_TABLE}`
    );
    return new Map(rows.map((row) => [row.id, row.hash]));
  }

  async save(passages: Passage[], embeddings: number[][]): Promise<void> {
    const byShard = new Map<ShardId, number[]>();
    passages.forEach((passage, i) => {
      const shard = this.shardFor(passage.id);
      byShard.set(shard, [...(byShard.get(shard) || []), i]);
    });

    await Promise.all(
      [...byShard].map(([shard, indexes]) => {
        const params: unknown[] = [];
        const values = indexes.map((i) => {
          const p = passages[i];
          params.push(
            p.id, p.type, p.citation, p.text, p.arabic, p.url, p.searchText, p.verses,
            JSON.stringify(embeddings[i])
          );
          const n = params.length;
          return `(${Array.from({ length: 9 }, (_, k) => `$${n - 8 + k}`).join(", ")})`;
        });
        return this.shards.runOnShard(
          shard,
          `INSERT INTO ${LIBRARY_TABLE}
             (id, type, citation, text, arabic, url, search_text, verses, embedding)
           VALUES ${values.join(", ")}
           ON CONFLICT (id) DO UPDATE SET
             type = EXCLUDED.type, citation = EXCLUDED.citation, text = EXCLUDED.text,
             arabic = EXCLUDED.arabic, url = EXCLUDED.url, search_text = EXCLUDED.search_text,
             verses = EXCLUDED.verses, embedding = EXCLUDED.embedding`,
          params
        );
      })
    );
  }

  async summary(): Promise<{ type: string; passages: string }[]> {
    return this.onEveryShard(
      `SELECT type, count(*) AS passages FROM ${LIBRARY_TABLE} GROUP BY type ORDER BY type`
    );
  }

  async databaseSizes(): Promise<number[]> {
    const rows = await this.onEveryShard<{ size: string }>(
      "SELECT pg_database_size(current_database()) AS size"
    );
    return rows.map((row) => Number(row.size));
  }

  async byMeaning(embedding: number[], limit: number): Promise<Passage[]> {
    const rows = await this.onEveryShard<Passage & { distance: number }>(
      `SELECT ${COLUMNS}, embedding <=> $1::halfvec(1024) AS distance
         FROM ${LIBRARY_TABLE} ORDER BY distance LIMIT $2`,
      [JSON.stringify(embedding), limit]
    );
    return rows.sort((a, b) => a.distance - b.distance).slice(0, limit);
  }

  /** Passages holding the words of the queries, those with the most of them first. */
  async byWords(queries: string[], limit: number): Promise<Passage[]> {
    const words = new Set(queries.join(" ").toLowerCase().match(/[a-z]{3,}/g) || []);
    if (words.size === 0) return [];
    const rows = await this.onEveryShard<Passage & { rank: number }>(
      `SELECT ${COLUMNS}, ts_rank_cd(keywords, query, 1) AS rank
         FROM ${LIBRARY_TABLE}, websearch_to_tsquery('english', $1) query
        WHERE keywords @@ query ORDER BY rank DESC LIMIT $2`,
      [[...words].join(" OR "), limit]
    );
    return rows.sort((a, b) => b.rank - a.rank).slice(0, limit);
  }

  /** Quran passages covering any of the verses. */
  async quranCovering(verses: string[]): Promise<Passage[]> {
    return this.onEveryShard<Passage>(
      `SELECT ${COLUMNS} FROM ${LIBRARY_TABLE} WHERE type = 'quran' AND verses && $1::text[]`,
      [verses]
    );
  }
}
