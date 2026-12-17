import { test } from "@playwright/test";

export type RiskPriority = "P0" | "P1" | "P2" | "P3";

export interface CaseMeta {
  tcId: string;
  reqId: string;
  module: string;
  priority: RiskPriority;
  suites: string[];
}

export function tagCase(meta: CaseMeta): {
  tag: string[];
  annotation: { type: string; description: string }[];
} {
  return {
    tag: [`@${meta.priority}`, ...meta.suites.map((s) => (s.startsWith("@") ? s : `@${s}`))],
    annotation: [
      { type: "tc_id", description: meta.tcId },
      { type: "requirement", description: meta.reqId },
      { type: "module", description: meta.module },
      { type: "priority", description: meta.priority },
      { type: "suites", description: meta.suites.join(",") },
    ],
  };
}

export function recordOutcome(tcId: string, detail: string): void {
  const info = test.info();
  info.annotations.push({ type: "measured_outcome", description: `${tcId}: ${detail}` });
}

export function recordHttpObservation(method: string, routePath: string, status: number): void {
  const info = test.info();
  info.annotations.push({
    type: "http_operation",
    description: `${method.toUpperCase()} ${routePath} ${status}`,
  });
}
