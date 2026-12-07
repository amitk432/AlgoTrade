type CsvRow = Record<string, unknown>;

export function downloadFile(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Quote and neutralize formula-injection prefixes (`=`, `+`, `-`, `@`) for spreadsheet-safe CSV cells. */
export function csvCell(value: unknown): string {
  const text = String(value ?? "");
  const unsafe =
    /^[\s]*[=+@-]/.test(text) && !/^[+-]?\d+(\.\d+)?$/.test(text);
  return '"' + (unsafe ? "'" : "") + text.replaceAll('"', '""') + '"';
}

export function downloadCsv(rows: CsvRow[], name: string) {
  const headers = Array.from(new Set(rows.flatMap(Object.keys)));
  const lines = [
    headers.map(csvCell).join(","),
    ...rows.map((row) => headers.map((header) => csvCell(row[header])).join(",")),
  ];
  downloadFile(
    new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" }),
    name,
  );
}
