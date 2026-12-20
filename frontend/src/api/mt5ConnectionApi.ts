import { api } from './axios';

export type Mt5ConnectionState = 'awaiting_connector' | 'connected' | 'offline' | 'error' | 'disconnected';
export interface Mt5InstrumentMarket {
  spec: { symbol: string; point: number; profit_currency: string; digits: number; calc_mode: string; contract_size: number };
  quote: { bid: number; ask: number; time_msc: number } | null;
  received_at: number;
  stored_through: number;
  history_error: boolean;
}
export interface Mt5Connection {
  id: string;
  broker: string;
  server: string;
  username_hint: string;
  symbols: string[];
  timeframe: string;
  history_days: number;
  status: Mt5ConnectionState;
  last_seen: number | null;
  error_code: string | null;
  paired: boolean;
  credential_configured: boolean;
  market: Record<string, Mt5InstrumentMarket>;
}
export interface Mt5Coverage { symbol: string; count: number; first: number; last: number }
export interface Mt5ConnectionInput {
  broker: string; server: string; username: string; password: string;
}
export interface Mt5MarketSettings {
  symbols: string[]; timeframe: string; history_days: number;
}
const base = '/mt5/connections';
export const getMt5ConnectionStatus = async () => (await api.get<{ enabled: boolean }>(`${base}/status`)).data;
export const getMt5Connections = async () => (await api.get<Mt5Connection[]>(base)).data;
export const createMt5Connection = async (input: Mt5ConnectionInput) => (await api.post<Mt5Connection>(base, input)).data;
export const pairMt5Connection = async (id: string) => (await api.post<{ token: string; connection_id: string }>(`${base}/${id}/pair`)).data;
export const disconnectMt5Connection = async (id: string) => (await api.post<Mt5Connection>(`${base}/${id}/disconnect`)).data;
export const getMt5Coverage = async (id: string) => (await api.get<Mt5Coverage[]>(`${base}/${id}/coverage`)).data;
export const saveMt5MarketSettings = async (id: string, input: Mt5MarketSettings) =>
  (await api.put<Mt5Connection>(`${base}/${id}/market-data`, input)).data;
