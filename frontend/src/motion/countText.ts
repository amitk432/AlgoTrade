// Pure helpers for count-up numbers: read a displayed figure and write intermediate values in the same format.
const NUM = /^(\D*?)(-?)([\d,]*\.?\d+)(.*)$/s;

export type Figure = { pre: string; post: string; value: number; decimals: number; commas: boolean };

export function parse(text: string): Figure | null {
  const m = NUM.exec(text.replace("\u2212", "-"));
  if (!m) return null;
  const value = Number(m[3].replace(/,/g, "")) * (m[2] ? -1 : 1);
  if (!Number.isFinite(value)) return null;
  const decimals = (m[3].split(".")[1] ?? "").length;
  return { pre: m[1], post: m[4], value, decimals, commas: m[3].includes(",") };
}

export function formatLike(p: Figure, v: number): string {
  const abs = Math.abs(v);
  const body = p.commas
    ? abs.toLocaleString("en-US", { minimumFractionDigits: p.decimals, maximumFractionDigits: p.decimals })
    : abs.toFixed(p.decimals);
  return `${p.pre}${v < 0 ? "-" : ""}${body}${p.post}`;
}
