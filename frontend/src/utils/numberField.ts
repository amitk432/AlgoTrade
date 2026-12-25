/**
 * Number fields keep exactly what is typed: empty while being edited (NaN), never clamped or refilled per keystroke,
 * or "1" becomes "2" and "15" becomes "25". `required`, `min` and `max` on the input stop the form saving a bad value.
 */
export const readNumber = (e: { target: { value: string } }) => (e.target.value === "" ? Number.NaN : Number(e.target.value));
export const shownNumber = (v: number) => (Number.isNaN(v) ? "" : v);
