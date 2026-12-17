import http from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedExternalCall {
  service: "delta" | "nim";
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  timestamp: string;
}

export type MockDeltaOrderOutcome = "filled" | "partial_lost_response" | "rate_limited_429" | "auth_rejected_401";
export type MockNimMode = "ok" | "http_401" | "http_500";

export interface MockExchangeOptions {
  btcSpotUsd?: number;
  xautSpotUsd?: number;
}

/**
 * Pure TypeScript dual mock HTTP server (`node:http`) emulating:
 *  - Delta Exchange India v2 API (`/v2/*`) with deterministic option chains, balances, positions, and order ledger
 *  - NVIDIA NIM v1 API (`/v1/models`, `/v1/chat/completions`)
 */
export class MockExchangeAndNimServer {
  private server: http.Server | null = null;
  public port = 0;
  public btcSpotUsd = 50_750;
  public xautSpotUsd = 3_760;
  public marginMode: "portfolio" | "cross" | "isolated" = "cross";
  public deltaOrderOutcome: MockDeltaOrderOutcome = "filled";
  public nimMode: MockNimMode = "ok";
  public calls: RecordedExternalCall[] = [];
  public ordersByClientId = new Map<string, Record<string, unknown>>();
  public nextOrderId = 9001;

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get nimBaseUrl(): string {
    return `http://127.0.0.1:${this.port}/v1`;
  }

  reset(opts: MockExchangeOptions = {}): void {
    this.btcSpotUsd = opts.btcSpotUsd ?? 50_750;
    this.xautSpotUsd = opts.xautSpotUsd ?? 3_760;
    this.marginMode = "cross";
    this.deltaOrderOutcome = "filled";
    this.nimMode = "ok";
    this.calls = [];
    this.ordersByClientId.clear();
  }

  private buildOptionTickers(asset: "BTC" | "XAUT"): Record<string, unknown>[] {
    const spot = asset === "BTC" ? this.btcSpotUsd : this.xautSpotUsd;
    const strike = asset === "BTC" ? Math.round(spot / 200) * 200 : Math.round(spot / 10) * 10;
    const callPrem = asset === "BTC" ? 158.0 : 19.0;
    const putPrem = asset === "BTC" ? 148.0 : 19.2;
    const pidCall = asset === "BTC" ? 200101 : 169793;
    const pidPut = asset === "BTC" ? 200102 : 169784;
    const dteTag = "251226";

    return [
      {
        symbol: `C-${asset}-${strike}-${dteTag}`,
        product_id: pidCall,
        contract_type: "call_options",
        underlying_asset_symbol: asset,
        strike_price: String(strike),
        spot_price: String(spot),
        mark_price: String(callPrem),
        contract_value: "0.001",
        tick_size: asset === "BTC" ? "0.5" : "0.01",
        quotes: { best_bid: String(callPrem - 2), best_ask: String(callPrem + 2) },
        greeks: { delta: "0.50", gamma: "0.0012", theta: "-14.2", vega: "18.5" },
        mark_iv: "48.5",
        settlement_time: "2026-12-25T12:00:00Z",
      },
      {
        symbol: `P-${asset}-${strike}-${dteTag}`,
        product_id: pidPut,
        contract_type: "put_options",
        underlying_asset_symbol: asset,
        strike_price: String(strike),
        spot_price: String(spot),
        mark_price: String(putPrem),
        contract_value: "0.001",
        tick_size: asset === "BTC" ? "0.5" : "0.01",
        quotes: { best_bid: String(putPrem - 2), best_ask: String(putPrem + 2) },
        greeks: { delta: "-0.50", gamma: "0.0012", theta: "-14.0", vega: "18.4" },
        mark_iv: "49.1",
        settlement_time: "2026-12-25T12:00:00Z",
      },
    ];
  }

  async start(): Promise<void> {
    if (this.server) return;
    this.server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const urlObj = new URL(req.url ?? "/", "http://127.0.0.1");
      const reqPath = urlObj.pathname;

      const isNim = reqPath.startsWith("/v1/");
      this.calls.push({
        service: isNim ? "nim" : "delta",
        method: req.method ?? "GET",
        path: `${reqPath}${urlObj.search}`,
        headers: req.headers,
        body: rawBody,
        timestamp: new Date().toISOString(),
      });

      const sendJson = (status: number, body: unknown, extraHeaders: Record<string, string> = {}): void => {
        res.writeHead(status, { "content-type": "application/json", ...extraHeaders });
        res.end(JSON.stringify(body));
      };

      // --- NVIDIA NIM endpoints ---
      if (isNim) {
        if (this.nimMode === "http_401") {
          sendJson(401, { error: { message: "Invalid NVIDIA NIM API key" } });
          return;
        }
        if (this.nimMode === "http_500") {
          sendJson(500, { error: { message: "Simulated NIM upstream fault" } });
          return;
        }
        if (reqPath === "/v1/models") {
          sendJson(200, {
            data: [
              { id: "nvidia/nemotron-3.5-bolt-e4b" },
              { id: "nvidia/nemotron-3-ultra-550b-a55b" },
            ],
          });
          return;
        }
        if (reqPath === "/v1/chat/completions") {
          sendJson(200, {
            id: "chatcmpl-qa-mock",
            choices: [
              {
                index: 0,
                message: {
                  role: "assistant",
                  content: JSON.stringify({
                    summary: "Isolated QA market telemetry looks balanced.",
                    risk_level: "low",
                    recommendations: ["Keep Close Only permission enabled during verification."],
                  }),
                },
              },
            ],
          });
          return;
        }
      }

      // --- Delta Exchange v2 endpoints ---
      if (this.deltaOrderOutcome === "auth_rejected_401" && req.headers["api-key"]) {
        sendJson(401, { success: false, error: { code: "invalid_api_key", message: "Invalid credentials" } });
        return;
      }

      if (reqPath === "/v2/tickers" || reqPath.startsWith("/v2/tickers/")) {
        const asset = urlObj.searchParams.get("underlying_asset_symbols");
        if (reqPath === "/v2/tickers/BTCUSD") {
          sendJson(200, { success: true, result: { symbol: "BTCUSD", mark_price: String(this.btcSpotUsd), spot_price: String(this.btcSpotUsd) } });
          return;
        }
        if (reqPath === "/v2/tickers/XAUTUSD") {
          sendJson(200, { success: true, result: { symbol: "XAUTUSD", mark_price: String(this.xautSpotUsd), spot_price: String(this.xautSpotUsd) } });
          return;
        }
        if (asset === "XAUT") {
          sendJson(200, { success: true, result: this.buildOptionTickers("XAUT") });
          return;
        }
        if (asset === "BTC") {
          sendJson(200, { success: true, result: this.buildOptionTickers("BTC") });
          return;
        }
        sendJson(200, { success: true, result: [...this.buildOptionTickers("BTC"), ...this.buildOptionTickers("XAUT")] });
        return;
      }

      if (reqPath === "/v2/wallet/balances") {
        sendJson(200, {
          success: true,
          result: [{ asset_symbol: "USD", balance: "1000.00", available_balance: "940.00", blocked_margin: "60.00" }],
        });
        return;
      }

      if (reqPath === "/v2/positions/margined") {
        sendJson(200, { success: true, result: [] });
        return;
      }

      if (reqPath === "/v2/orders" && req.method === "GET") {
        sendJson(200, { success: true, result: Array.from(this.ordersByClientId.values()) });
        return;
      }

      if (reqPath === "/v2/orders/history" || reqPath === "/v2/fills" || reqPath === "/v2/wallet/transactions") {
        sendJson(200, { success: true, result: [], meta: { after: null } });
        return;
      }

      if (reqPath === "/v2/profile") {
        sendJson(200, { success: true, result: { id: 12345, margin_mode: this.marginMode, is_sub_account: false } });
        return;
      }

      if (reqPath === "/v2/sub_accounts") {
        sendJson(200, { success: true, result: [{ id: 12345, margin_mode: this.marginMode, is_sub_account: false }] });
        return;
      }

      if (reqPath === "/v2/users/margin_mode" || reqPath === "/v2/profile/margin_mode") {
        if (req.method === "PUT" || req.method === "POST") {
          try {
            const parsed = JSON.parse(rawBody || "{}") as { margin_mode?: "portfolio" | "cross" | "isolated" };
            if (parsed.margin_mode) this.marginMode = parsed.margin_mode;
          } catch {
            // ignore parse error
          }
        }
        sendJson(200, { success: true, result: { margin_mode: this.marginMode } });
        return;
      }

      if (reqPath === "/v2/orders" && req.method === "POST") {
        if (this.deltaOrderOutcome === "rate_limited_429") {
          sendJson(429, { success: false, error: { code: "rate_limit", message: "Too many requests" } }, { "X-RATE-LIMIT-RESET": "1500" });
          return;
        }
        const payload = JSON.parse(rawBody || "{}") as Record<string, unknown>;
        const cid = String(payload.client_order_id ?? `qa-${this.nextOrderId}`);
        const size = Number(payload.size ?? 1);
        const partial = this.deltaOrderOutcome === "partial_lost_response";
        const filled = partial ? Math.max(1, Math.floor(size * 0.4)) : size;
        const order = {
          id: this.nextOrderId++,
          client_order_id: cid,
          product_id: Number(payload.product_id ?? 200101),
          product_symbol: payload.reduce_only ? "C-BTC-50800-251226" : "P-BTC-50800-251226",
          side: payload.side ?? "sell",
          size,
          unfilled_size: size - filled,
          state: filled === size ? "closed" : "open",
          average_fill_price: "155.0",
          reduce_only: Boolean(payload.reduce_only),
        };
        this.ordersByClientId.set(cid, order);
        if (partial) {
          req.socket.destroy();
          return;
        }
        sendJson(200, { success: true, result: order });
        return;
      }

      if (reqPath.startsWith("/v2/orders/client_order_id/")) {
        const cid = decodeURIComponent(reqPath.replace("/v2/orders/client_order_id/", ""));
        const found = this.ordersByClientId.get(cid);
        if (!found) {
          sendJson(404, { success: false, error: { code: "not_found", message: "Order not found" } });
          return;
        }
        sendJson(200, { success: true, result: found });
        return;
      }

      sendJson(200, { success: true, result: {} });
    });

    await new Promise<void>((resolve) => {
      this.server!.listen(0, "127.0.0.1", () => {
        const addr = this.server!.address() as AddressInfo;
        this.port = addr.port;
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve());
    });
    this.server = null;
    this.port = 0;
  }
}
