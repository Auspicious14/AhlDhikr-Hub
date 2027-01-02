import * as dotenv from "dotenv";
dotenv.config();
import { LibrarySearchService } from "../services/library-search.service";
import { GeminiService } from "../services/gemini.service";
import { buildAnswerPrompt, quranFirst } from "../services/answer-prompt";

// Writes answers the way the site does, without saving them.
const QUESTIONS = ["How should I perform wudu?", "Who must pay zakat?", "What breaks the fast in Ramadan?", "What does Islam say about going to fortune tellers?"];
(async () => {
  const search = new LibrarySearchService(), gemini = new GeminiService();
  for (const q of QUESTIONS) {
    const context = quranFirst(await search.search(q, 14));
    const answer = await gemini.generateAnswer(buildAnswerPrompt(q, context));
    console.log(`\n##### ${q}\n${answer}\n--- passages`);
    context.forEach((c, i) => console.log(`[${i + 1}]${answer.includes(`[${i + 1}]`) ? " CITED" : ""} ${c.citation}: ${c.text.replace(/\s+/g, " ").slice(0, 1200)}`));
  }
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
