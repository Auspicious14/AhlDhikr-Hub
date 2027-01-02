import { Router, RequestHandler } from "express";
import {
  loadVectorIndex,
  registerVectorService,
} from "../services/index-loader";
import { QaController } from "../controllers/qa.controller";
import { QaService } from "../services/qa.service";
import { VectorService } from "../services/vector.service";
import { GeminiService } from "../services/gemini.service";
import { EmbeddingService } from "../services/embedding.service";
import { DataRepository } from "../repositories/data.repository";
import { VectorRepository } from "../repositories/vector.repository";
import { AnswerRepository } from "../repositories/answer.repository";
import { CategoryRepository } from "../repositories/category.repository";
import { CategoryService } from "../services/category.service";
import { FavoriteRepository } from "../repositories/favorite.repository";
import { authenticateToken } from "../middleware/auth.middleware";

const dataRepository = new DataRepository();
const answerRepository = new AnswerRepository();
const favoriteRepository = new FavoriteRepository();
const categoryRepository = new CategoryRepository();
const embeddingService = new EmbeddingService();
const geminiService = new GeminiService();

const dimension = embeddingService.getEmbeddingDimension();
const vectorRepository = new VectorRepository(dimension);

const vectorService = new VectorService(
  dataRepository,
  vectorRepository,
  embeddingService
);
registerVectorService(vectorService);

const categoryService = new CategoryService(categoryRepository);
const qaService = new QaService(
  geminiService,
  vectorService,
  answerRepository,
  categoryService,
  favoriteRepository
);
const qaController = new QaController(qaService);

const router = Router();

const requireIndex: RequestHandler = async (req, res, next) => {
  try {
    await loadVectorIndex();
    next();
  } catch {
    res.status(503).json({
      error: "Service Unavailable",
      message: "Search is temporarily unavailable. Please try again shortly.",
    });
  }
};

// Answers once the search is ready, because Vercel freezes a function after it responds.
router.get("/warm-up", async (_req, res) => {
  await vectorService.warmUp();
  res.set("Cache-Control", "no-store").status(204).end();
});
router.post("/ask", requireIndex, (req, res) => qaController.ask(req, res));
router.post("/ask-stream", requireIndex, (req, res) => qaController.askStream(req, res));
router.get("/ask/:slug", (req, res) => qaController.getAnswer(req, res));
router.get("/recent-questions", (req, res) =>
  qaController.getRecentQuestions(req, res)
);
router.get("/user/recent-questions", authenticateToken, (req, res) =>
  qaController.getUserRecentQuestions(req, res)
);
router.post("/favorites/:slug", authenticateToken, (req, res) =>
  qaController.addToFavorites(req, res)
);
router.delete("/favorites/:slug", authenticateToken, (req, res) =>
  qaController.removeFromFavorites(req, res)
);
router.get("/user/favorites", authenticateToken, (req, res) =>
  qaController.getUserFavorites(req, res)
);
router.get("/user/favorites/:slug", authenticateToken, (req, res) =>
  qaController.isFavorite(req, res)
);

export default router;
