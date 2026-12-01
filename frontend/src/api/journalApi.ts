import { api } from "./axios";

export interface JournalEntry {
  id: number;
  trade_date: string;
  symbol: string;
  direction: "short" | "long" | "neutral";
  strategy_tag: string;
  mistake_tag: string;
  pnl_usd: number | null;
  entry_rationale: string;
  exit_rationale: string;
  lessons_learned: string;
  created_at: string | null;
  updated_at: string | null;
}

export type JournalPayload = Omit<JournalEntry, "id" | "created_at" | "updated_at">;

export async function listJournalEntries() {
  return (await api.get<{ entries: JournalEntry[] }>("/journal")).data.entries;
}

export async function createJournalEntry(payload: JournalPayload) {
  return (await api.post<JournalEntry>("/journal", payload)).data;
}

export async function updateJournalEntry(id: number, payload: JournalPayload) {
  return (await api.put<JournalEntry>(`/journal/${id}`, payload)).data;
}

export async function deleteJournalEntry(id: number) {
  return (await api.delete<{ deleted: boolean; id: number }>(`/journal/${id}`)).data;
}
