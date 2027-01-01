import {
  GoogleGenerativeAI,
  GenerativeModel,
  TaskType,
} from "@google/generative-ai";
import * as dotenv from "dotenv";

dotenv.config();

export class GeminiService {
  private embeddingModel: GenerativeModel;
  private generativeModel: GenerativeModel;

  constructor() {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is not set in environment variables.");
    }
    const genAI = new GoogleGenerativeAI(apiKey);

    this.embeddingModel = genAI.getGenerativeModel({ model: "embedding-001" });

    this.generativeModel = genAI.getGenerativeModel({
      // Google offers the 2.5 models only to keys that used them before.
      model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
    });
  }

  async embedQuery(text: string): Promise<number[]> {
    try {
      const result = await this.embeddingModel.embedContent({
        content: { parts: [{ text }], role: "USER" },
        taskType: TaskType.RETRIEVAL_QUERY,
      });
      return result.embedding.values;
    } catch (error) {
      console.error("Gemini Embedding Error:", error);
      throw error;
    }
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    try {
      const requests = texts.map((t) => ({
        content: { parts: [{ text: t }], role: "USER" },
        taskType: TaskType.RETRIEVAL_DOCUMENT,
      }));

      const result = await this.embeddingModel.batchEmbedContents({
        requests: requests,
      });

      if (!result.embeddings) return [];
      return result.embeddings.map((e) => e.values);
    } catch (error) {
      console.error("Batch Embedding Error:", error);
      throw error;
    }
  }

  async generateAnswer(prompt: string): Promise<string> {
    try {
      const result = await this.generativeModel.generateContent(prompt);
      return result.response.text();
    } catch (error) {
      console.error("Error generating answer from Gemini:", error);
      throw new Error("Failed to generate answer.");
    }
  }

  async *generateAnswerStream(prompt: string): AsyncGenerator<string> {
    try {
      const result = await this.generativeModel.generateContentStream(prompt);

      for await (const chunk of result.stream) {
        const chunkText = chunk.text();
        if (chunkText) {
          yield chunkText;
        }
      }
    } catch (error) {
      console.error("Error streaming answer from Gemini:", error);
      throw new Error("Failed to stream answer.");
    }
  }
}
