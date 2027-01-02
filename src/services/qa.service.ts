import { GeminiService } from "./gemini.service";
import { VectorService } from "./vector.service";
import { AnswerRepository } from "../repositories/answer.repository";
import { CategoryService } from "./category.service";
import { FavoriteRepository } from "../repositories/favorite.repository";
import { IAnswer, ISource } from "../models/answer";
import slugify from "slugify";
import { Metadata } from "../models/types";
import {
  CitationTracker,
  buildAnswerPrompt,
  describeSource,
  orderCitations,
  quranFirst,
} from "./answer-prompt";
import { QuoteChecker } from "./quote-check";

const SOURCE_TYPES: Record<Metadata["type"], ISource["type"]> = {
  quran: "Qur'an",
  hadith: "Hadith",
  tafsir: "Tafsir",
  dua: "Dua",
  seerah: "Seerah",
};

const PASSAGES_PER_ANSWER = 14;

export class QaService {
  private geminiService: GeminiService;
  private vectorService: VectorService;
  private answerRepository: AnswerRepository;
  private categoryService: CategoryService;
  private favoriteRepository: FavoriteRepository;

  constructor(
    geminiService: GeminiService,
    vectorService: VectorService,
    answerRepository: AnswerRepository,
    categoryService: CategoryService,
    favoriteRepository: FavoriteRepository
  ) {
    this.geminiService = geminiService;
    this.vectorService = vectorService;
    this.answerRepository = answerRepository;
    this.categoryService = categoryService;
    this.favoriteRepository = favoriteRepository;
  }

  private _create_slug(question: string): string {
    return slugify(question, { lower: true, strict: true });
  }

  private _create_answer_snippet(answer: string): string {
    const snippet = answer.split("</p>")[0].replace("<p>", "");
    return snippet.length > 200 ? snippet.substring(0, 200) + "..." : snippet;
  }

  private _determine_category(context: Metadata[]): string {
    const sourceCounts: { [key: string]: number } = {};
    for (const item of context) {
      const sourceName = item.source.split(" ")[0]; // "Quran", "Hadith", or "Tafsir"
      sourceCounts[sourceName] = (sourceCounts[sourceName] || 0) + 1;
    }
    return Object.keys(sourceCounts).reduce(
      (a, b) => (sourceCounts[a] > sourceCounts[b] ? a : b),
      "Uncategorized"
    );
  }

  private _format_sources(context: Metadata[]): ISource[] {
    return context.map((c) => ({
      citation: describeSource(c),
      type: SOURCE_TYPES[c.type],
      text: c.text, // Include the actual verse/hadith/tafsir text
      url: c.url || "#",
      arabic: c.hadithArabic || c.arabic || "",
      transliteration: c.transliteration || "",
      audioUrl: "#", // Placeholder
    }));
  }

  async askQuestion(question: string): Promise<IAnswer> {
    console.log(`Received question: "${question}"`);

    const slug = this._create_slug(question);

    console.log("Searching for relevant sources in the vector index...");
    const context = quranFirst(
      await this.vectorService.search(question, PASSAGES_PER_ANSWER)
    );

    if (context.length === 0) {
      const answerData = {
        question,
        slug,
        answer:
          "<p>I don't know the answer to that question based on the available sources.</p>",
        answerSnippet: "I don't know the answer to that question...",
        source: "System",
        category: "Uncategorized",
        sources: [],
      };
      return this.answerRepository.createAnswer(answerData);
    }

    console.log(`Found ${context.length} relevant sources.`);

    console.log("Generating answer with Gemini...");
    const tracker = new CitationTracker(context.length);
    const quotes = new QuoteChecker(context.map((c) => c.text), question);
    const written = await this.geminiService.generateAnswer(
      buildAnswerPrompt(question, context)
    );
    const text = tracker.push(quotes.push(written) + quotes.end()) + tracker.end();
    const { answer: answerHtml, cited } = orderCitations(
      text,
      tracker.cited.map((i) => context[i])
    );
    console.log("Successfully generated answer.");

    const answerSnippet = this._create_answer_snippet(answerHtml);
    const categoryName = this._determine_category(cited);
    const category = await this.categoryService.findOrCreateCategory(
      categoryName
    );
    const sources = this._format_sources(cited);

    const answerData: Partial<IAnswer> = {
      question,
      slug,
      answer: answerHtml,
      answerSnippet,
      source: sources.length > 0 ? sources[0].citation : "System",
      category: category.name,
      sources,
    };

    return this.answerRepository.createAnswer(answerData);
  }

  /**
   * Ask question with streaming support
   * Yields events for real-time UI updates
   */
  async *askQuestionStream(question: string): AsyncGenerator<{
    type: "thinking" | "sources" | "answer-chunk" | "answer" | "done" | "error";
    data: any;
  }> {
    try {
      console.log(`Received streaming question: "${question}"`);

      // Step 1: Thinking state
      yield {
        type: "thinking",
        data: { message: "Searching for relevant sources..." },
      };

      // Step 2: Search for sources
      const context = quranFirst(
      await this.vectorService.search(question, PASSAGES_PER_ANSWER)
    );

      // Log sources for debugging
      console.log(`Found ${context.length} sources:`);
      context.forEach((c, i) => {
        console.log(`  ${i + 1}. ${c.source}: ${c.text.substring(0, 80)}...`);
      });

      if (context.length === 0) {
        yield {
          type: "done",
          data: {
            message: "I don't know the answer based on available sources.",
            slug: this._create_slug(question),
          },
        };
        return;
      }

      // Step 3: Tell the page that the search is over. Sources follow as the
      // answer cites them, so passages it did not use are never listed.
      yield { type: "sources", data: { sources: [], count: 0 } };

      // Step 4: Stream answer chunks
      const tracker = new CitationTracker(context.length);
      const quotes = new QuoteChecker(context.map((c) => c.text), question);
      let sources: ISource[] = [];
      let fullAnswer = "";

      const release = (text: string): { type: "sources" | "answer-chunk"; data: any }[] => {
        const events: { type: "sources" | "answer-chunk"; data: any }[] = [];
        if (tracker.cited.length > sources.length) {
          sources = this._format_sources(tracker.cited.map((i) => context[i]));
          events.push({ type: "sources", data: { sources, count: sources.length } });
        }
        if (text) {
          fullAnswer += text;
          events.push({ type: "answer-chunk", data: { chunk: text } });
        }
        return events;
      };

      for await (const chunk of this.geminiService.generateAnswerStream(
        buildAnswerPrompt(question, context)
      )) {
        yield* release(tracker.push(quotes.push(chunk)));
      }
      yield* release(tracker.push(quotes.end()) + tracker.end());
      if (quotes.removed > 0) {
        console.warn(`Removed ${quotes.removed} quotations not found in the sources.`);
      }

      // The numbers followed the order of writing until now. The final version
      // lists the Quran first, and replaces what the page shows.
      const final = orderCitations(
        fullAnswer,
        tracker.cited.map((i) => context[i])
      );
      fullAnswer = final.answer;
      sources = this._format_sources(final.cited);
      yield { type: "answer", data: { answer: fullAnswer, sources } };

      // Step 5: Save to database
      const slug = this._create_slug(question);
      const answerSnippet = this._create_answer_snippet(fullAnswer);
      const categoryName = this._determine_category(final.cited);
      const category = await this.categoryService.findOrCreateCategory(
        categoryName
      );

      const answerData: Partial<IAnswer> = {
        question,
        slug,
        answer: fullAnswer,
        answerSnippet,
        source: sources.length > 0 ? sources[0].citation : "System",
        category: category.name,
        sources,
      };

      await this.answerRepository.createAnswer(answerData);

      // Step 6: Send done event
      yield {
        type: "done",
        data: { slug, question, saved: true },
      };
    } catch (error) {
      console.error("Error in streaming:", error);
      yield {
        type: "error",
        data: { message: "Failed to process question", error: String(error) },
      };
    }
  }

  async getAnswerBySlug(slug: string): Promise<IAnswer | null> {
    return this.answerRepository.findAnswerBySlug(slug);
  }

  async getRecentQuestions(
    limit: number = 5
  ): Promise<Pick<IAnswer, "question" | "slug">[]> {
    return this.answerRepository.findRecentAnswers(limit);
  }

  async getUserRecentQuestions(
    userId: string,
    limit: number = 5
  ): Promise<Pick<IAnswer, "question" | "slug">[]> {
    return this.answerRepository.findRecentAnswersByUser(userId, limit);
  }

  async addToFavorites(userId: string, answerSlug: string): Promise<void> {
    await this.favoriteRepository.addFavorite(userId, answerSlug);
  }

  async removeFromFavorites(userId: string, answerSlug: string): Promise<void> {
    await this.favoriteRepository.removeFavorite(userId, answerSlug);
  }

  async getUserFavorites(
    userId: string,
    limit: number = 10,
    skip: number = 0
  ): Promise<IAnswer[]> {
    return this.answerRepository.findFavoriteAnswersByUser(userId, limit, skip);
  }

  async isFavorite(userId: string, answerSlug: string): Promise<boolean> {
    return this.answerRepository.isFavorite(userId, answerSlug);
  }
}
