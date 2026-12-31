import { VectorService } from "./vector.service";

type IndexStatus = "idle" | "loading" | "ready" | "error";

let service: VectorService | null = null;
let loading: Promise<void> | null = null;
let status: IndexStatus = "idle";
let lastError: string | undefined;

export const registerVectorService = (vectorService: VectorService): void => {
  service = vectorService;
};

/** Loads the index once. A failed load is retried on the next call. */
export const loadVectorIndex = (): Promise<void> => {
  if (!loading) {
    status = "loading";
    loading = (async () => {
      try {
        if (!service) {
          throw new Error("Vector service is not registered");
        }
        await service.loadIndex();
        status = "ready";
        lastError = undefined;
      } catch (error) {
        status = "error";
        lastError = error instanceof Error ? error.message : String(error);
        loading = null;
        console.error("❌ Failed to load vector index:", error);
        throw error;
      }
    })();
  }
  return loading;
};

export const getIndexStatus = () => ({ status, error: lastError });
