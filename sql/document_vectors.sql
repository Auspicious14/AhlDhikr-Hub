-- Run this once in EACH of the two search databases, in the Neon SQL editor.
-- It adds a new table and leaves document_embeddings unchanged.
-- To undo: DROP TABLE document_vectors;

-- Size before the change (free projects have 1 GB).
SELECT pg_size_pretty(pg_database_size(current_database())) AS size_before;

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS document_vectors (
  id BIGINT PRIMARY KEY REFERENCES document_embeddings(id) ON DELETE CASCADE,
  embedding halfvec(1024) NOT NULL
);

INSERT INTO document_vectors (id, embedding)
SELECT id, embedding::halfvec(1024) FROM document_embeddings
ON CONFLICT (id) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_document_vectors_embedding
  ON document_vectors USING hnsw (embedding halfvec_cosine_ops);

-- Look at more candidates per search, so results stay close to an exact search.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET hnsw.ef_search = 100', current_database());
END $$;

-- The two counts must match.
SELECT (SELECT count(*) FROM document_embeddings) AS passages,
       (SELECT count(*) FROM document_vectors) AS vectors,
       pg_size_pretty(pg_database_size(current_database())) AS size_after;
