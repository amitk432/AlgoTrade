import { api } from "./axios";
import type { Order } from "../types/trading";
export async function submit(symbol: string, side: string, quantity: number) {
  return (await api.post<Order>("/orders", { symbol, side, quantity })).data;
}
