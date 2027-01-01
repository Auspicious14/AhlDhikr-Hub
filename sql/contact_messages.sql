-- Run this once in the users database (Neon project "ahldhikr-users").
-- To read messages later: SELECT * FROM contact_messages ORDER BY created_at DESC;
CREATE TABLE IF NOT EXISTS "contact_messages" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "contact_messages_created_at_idx"
  ON "contact_messages"("created_at");
