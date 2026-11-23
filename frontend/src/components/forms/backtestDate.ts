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

export function displayDate(iso: string) {
  const [year, month, day] = iso.split("-");
  return day && months[Number(month) - 1]
    ? [day, months[Number(month) - 1], year].join("-")
    : iso;
}

export function isoFromDisplay(value: string) {
  const match = /^(\d{2})-([a-z]{3})-(\d{4})$/i.exec(value);
  if (!match) return "";
  const month =
    months.findIndex((m) => m.toLowerCase() === match[2].toLowerCase()) + 1;
  return month
    ? [match[3], String(month).padStart(2, "0"), match[1]].join("-")
    : "";
}
