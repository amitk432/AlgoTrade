import { api } from "./axios";
import type { Strategy } from "../types/trading";
export async function submit(name: string, kind: string) {
  return (
    await api.post<Strategy>("/strategies", null, { params: { name, kind } })
  ).data;
}
