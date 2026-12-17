import { request, type APIRequestContext, type APIResponse } from "@playwright/test";
import { z } from "zod";
import { TestLogger } from "../core/testLogger";
import { recordHttpObservation } from "../core/testMeta";

export class ApiClient {
  public bearerToken: string | null = null;
  private readonly log: TestLogger;

  constructor(
    public readonly ctx: APIRequestContext,
    public readonly baseUrl: string,
  ) {
    this.log = new TestLogger("ApiClient");
  }

  static async create(baseUrl: string, operatorToken?: string): Promise<ApiClient> {
    const ctx = await request.newContext({
      baseURL: baseUrl,
      ignoreHTTPSErrors: true,
    });
    const client = new ApiClient(ctx, baseUrl);
    if (operatorToken) client.bearerToken = operatorToken;
    return client;
  }

  async dispose(): Promise<void> {
    await this.ctx.dispose();
  }

  private buildHeaders(extra?: Record<string, string>, includeAuth = true): Record<string, string> {
    const headers: Record<string, string> = { ...(extra ?? {}) };
    if (includeAuth && this.bearerToken && !headers.Authorization) {
      headers.Authorization = `Bearer ${this.bearerToken}`;
    }
    return headers;
  }

  private track(method: string, urlPath: string, status: number): void {
    try {
      const cleanPath = urlPath.split("?")[0];
      recordHttpObservation(method, cleanPath, status);
    } catch {
      // Called outside an active Playwright test body (e.g., setup helper)
    }
  }

  async request(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS",
    urlPath: string,
    opts: {
      params?: Record<string, string | number | boolean>;
      data?: unknown;
      headers?: Record<string, string>;
      includeAuth?: boolean;
      maxRedirects?: number;
    } = {},
  ): Promise<APIResponse> {
    const headers = this.buildHeaders(opts.headers, opts.includeAuth ?? true);
    const res = await this.ctx.fetch(urlPath, {
      method,
      params: opts.params,
      data: opts.data,
      headers,
      maxRedirects: opts.maxRedirects,
    });
    this.track(method, urlPath, res.status());
    return res;
  }

  async get(urlPath: string, params?: Record<string, string | number | boolean>): Promise<APIResponse> {
    const res = await this.ctx.get(urlPath, { params, headers: this.buildHeaders() });
    this.track("GET", urlPath, res.status());
    return res;
  }

  async post(urlPath: string, data?: unknown, headers?: Record<string, string>): Promise<APIResponse> {
    const res = await this.ctx.post(urlPath, {
      data,
      headers: this.buildHeaders(headers),
    });
    this.track("POST", urlPath, res.status());
    return res;
  }

  async put(urlPath: string, data?: unknown, headers?: Record<string, string>): Promise<APIResponse> {
    const res = await this.ctx.put(urlPath, {
      data,
      headers: this.buildHeaders(headers),
    });
    this.track("PUT", urlPath, res.status());
    return res;
  }

  async patch(urlPath: string, data?: unknown, headers?: Record<string, string>): Promise<APIResponse> {
    const res = await this.ctx.patch(urlPath, {
      data,
      headers: this.buildHeaders(headers),
    });
    this.track("PATCH", urlPath, res.status());
    return res;
  }

  async delete(urlPath: string): Promise<APIResponse> {
    const res = await this.ctx.delete(urlPath, { headers: this.buildHeaders() });
    this.track("DELETE", urlPath, res.status());
    return res;
  }

  async parse<T>(res: APIResponse, schema: z.ZodType<T>, expectedStatus = 200): Promise<T> {
    const bodyText = await res.text();
    if (res.status() !== expectedStatus) {
      this.log.error(`HTTP ${res.status()} (expected ${expectedStatus}) on ${res.url()}: ${bodyText.slice(0, 400)}`);
      throw new Error(`Expected HTTP ${expectedStatus}, got ${res.status()}: ${bodyText}`);
    }
    return schema.parse(JSON.parse(bodyText));
  }
}
