import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { ConsolidatedReportData, GroupCounts } from "./aggregateResults";
import { escapeHtml } from "./sanitizeArtifacts";

export interface GeneratedCharts {
  distributionPng: string;
  modulesPng: string;
  suitesPng: string;
}

const COLORS = {
  passed: "#10b981",
  flaky: "#f59e0b",
  failed: "#ef4444",
  skipped: "#64748b",
  blocked: "#d97706",
  bg: "#f8fafc",
  card: "#ffffff",
  border: "#cbd5e1",
  ink: "#0f172a",
  muted: "#475569",
};

function consolidateTop(groups: Record<string, GroupCounts>, limit = 10, restLabel = "Other Suites"): [string, GroupCounts][] {
  const sorted = Object.entries(groups).sort((a, b) => {
    if ((b[1].failed > 0 ? 1 : 0) !== (a[1].failed > 0 ? 1 : 0)) {
      return (b[1].failed > 0 ? 1 : 0) - (a[1].failed > 0 ? 1 : 0);
    }
    return b[1].total - a[1].total;
  });
  if (sorted.length <= limit) return sorted;

  const kept = sorted.slice(0, limit - 1);
  const rest: GroupCounts = { total: 0, passed: 0, failed: 0, flaky: 0, skipped: 0, blocked: 0 };
  for (const [, g] of sorted.slice(limit - 1)) {
    rest.total += g.total;
    rest.passed += g.passed;
    rest.failed += g.failed;
    rest.flaky += g.flaky;
    rest.skipped += g.skipped;
    rest.blocked += g.blocked;
  }
  if (rest.total > 0) kept.push([`${restLabel} (${sorted.length - (limit - 1)})`, rest]);
  return kept;
}

function buildDistributionSvg(data: ConsolidatedReportData): string {
  const w = 1060;
  const h = 320;
  const t = data.totals;
  const passRatio = t.executed > 0 ? t.passed / t.executed : 0;
  const pctLabel = t.passRatePct !== null ? `${t.passRatePct.toFixed(1)}%` : "—";
  const r = 74;
  const cx = 185;
  const cy = 158;
  const circ = 2 * Math.PI * r;
  const passArc = circ * passRatio;

  const browsers = Object.entries(data.byBrowser);
  const rightItems: [string, GroupCounts][] =
    browsers.length > 0
      ? browsers
      : [
          ["Passed", { total: t.passed, passed: t.passed, failed: 0, flaky: 0, skipped: 0, blocked: 0 }],
          ["Flaky", { total: t.flaky, passed: 0, failed: 0, flaky: t.flaky, skipped: 0, blocked: 0 }],
          ["Failed", { total: t.failed, passed: 0, failed: t.failed, flaky: 0, skipped: 0, blocked: 0 }],
          ["Skipped", { total: t.skipped, passed: 0, failed: 0, flaky: 0, skipped: t.skipped, blocked: 0 }],
        ];
  const maxBar = Math.max(1, ...rightItems.map(([, g]) => g.total));

  const barsSvg = rightItems
    .slice(0, 6)
    .map(([name, g], i) => {
      const y = 74 + i * 36;
      const barW = 470;
      let cursor = 515;
      const segs = (["passed", "flaky", "failed", "skipped", "blocked"] as const)
        .filter((k) => g[k] > 0)
        .map((k) => {
          const sw = Math.max(3, Math.round((g[k] / maxBar) * barW));
          const rect = `<rect x="${cursor}" y="${y}" width="${sw}" height="20" rx="4" fill="${COLORS[k]}"/>`;
          cursor += sw;
          return rect;
        })
        .join("");
      return (
        `<text x="395" y="${y + 14}" font-family="system-ui,sans-serif" font-size="13" font-weight="600" fill="${COLORS.ink}">${escapeHtml(name.slice(0, 16))}</text>` +
        `<rect x="515" y="${y}" width="${barW}" height="20" rx="4" fill="#e2e8f0"/>` +
        segs +
        `<text x="${cursor + 8}" y="${y + 14}" font-family="system-ui,sans-serif" font-size="12" font-weight="700" fill="${g.failed > 0 ? COLORS.failed : COLORS.ink}">${g.total}</text>`
      );
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" rx="12" fill="${COLORS.bg}" stroke="${COLORS.border}" stroke-width="1"/>
    <text x="185" y="42" text-anchor="middle" font-family="system-ui,sans-serif" font-size="16" font-weight="700" fill="${COLORS.ink}">Pass Rate Infographic</text>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="26"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${t.failed > 0 ? COLORS.flaky : COLORS.passed}" stroke-width="26" stroke-dasharray="${passArc.toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>
    <text x="${cx}" y="${cy + 2}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="24" font-weight="800" fill="${COLORS.ink}">${pctLabel}</text>
    <text x="${cx}" y="${cy + 24}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="12" fill="${COLORS.muted}">${t.executed} Executed</text>
    <text x="395" y="42" font-family="system-ui,sans-serif" font-size="16" font-weight="700" fill="${COLORS.ink}">${browsers.length > 0 ? "Cross-Browser Execution Matrix" : "Execution Breakdown"}</text>
    ${barsSvg}
  </svg>`;
}

function buildHorizontalBarsSvg(title: string, items: [string, GroupCounts][]): string {
  const w = 1060;
  const h = Math.max(220, items.length * 36 + 88);
  const maxVal = Math.max(1, ...items.map(([, g]) => g.total));
  const barAreaW = 680;

  const rows = items
    .map(([name, g], i) => {
      const y = 62 + i * 34;
      let cursor = 265;
      const segs = (["passed", "flaky", "failed", "skipped", "blocked"] as const)
        .filter((k) => g[k] > 0)
        .map((k) => {
          const sw = Math.max(3, Math.round((g[k] / maxVal) * barAreaW));
          const rect = `<rect x="${cursor}" y="${y}" width="${sw}" height="20" rx="4" fill="${COLORS[k]}"/>`;
          cursor += sw;
          return rect;
        })
        .join("");
      const labelNote = g.failed > 0 ? `${g.total} (${g.failed} failed)` : `${g.total}`;
      return (
        `<text x="24" y="${y + 15}" font-family="system-ui,sans-serif" font-size="13" font-weight="600" fill="${COLORS.ink}">${escapeHtml(name.slice(0, 28))}</text>` +
        `<rect x="265" y="${y}" width="${barAreaW}" height="20" rx="4" fill="#e2e8f0"/>` +
        segs +
        `<text x="${cursor + 8}" y="${y + 15}" font-family="system-ui,sans-serif" font-size="12" font-weight="700" fill="${g.failed > 0 ? COLORS.failed : COLORS.ink}">${escapeHtml(labelNote)}</text>`
      );
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" rx="12" fill="${COLORS.bg}" stroke="${COLORS.border}" stroke-width="1"/>
    <text x="24" y="38" font-family="system-ui,sans-serif" font-size="16" font-weight="700" fill="${COLORS.ink}">${escapeHtml(title)}</text>
    ${rows}
  </svg>`;
}

export async function generateStaticCharts(data: ConsolidatedReportData, outDir: string): Promise<GeneratedCharts> {
  fs.mkdirSync(outDir, { recursive: true });
  const distributionPng = path.join(outDir, "distribution.png");
  const modulesPng = path.join(outDir, "modules.png");
  const suitesPng = path.join(outDir, "suites.png");

  await sharp(Buffer.from(buildDistributionSvg(data))).png().toFile(distributionPng);
  await sharp(Buffer.from(buildHorizontalBarsSvg("Module Execution Breakdown (Top Domains)", consolidateTop(data.byModule, 12, "Other Modules")))).png().toFile(modulesPng);
  await sharp(Buffer.from(buildHorizontalBarsSvg("Test Classification & Suite Coverage", consolidateTop(data.bySuite, 12, "Other Classifications")))).png().toFile(suitesPng);

  return { distributionPng, modulesPng, suitesPng };
}
