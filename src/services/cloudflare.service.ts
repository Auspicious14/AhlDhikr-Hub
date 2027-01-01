/**
 * bge-m3 embeddings from Cloudflare Workers AI. The stored passages are bge-m3
 * vectors, so questions must be embedded with the same model.
 */
const MODEL = "@cf/baai/bge-m3";

export class CloudflareService {
  private baseUrl: string;
  private token: string;

  constructor() {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!accountId || !token) {
      throw new Error(
        "CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN must both be set."
      );
    }
    this.baseUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run`;
    this.token = token;
  }

  async embedContent(text: string): Promise<number[]> {
    return (await this.embedTexts([text]))[0];
  }

  /** bge-m3 needs no search instruction, so queries are embedded as they are. */
  async embedQuery(query: string): Promise<number[]> {
    return this.embedContent(query);
  }

  /** Embeds several texts in one request. */
  async embedTexts(texts: string[]): Promise<number[][]> {
    const { data } = await this.run<{ data?: number[][] }>(MODEL, { text: texts }, 60000);
    if (!Array.isArray(data) || data.length !== texts.length) {
      throw new Error("Cloudflare AI error: no embeddings returned");
    }
    return data;
  }

  /** Runs any Workers AI model and returns its result. */
  async run<T>(model: string, input: unknown, timeoutMs = 20000): Promise<T> {
    const response = await fetch(`${this.baseUrl}/${model}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const body: any = await response.json().catch(() => null);
    if (!response.ok || !body?.result) {
      const reason = body?.errors?.[0]?.message || "no result returned";
      throw new Error(`Cloudflare AI error (${response.status}): ${reason}`);
    }
    return body.result;
  }

  getEmbeddingDimension(): number {
    return 1024;
  }
}
