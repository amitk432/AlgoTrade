import { api } from "./axios";
import type { Quote } from "../types/trading";
export async function submit(symbol: string) {
  return (await api.post<Quote>("/markets/" + encodeURIComponent(symbol))).data;
}
