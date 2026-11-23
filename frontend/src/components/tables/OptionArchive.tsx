import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api/axios";

import { ArchiveCalendar } from "../forms/Calendar";

const fields = [
  "timestamp_utc",
  "symbol",
  "option_type",
  "expiry_ist",
  "open",
  "high",
  "low",
  "close",
] as const;
type Candle = Record<(typeof fields)[number], string>;
type Page = { rows: Candle[]; next_offset: number | null };

export default function OptionArchive() {
  const [year, setYear] = useState("");
  const [day, setDay] = useState("");
  const [expiry, setExpiry] = useState("");
  const [optionType, setOptionType] = useState("");
  const [offset, setOffset] = useState(0);
  const query = useQuery({
    queryKey: ["btc-options", year, day, expiry, optionType, offset],
    queryFn: async () =>
      (
        await api.get<Page>("/markets/btc-options", {
          params: {
            year: year || undefined,
            day: day || undefined,
            expiry: expiry || undefined,
            option_type: optionType || undefined,
            offset,
          },
        })
      ).data,
  });
  return (
    <section>
      <h1>BTC Options</h1>
      <p>BTCUSD · One-minute mark prices</p>
      <div className="form-strip">
        <label>
          Year{" "}
          <input
            type="number"
            placeholder="All years"
            value={year}
            onChange={(e) => {
              setYear(e.target.value);
              setOffset(0);
            }}
          />
        </label>
        <div className="field">
          UTC date
          <ArchiveCalendar
            value={day}
            onChange={(v) => {
              setDay(v);
              setOffset(0);
            }}
          />
        </div>
        <label>
          Expiry{" "}
          <select
            value={expiry}
            onChange={(e) => {
              setExpiry(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All expiries</option>
            <option value="0">Same day (0DTE)</option>
            <option value="1">1 day</option>
            <option value="2">2 days</option>
            <option value="3">3 days</option>
            <option value="weekly">Weekly (Friday)</option>
            <option value="monthly">Monthly (last Friday)</option>
          </select>
        </label>
        <label>
          Option type{" "}
          <select
            value={optionType}
            onChange={(e) => {
              setOptionType(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">Calls and puts</option>
            <option value="CE">CE · Call</option>
            <option value="PE">PE · Put</option>
          </select>
        </label>
      </div>
      <p>
        Days to expiry are counted from each candle’s UTC date. Scheduled expiry
        times are shown in IST.
      </p>
      {query.isPending ? (
        <p>Loading…</p>
      ) : query.isError ? (
        <p role="alert">
          Archive request failed. Check your operator token in Settings.
        </p>
      ) : !query.data.rows.length ? (
        <p>No downloaded candles for this selection.</p>
      ) : (
        <>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {fields.map((f) => (
                    <th key={f}>{f.replace("_", " ")}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {query.data.rows.map((row) => (
                  <tr key={row.symbol + row.timestamp_utc}>
                    {fields.map((f) => (
                      <td key={f}>{row[f]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <button
        disabled={!offset}
        onClick={() => setOffset(Math.max(0, offset - 100))}
      >
        Previous
      </button>
      <button
        disabled={query.data?.next_offset == null}
        onClick={() => setOffset(offset + 100)}
      >
        Next
      </button>
    </section>
  );
}
