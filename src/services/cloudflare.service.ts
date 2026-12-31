/**
 * bge-m3 embeddings from Cloudflare Workers AI. The stored passages are bge-m3
 * vectors, so questions must be embedded with the same model.
 */
const MODEL = "@cf/baai/bge-m3";

export class CloudflareService {
  private url: string;
  private token: string;

  constructor() {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!accountId || !token) {
      throw new Error(
        "CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN must both be set."
      );
    }
    this.url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`;
    this.token = token;
  }

  async embedContent(text: string): Promise<number[]> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: [text] }),
      signal: AbortSignal.timeout(20000),
    });

    const body: any = await response.json().catch(() => null);
    const embedding = body?.result?.data?.[0];

    if (!response.ok || !Array.isArray(embedding) || embedding.length === 0) {
      const reason = body?.errors?.[0]?.message || "no embedding returned";
      throw new Error(`Cloudflare AI error (${response.status}): ${reason}`);
    }

    return embedding;
  }

  /** Same instruction prefix as the Hugging Face service. */
  async embedQuery(query: string): Promise<number[]> {
    return this.embedContent(
      `Represent this sentence for searching relevant passages: ${query}`
    );
  }

  getEmbeddingDimension(): number {
    return 1024;
  }
}
