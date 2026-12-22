const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function displayDate(iso?: string | null) {
  if (!iso) return "";
  const datePart = iso.slice(0, 10);
  const [year, month, day] = datePart.split("-");
  const monthName = months[Number(month) - 1];
  return day && year && monthName
    ? `${day.padStart(2, "0")}-${monthName}-${year}`
    : iso;
}

export function displayMonthYear(ym?: string | null) {
  if (!ym) return "";
  const [year, month] = ym.split("-");
  const monthName = months[Number(month) - 1];
  return year && monthName ? `${monthName}-${year}` : ym;
}

export function displayDateTime(stamp?: string | null) {
  if (!stamp) return "—";
  const d = displayDate(stamp);
  const rawTime = stamp.length > 11 ? stamp.slice(11).split(/[Z+-]/)[0].split(".")[0] : "";
  return rawTime ? `${d} ${rawTime}` : d;
}

export function formatBacktestDuration(startIso?: string | null, endIso?: string | null): string {
  if (!startIso || !endIso) return "";
  const s = new Date(startIso.slice(0, 10) + "T00:00:00Z");
  const e = new Date(endIso.slice(0, 10) + "T00:00:00Z");
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return "";
  const days = Math.round((e.getTime() - s.getTime()) / 86_400_000) + 1;
  if (days < 30) return `${days} day${days === 1 ? "" : "s"}`;
  if (days < 365) return `${days} days (${(days / 30.4375).toFixed(1)} mo)`;
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30.4375);
  return `${days.toLocaleString("en-IN")} days (${years} yr${months > 0 ? ` ${months} mo` : ""})`;
}
