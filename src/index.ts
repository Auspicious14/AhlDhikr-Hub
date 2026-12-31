import express from "express";
import * as dotenv from "dotenv";
import mainRouter from "./routes/index";
import { loadVectorIndex, getIndexStatus } from "./services/index-loader";
import cors from "cors";

dotenv.config();

const requiredEnvVars = [
  "GEMINI_API_KEY",
  "HADITH_API_KEY",
  "JWT_SECRET",
  "DATABASE_URL",
];
let missingVars = false;
const port = process.env.PORT || 2002;
const nodeEnv = process.env.NODE_ENV;

for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    console.warn(`WARNING: The environment variable "${envVar}" is not set.`);
    missingVars = true;
  }
}

if (missingVars) {
  console.warn(
    "One or more required environment variables are missing. This may cause the application to fail at runtime."
  );
  console.warn(
    "Please check your .env file or your hosting provider's environment variable settings."
  );
}

const app = express();
app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:3000",
    credentials: true,
    methods: "GET,HEAD,PUT,PATCH,POST,DELETE",
  })
);
app.use(express.json());

// Loading the index downloads the whole corpus. A serverless function is frozen
// once it has responded, which breaks a background load, so on Vercel only the
// search routes load it, inside their own request.
if (!process.env.VERCEL) {
  loadVectorIndex().catch(() => {});
}

const sendStatus = (res: express.Response) => {
  const { status, error } = getIndexStatus();
  res.status(status === "error" ? 503 : 200).json({
    status,
    error,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
};

app.get("/", (req, res) => sendStatus(res));
app.get("/health", (req, res) => sendStatus(res));

app.use("/api", mainRouter);

if (nodeEnv === "development" || !process.env.VERCEL) {
  app.listen(port, () => {
    console.log(`🌐 Server is listening on port ${port}`);
    console.log(`📍 Health check: http://localhost:${port}/health`);
  });
}

export default app;
