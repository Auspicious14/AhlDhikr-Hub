import { Passage } from "../library/passage";
import { ShardId, getPostgresShardManager } from "../services/postgres-shard.service";

export const LIBRARY_TABLE = "library_passages";

const COLUMNS = `id, type, citation, text, arabic, url, search_text AS "searchText", verses`;

/** Words in more than this share of passages, such as "said", say little about a question. */
const COMMON_WORD_SHARE = 0.1;

/**
 * How many entries the embedding index looks at. The default of 40 missed some
 * of the closest passages, above all those loaded after the index was built.
 */
const INDEX_CANDIDATES = 200;

/**
 * Explained hadiths from HadeethEnc.com are loaded before they are tested, so
 * they stay out of results until HADEETHENC_SEARCH is "true".
 */
const isSearched = (): string =>
  process.env.HADEETHENC_SEARCH === "true" ? "true" : "id NOT LIKE 'hadeethenc-%'";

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
    await this.onEveryShard(
      `CREATE INDEX IF NOT EXISTS idx_${LIBRARY_TABLE}_verses
         ON ${LIBRARY_TABLE} USING gin (verses)`
    );
    // The word search reads which words are common from these statistics.
    await this.onEveryShard(`ANALYZE ${LIBRARY_TABLE}`);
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

  /**
   * The ids of the best passages for each embedding, by meaning, and for each
   * text, by words. A matching word counts for more the rarer it is and the
   * shorter the passage. Everything goes in one query because a small database
   * is slow at opening connections and at sending whole passages.
   */
  async search(embeddings: number[][], texts: string[], limit: number): Promise<string[][]> {
    const rows = await this.onEveryShard<{ list: number; id: string; score: number }>(
      `WITH setting AS MATERIALIZED (
         SELECT set_config('hnsw.ef_search', '${INDEX_CANDIDATES}', true) AS value
       ), total AS (
         SELECT reltuples AS passages FROM pg_class WHERE oid = '${LIBRARY_TABLE}'::regclass
       ), common AS MATERIALIZED (
         SELECT word FROM pg_stats,
                unnest(most_common_elems::text::text[], most_common_elem_freqs) AS w(word, share)
          WHERE schemaname = current_schema() AND tablename = '${LIBRARY_TABLE}'
            AND attname = 'keywords' AND share > ${COMMON_WORD_SHARE}
       ), matches AS (
         SELECT t.list, p.id, length(p.keywords) AS words,
                count(*) OVER (PARTITION BY t.list, k.lexeme) AS found
           FROM unnest($2::text[]) WITH ORDINALITY AS t(text, list)
          CROSS JOIN LATERAL unnest(to_tsvector('english', t.text)) AS k
           JOIN ${LIBRARY_TABLE} p ON p.keywords @@ quote_literal(k.lexeme)::tsquery
          WHERE k.lexeme NOT IN (SELECT word FROM common WHERE word IS NOT NULL)
            AND ${isSearched()}
       ), scored AS (
         SELECT list, id, sum(ln(1 + total.passages / found)) / (0.4 + 0.6 * max(words) / 90.0) AS score
           FROM matches, total GROUP BY list, id
       )
       SELECT e.list::int, m.id, m.score
         FROM setting,
              unnest($1::text[]) WITH ORDINALITY AS e(embedding, list),
              LATERAL (SELECT id, -(embedding <=> e.embedding::halfvec(1024)) AS score
                         FROM ${LIBRARY_TABLE}
                        WHERE ${isSearched()} AND setting.value IS NOT NULL
                        ORDER BY embedding <=> e.embedding::halfvec(1024) LIMIT $3) m
       UNION ALL
       SELECT (cardinality($1::text[]) + w.list)::int, w.id, w.score
         FROM (SELECT *, row_number() OVER (PARTITION BY list ORDER BY score DESC) AS place
                 FROM scored) w
        WHERE w.place <= $3`,
      [embeddings.map((e) => JSON.stringify(e)), texts, limit]
    );
    return Array.from({ length: embeddings.length + texts.length }, (_, i) =>
      rows
        .filter((row) => row.list === i + 1)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((row) => row.id)
    );
  }

  /** Wakes sleeping databases and brings the indexes into their memory, with a real search. */
  async warmUp(): Promise<void> {
    const samples = await this.onEveryShard<{ embedding: string }>(
      `SELECT embedding::text AS embedding FROM ${LIBRARY_TABLE} LIMIT 2`
    );
    await this.search(samples.map((row) => JSON.parse(row.embedding)), ["prayer fasting charity"], 30);
  }

  /** The passages with these ids, in the same order. */
  async byIds(ids: string[]): Promise<Passage[]> {
    const rows = await this.onEveryShard<Passage>(
      `SELECT ${COLUMNS} FROM ${LIBRARY_TABLE} WHERE id = ANY($1::text[])`,
      [ids]
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.map((id) => byId.get(id)).filter((p): p is Passage => !!p);
  }

  /** Quran passages covering any of the verses. */
  async quranCovering(verses: string[]): Promise<Passage[]> {
    return this.onEveryShard<Passage>(
      `SELECT ${COLUMNS} FROM ${LIBRARY_TABLE} WHERE type = 'quran' AND verses && $1::text[]`,
      [verses]
    );
  }
}
