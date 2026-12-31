/**
 * Runs the same questions through the in-memory index and the in-database
 * search, and passes if they share at least 9 of the top 10 on average.
 * Needs the same environment variables as the server.
 */
import * as dotenv from "dotenv";
import { DataRepository } from "../repositories/data.repository";
import { PostgresEmbeddingRepository } from "../repositories/postgres-embedding.repository";
import { VectorRepository } from "../repositories/vector.repository";
import { EmbeddingService } from "../services/embedding.service";
import { VectorService } from "../services/vector.service";

dotenv.config();

const K = 10;
const REQUIRED_AVERAGE = 9;

const QUESTIONS = [
  "How do I perform wudu?",
  "What breaks the fast in Ramadan?",
  "Who must pay zakat?",
  "What are the pillars of Islam?",
  "How should I treat my parents?",
  "What is said about patience in hardship?",
  "How do I repent for a sin?",
  "What is the reward for giving charity?",
  "When is the Friday prayer required?",
  "What are the rules of Hajj?",
  "What is said about honesty in business?",
  "Is interest on loans allowed?",
  "What should I say before eating?",
  "What are the rights of neighbours?",
  "How did the first revelation happen?",
  "What happened during the Hijrah?",
  "What is said about seeking knowledge?",
  "How should a traveller pray?",
  "What is said about controlling anger?",
  "What supplication is made for anxiety?",
];

async function main(): Promise<void> {
  const embeddings = new EmbeddingService();
  const vectors = new VectorService(
    new DataRepository(),
    new VectorRepository(embeddings.getEmbeddingDimension()),
    embeddings
  );
  const database = new PostgresEmbeddingRepository();

  await vectors.loadIndexIntoMemory();

  let total = 0;
  for (const question of QUESTIONS) {
    const embedding = await embeddings.embedQuery(question);
    const before = vectors.searchInMemory(embedding, K);
    const after = await database.searchNearest(embedding, K);
    const ids = new Set(after.map((m) => m.id));
    const shared = before.filter((m) => ids.has(m.id)).length;
    total += shared;
    console.log(`${shared}/${K}  ${question}`);
  }

  const average = total / QUESTIONS.length;
  const passed = average >= REQUIRED_AVERAGE;
  console.log(`\nAverage ${average.toFixed(1)}/${K}: ${passed ? "PASS" : "FAIL"}`);
  process.exit(passed ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
