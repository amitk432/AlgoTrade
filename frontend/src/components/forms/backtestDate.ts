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
  const timePart = stamp.length >= 19 ? stamp.slice(11, 19) : stamp.length >= 16 ? stamp.slice(11, 16) : "";
  return timePart ? `${d} ${timePart}` : d;
}
