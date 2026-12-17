import fs from "node:fs";
import path from "node:path";
import autocannon from "autocannon";

export interface EndpointBenchmarkResult {
  endpoint: string;
  durationSec: number;
  connections: number;
  requestsTotal: number;
  requestsPerSecMean: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  latencyP99Ms: number;
  errors: number;
  non2xx: number;
}

export async function benchmarkEndpoint(opts: {
  baseUrl: string;
  endpoint: string;
  headers?: Record<string, string>;
  durationSec?: number;
  connections?: number;
}): Promise<EndpointBenchmarkResult> {
  const result = await autocannon({
    url: `${opts.baseUrl}${opts.endpoint}`,
    method: "GET",
    headers: opts.headers ?? {},
    duration: opts.durationSec ?? 3,
    connections: opts.connections ?? 6,
    pipelining: 1,
  });

  const lat = result.latency as unknown as Record<string, number | undefined>;
  const p95 = Number(lat.p97_5 ?? lat.p95 ?? lat.p90 ?? lat.p50 ?? 0);

  return {
    endpoint: opts.endpoint,
    durationSec: result.duration,
    connections: result.connections,
    requestsTotal: result.requests.total,
    requestsPerSecMean: Math.round(result.requests.average * 100) / 100,
    latencyP50Ms: Number(lat.p50 ?? 0),
    latencyP95Ms: Math.round(p95 * 100) / 100,
    latencyP99Ms: Number(lat.p99 ?? lat.p97_5 ?? 0),
    errors: result.errors,
    non2xx: result.non2xx,
  };
}

export async function runAutocannonSuite(opts: {
  apiBaseUrl: string;
  bearerToken: string;
  outJsonPath: string;
  outHtmlPath?: string;
  durationSec?: number;
  connections?: number;
}): Promise<EndpointBenchmarkResult[]> {
  const endpoints = [
    "/api/health",
    "/api/auth/session",
    "/api/dashboard/summary",
    "/api/algos",
    "/api/backtests/saved",
    "/api/portfolio/overview",
  ];
  const results: EndpointBenchmarkResult[] = [];
  for (const endpoint of endpoints) {
    const res = await benchmarkEndpoint({
      baseUrl: opts.apiBaseUrl,
      endpoint,
      headers: { Authorization: `Bearer ${opts.bearerToken}` },
      durationSec: opts.durationSec ?? 3,
      connections: opts.connections ?? 6,
    });
    results.push(res);
  }

  fs.mkdirSync(path.dirname(opts.outJsonPath), { recursive: true });
  fs.writeFileSync(opts.outJsonPath, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));

  if (opts.outHtmlPath) {
    const rows = results
      .map(
        (r) =>
          `<tr><td>${r.endpoint}</td><td>${r.requestsTotal}</td><td>${r.requestsPerSecMean}</td>` +
          `<td>${r.latencyP50Ms} ms</td><td>${r.latencyP95Ms} ms</td><td>${r.latencyP99Ms} ms</td>` +
          `<td>${r.errors}</td><td>${r.non2xx}</td></tr>`,
      )
      .join("");
    fs.writeFileSync(
      opts.outHtmlPath,
      `<!doctype html><html lang="en"><meta charset="utf-8"><title>Performance Benchmark Report</title>` +
        `<style>body{font:14px system-ui;margin:2rem;color:#0f172a}table{border-collapse:collapse;width:100%}` +
        `th,td{padding:8px 12px;border:1px solid #cbd5e1;text-align:left}th{background:#0f172a;color:#fff}</style>` +
        `<h1>Delta Research — API Performance Benchmark (Autocannon)</h1>` +
        `<p>Short isolated benchmark across read/portfolio/algo endpoints. Target: P95 &le; 500 ms.</p>` +
        `<table><thead><tr><th>Endpoint</th><th>Total Req</th><th>Mean RPS</th><th>P50</th><th>P95</th><th>P99</th><th>Errors</th><th>Non-2xx</th></tr></thead>` +
        `<tbody>${rows}</tbody></table></html>`,
    );
  }
  return results;
}
