import { api } from './axios';

export interface Mt5AlgoConfig {
  fast: number; slow: number; direction: 'both' | 'long' | 'short'; lots: string;
  stop_points: number; target_points: number; max_spread_points: string; max_slippage_points: number;
  max_loss_usd: string; max_margin_usd: string; paper_balance: string; paper_leverage: string;
  paper_margin_rate: string; commission_per_lot: string;
}
export interface Mt5AlgoInput extends Mt5AlgoConfig { connection_id: string; name: string; symbol: string; mode: 'paper' | 'live' }
export interface Mt5Algo {
  id: string; connection_id: string; name: string; symbol: string; mode: 'paper' | 'live'; active: boolean;
  config: Mt5AlgoConfig; paper_cash: string | null; position: { side: 'long' | 'short'; lots: string | number; entry: string | number; stop: string | number; target: string | number; ticket?: number } | null;
  reconcile_state: string; reconciled_at: number | null; error_code: string | null; last_bar: number | null;
}
export interface Mt5AlgoEvent { id: number; time: number; kind: string; payload: Record<string, unknown> }
const base = '/mt5/algos';
export const getMt5AlgoStatus = async () => (await api.get<{ enabled: boolean; live_enabled: boolean }>(`${base}/status`)).data;
export const listMt5Algos = async () => (await api.get<Mt5Algo[]>(base)).data;
export const createMt5Algo = async (input: Mt5AlgoInput) => (await api.post<Mt5Algo>(base,input)).data;
export const activateMt5Algo = async (id: string, confirmation: string) => (await api.post<Mt5Algo>(`${base}/${id}/activate`,{ confirmation })).data;
export const pauseMt5Algo = async (id: string) => (await api.post<Mt5Algo>(`${base}/${id}/pause`)).data;
export const closeMt5Algo = async (id: string, confirmation: string) => (await api.post<Mt5Algo>(`${base}/${id}/close`,{ confirmation })).data;
export const getMt5AlgoEvents = async (id: string) => (await api.get<Mt5AlgoEvent[]>(`${base}/${id}/events`)).data;

export const pauseAllMt5Algos = async () => (await api.post<{paused:number}>(`${base}/pause-all`)).data;
export const acknowledgeMt5Algo = async (id:string) => (await api.post<Mt5Algo>(`${base}/${id}/acknowledge`,{confirmation:"ACKNOWLEDGE MT5 EXECUTION"})).data;
